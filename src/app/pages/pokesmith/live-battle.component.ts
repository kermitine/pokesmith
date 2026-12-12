import { afterNextRender, Component, computed, DestroyRef, effect, ElementRef, inject, input, output, signal, TemplateRef, untracked, ViewChild } from "@angular/core"
import { DecimalPipe, NgTemplateOutlet, PercentPipe } from "@angular/common"
import { A11yModule } from "@angular/cdk/a11y"
import { CdkScrollable } from "@angular/cdk/scrolling"
import { FormsModule } from "@angular/forms"
import { CdkDragDrop, DragDropModule } from "@angular/cdk/drag-drop"
import { getMoveData } from "@data/move-data"
import { NATURE_DETAILS, getNatureData } from "@data/nature-data"
import { StatsTable } from "@data/types"
import { checkIntimidate } from "@calc/engine/pre-damage-effects"
import { liveTeamPreview } from "../../../domain/pokesmith/live-preview"
import { ALL_TYPES, SetStats, TeamSet, UsageSummary } from "../../../domain/pokesmith/team-analysis"
import { currentMegaForm, megaAssumption, megaCalculationSet, megaOptions, megaWeather, selectedMegaForm, setMegaForm } from "../../../domain/pokesmith/mega-evolution"
import { estimateTurnOrder } from "../../../domain/pokesmith/turn-order"
import { BattleSpriteComponent } from "./battle-sprite.component"
import {
  activeNames,
  analyzeLiveBattle,
  BattleLayout,
  BattleSide,
  BattleZone,
  CombatState,
  defaultCombatState,
  defaultLiveField,
  emptyLayout,
  effectiveLiveSet,
  LiveContext,
  LiveDamage,
  liveDamageMoves,
  LiveField,
  liveMatchupProfile,
  liveMoves,
  livePokemon,
  placePokemon,
  possibleOpponentMegas,
  reconcileLayout,
  resolveLiveStats,
  terrainSetters,
  weatherSetters,
  withOpponentMega
} from "../../../domain/pokesmith/live-battle"

type DamageSelection = Pick<LiveDamage, "side" | "attacker" | "move" | "target" | "targetSide">
type MegaAnimation = { name: string; from: string; form: string }

@Component({ selector: "app-live-battle", imports: [FormsModule, DragDropModule, CdkScrollable, NgTemplateOutlet, DecimalPipe, PercentPipe, A11yModule, BattleSpriteComponent], templateUrl: "./live-battle.component.html" })
export class LiveBattleComponent {
  team = input.required<TeamSet[]>()
  enemies = input.required<TeamSet[]>()
  usage = input.required<Record<string, UsageSummary>>()
  champions = input(false)
  previewExcluded = input<number[]>([])
  previewTeraIndex = input(-1)
  previewWeather = input("")
  open = input(false)
  opponentTemplate = input.required<TemplateRef<unknown>>()
  setsTemplate = input.required<TemplateRef<unknown>>()
  previewTemplate = input.required<TemplateRef<unknown>>()
  closed = output<void>()
  pane = signal<"actions" | "order" | "damage" | "field" | "opponents" | "preview">("actions")
  mobileView = signal<"board" | "inspector">("board")
  detail = signal<{ side: BattleSide; name: string } | null>(null)
  @ViewChild("backButton") private backButton?: ElementRef<HTMLButtonElement>
  @ViewChild("inspectorContent") private inspectorContent?: ElementRef<HTMLDivElement>
  readonly panes = [
    { id: "actions" as const, label: "Advice" },
    { id: "order" as const, label: "Order" },
    { id: "damage" as const, label: "Damage" },
    { id: "field" as const, label: "Field" },
    { id: "opponents" as const, label: "Teams" },
    { id: "preview" as const, label: "Preview" }
  ]
  own = signal<BattleLayout>(emptyLayout([]))
  enemy = signal<BattleLayout>(emptyLayout([]))
  ownState = signal<Record<string, CombatState>>({})
  enemyState = signal<Record<string, CombatState>>({})
  field = signal(defaultLiveField())
  readonly battleNotes = signal("")
  message = signal("")
  editor = signal<{ side: BattleSide; name: string } | null>(null)
  direction = signal<BattleSide>("own")
  private damageAttackerChoices = signal<Partial<Record<BattleSide, string>>>({})
  private damageSelection = signal<DamageSelection | null>(null)
  orderMoves = signal<Record<string, string>>({})
  animationPreference = signal<boolean | null>(null)
  private reducedMotion = signal(false)
  private destroyRef = inject(DestroyRef)
  animations = computed(() => this.animationPreference() ?? !this.reducedMotion())
  private megaAnimations = signal<Partial<Record<BattleSide, MegaAnimation>>>({})
  readonly megaSparkAngles = [0, 45, 90, 135, 180, 225, 270, 315]
  readonly sides = [
    { id: "enemy" as const, title: "Opponent", reserve: "Unrevealed / not brought" },
    { id: "own" as const, title: "Your side", reserve: "Not brought" }
  ]
  readonly zones = [
    { id: "left" as const, label: "Active left" },
    { id: "right" as const, label: "Active right" },
    { id: "bench" as const, label: "Bench" },
    { id: "reserve" as const, label: "Reserve" }
  ]
  readonly matchupRows = [
    { key: "weaknesses", label: "Weaknesses" },
    { key: "resistances", label: "Resistances" },
    { key: "immunities", label: "Immunities" }
  ] as const
  readonly statuses = [
    { value: "", label: "Healthy" },
    { value: "brn", label: "Burned" },
    { value: "par", label: "Paralyzed" },
    { value: "slp", label: "Asleep" },
    { value: "frz", label: "Frozen" },
    { value: "psn", label: "Poisoned" },
    { value: "tox", label: "Badly poisoned" }
  ]
  readonly boostStats = ["atk", "def", "spa", "spd", "spe"] as const
  readonly statKeys = ["hp", "atk", "def", "spa", "spd", "spe"] as const
  readonly stages = Array.from({ length: 13 }, (_, i) => i - 6)
  readonly natures = Object.values(NATURE_DETAILS)
    .map(n => n.name)
    .sort()
  readonly types = [...ALL_TYPES, "Stellar"]
  readonly weatherChoices = ["", "Sun", "Rain", "Snow", "Sand", "Harsh Sunshine", "Heavy Rain", "Strong Winds"] as const
  readonly terrainChoices = ["", "Grassy", "Psychic", "Electric", "Misty"] as const
  readonly fieldSides = ["own", "enemy"] as const
  readonly redirectFields = { own: "ownRedirect", enemy: "enemyRedirect" } as const
  readonly sideEffects = [
    { label: "Tailwind", own: "ownTailwind", enemy: "enemyTailwind" },
    { label: "Reflect", own: "ownReflect", enemy: "enemyReflect" },
    { label: "Light Screen", own: "ownScreen", enemy: "enemyScreen" },
    { label: "Aurora Veil", own: "ownVeil", enemy: "enemyVeil" },
    { label: "Wide Guard", own: "ownWideGuard", enemy: "enemyWideGuard" }
  ] as const
  statNature = "Serious"
  statLevel = 50
  statSystem = "ev"
  statInvestment = "0/0/0/0/0/0"
  statIvs = "31/31/31/31/31/31"
  statTera = ""
  private ownKey = ""
  private enemyKey = ""
  private megaWeatherOwner?: { side: BattleSide; name: string; form: string; previous: LiveField["weather"]; weather: LiveField["weather"] }
  context = computed<LiveContext>(() => ({ team: this.team(), enemies: this.enemies(), usage: this.usage(), own: this.own(), enemy: this.enemy(), ownState: this.ownState(), enemyState: this.enemyState(), field: this.field(), champions: this.champions() }))
  readonly redirectTargets = computed(() => ({ own: activeNames(this.context(), "own"), enemy: activeNames(this.context(), "enemy") }))
  opponentMegaChoice = signal<string | null>(null)
  opponentMegas = computed(() => possibleOpponentMegas(this.context()))
  previewMega = computed(() => {
    const choice = this.opponentMegaChoice()
    if (choice === "") return undefined
    const candidates = this.opponentMegas()
    const likely = candidates.filter(option => option.evidence !== "Possible form")
    return candidates.find(option => option.key === choice) ?? (likely.length === 1 ? likely[0] : undefined)
  })
  activeOpponentMegas = computed(() => {
    const active = activeNames(this.context(), "enemy")
    return this.opponentMegas().filter(option => active.includes(option.name))
  })
  adviceMega = computed(() => {
    const candidate = this.previewMega()
    return this.activeOpponentMegas().find(option => option.key === candidate?.key)
  })
  private previewContext = computed(() => {
    const mega = this.previewMega()
    return mega ? withOpponentMega(this.context(), mega) : this.context()
  })
  private adviceContext = computed(() => this.adviceMega() ? this.previewContext() : this.context())
  preview = computed(() => liveTeamPreview(this.previewContext(), { excluded: this.previewExcluded(), teraIndex: this.previewTeraIndex(), weather: this.previewWeather() }))
  plan = computed(() => this.preview().recommendations.plans[0])
  advice = computed(() => analyzeLiveBattle(this.adviceContext()))
  damageAttackers = computed(() => activeNames(this.context(), this.direction()))
  damageAttacker = computed(() => {
    const attackers = this.damageAttackers()
    return attackers.find(name => name === this.damageAttackerChoices()[this.direction()]) ?? attackers[0]
  })
  damageTargetSide = computed<BattleSide>(() => this.direction() === "own" ? "enemy" : "own")
  damageTargets = computed(() => activeNames(this.context(), this.damageTargetSide()))
  damageMoves = computed(() => {
    const attacker = this.damageAttacker()
    return attacker ? liveDamageMoves(this.context(), this.direction(), attacker) : []
  })
  damageDetail = computed(() => {
    const selected = this.damageSelection()
    if (!selected || this.damageAttacker() !== selected.attacker || this.direction() !== selected.side) return undefined
    const move = this.damageMoves().find(move => move.name === selected.move)
    return (selected.side === selected.targetSide ? move?.allyHits : move?.hits)?.find(row => row.target === selected.target)
  })
  opponentPotentialMoves = computed(() => {
    const context = this.adviceContext()
    const incoming = this.advice().incoming
    const active = activeNames(context, "enemy")
    return this.enemies().map(rosterSet => {
      const species = rosterSet.species
      const set = effectiveLiveSet(context, "enemy", species)
      return {
        species,
        active: active.includes(species),
        estimated: !!set.estimated,
        moves: liveMoves(context, "enemy", species).map(({ name, alternative }) => ({
          name,
          alternative,
          category: getMoveData(name)?.category ?? "Unknown",
          hits: incoming.filter(row => row.attacker === species && row.move === name)
        }))
      }
    })
  })
  adviceName(side: BattleSide, name: string): string {
    const mega = this.adviceMega()
    return side === "enemy" && mega?.name === name ? mega.form : this.displayName(side, name)
  }
  adviceDamageTarget(row: LiveDamage): string {
    return this.adviceName(row.targetSide, row.target) + (row.side === row.targetSide ? " (ally)" : "")
  }
  damageTarget(row: LiveDamage): string {
    return this.displayName(row.targetSide, row.target) + (row.side === row.targetSide ? " (ally)" : "")
  }
  selectDamageSide(side: BattleSide): void {
    if (this.direction() === side) return
    this.direction.set(side)
    this.damageSelection.set(null)
    this.inspectorContent?.nativeElement.scrollTo(0, 0)
  }
  selectDamageAttacker(name: string): void {
    if (this.damageAttacker() === name) return
    this.damageAttackerChoices.update(choices => ({ ...choices, [this.direction()]: name }))
    this.damageSelection.set(null)
    this.inspectorContent?.nativeElement.scrollTo(0, 0)
  }
  toggleDamageDetails(hit: LiveDamage): void {
    this.damageSelection.set(this.damageDetail() === hit ? null : hit)
  }
  setExactHp(side: BattleSide, name: string, value: number | null): void {
    if (value === null || !Number.isFinite(value)) {
      this.setState(side, name, { exactHp: undefined })
      return
    }
    const max = this.maxHp(side, name)
    const hp = Math.min(max, Math.max(0, Math.trunc(value)))
    this.setState(side, name, { exactHp: hp, hp: hp * 100 / max })
  }
  maxHp(side: BattleSide, name: string): number {
    return livePokemon(this.context(), side, name).maxHp()
  }
  turnOrder = computed(() => estimateTurnOrder(this.context(), this.orderMoves()))

  constructor() {
    afterNextRender(() => {
      const preference = window.matchMedia("(prefers-reduced-motion: reduce)")
      this.reducedMotion.set(preference.matches)
      const update = () => this.reducedMotion.set(preference.matches)
      preference.addEventListener("change", update)
      this.destroyRef.onDestroy(() => preference.removeEventListener("change", update))
    })
    effect(() => {
      if (this.open())
        untracked(() => {
          this.pane.set(this.enemies().length ? "actions" : "opponents")
          this.mobileView.set(this.enemies().length ? "board" : "inspector")
          requestAnimationFrame(() => this.backButton?.nativeElement.focus())
        })
    })
    effect(() => {
      const team = this.team(),
        enemies = this.enemies()
      untracked(() => {
        const ownKey = team.map(p => p.species).join("|")
        const enemyKey = enemies.map(p => p.species).join("|")
        if (ownKey !== this.ownKey) {
          this.own.set(reconcileLayout(this.own(), team))
          this.ownState.update(states => Object.fromEntries(team.map(p => [p.species, states[p.species] ?? defaultCombatState()])))
          this.ownKey = ownKey
        }
        if (enemyKey !== this.enemyKey) {
          this.enemy.set(reconcileLayout(this.enemy(), enemies))
          this.enemyState.update(states => Object.fromEntries(enemies.map(p => [p.species, states[p.species] ?? defaultCombatState()])))
          this.enemyKey = enemyKey
        }
        const editing = this.editor()
        if (editing && !(editing.side === "own" ? team : enemies).some(p => p.species === editing.name)) this.editor.set(null)
        const detail = this.detail()
        if (detail && !(detail.side === "own" ? team : enemies).some(p => p.species === detail.name)) this.detail.set(null)
        const owner = this.megaWeatherOwner
        if (owner && !(owner.side === "own" ? team : enemies).some(set => set.species === owner.name)) this.megaWeatherOwner = undefined
      })
    })
    effect(() => {
      const { ownRedirect, enemyRedirect } = this.field()
      if (!ownRedirect && !enemyRedirect) return
      const active = this.redirectTargets()
      if (ownRedirect && !active.own.includes(ownRedirect)) this.updateField("ownRedirect", "")
      if (enemyRedirect && !active.enemy.includes(enemyRedirect)) this.updateField("enemyRedirect", "")
    })
    effect(() => {
      for (const { id: side } of this.sides) {
        const animation = this.megaAnimations()[side]
        if (!animation) continue
        const { name, form } = animation
        if (!this.open() || !this.animations() || !this.layout(side).active.includes(name) || this.state(side, name).hp === 0 || this.displayName(side, name) !== form) {
          this.megaAnimations.update(current => ({ ...current, [side]: undefined }))
        }
      }
    })
  }
  sideTitle(side: BattleSide): string {
    return side === "own" ? "Your side" : "Opponent"
  }
  chooseOrderMove(key: string, move: string): void {
    this.orderMoves.update(choices => ({ ...choices, [key]: move }))
  }
  showPane(pane: "actions" | "order" | "damage" | "field" | "opponents" | "preview"): void {
    if (this.pane() !== pane) this.inspectorContent?.nativeElement.scrollTo(0, 0)
    this.pane.set(pane)
    this.mobileView.set("inspector")
  }
  showDetails(side: BattleSide, name: string): void {
    this.editor.set(null)
    this.detail.set({ side, name })
  }
  close(): void {
    this.detail.set(null)
    this.editor.set(null)
    this.closed.emit()
  }
  escape(event: Event): void {
    if (event.target instanceof HTMLSelectElement) return
    event.stopPropagation()
    if (this.editor()) this.editor.set(null)
    else if (this.detail()) this.detail.set(null)
    else this.close()
  }
  setFor(side: BattleSide, name: string): TeamSet {
    return megaCalculationSet(this.originalSet(side, name), this.state(side, name))
  }
  activeMatchups(side: BattleSide) {
    return [...this.cards(side, "left"), ...this.cards(side, "right")].map(name => ({
      name,
      displayName: this.displayName(side, name),
      ...this.matchupProfile(side, name)
    }))
  }
  matchupProfile(side: BattleSide, name: string) {
    return liveMatchupProfile(this.context(), side, name)
  }
  typeBadge(type: string): string {
    return `type-${type.toLowerCase()}`
  }
  originalSet(side: BattleSide, name: string): TeamSet {
    return (side === "own" ? this.team() : this.enemies()).find(p => p.species === name)!
  }
  displayName(side: BattleSide, name: string): string {
    return (side === "own" ? this.team() : this.enemies()).some(set => set.species === name) ? this.setFor(side, name).species : name
  }
  megaOptions(side: BattleSide, name: string) {
    return megaOptions(this.originalSet(side, name))
  }
  isMega(side: BattleSide, name: string): boolean {
    return !!currentMegaForm(this.originalSet(side, name), this.state(side, name))
  }
  megaAnimationFor(side: BattleSide, name: string): MegaAnimation | undefined {
    const animation = this.megaAnimations()[side]
    return animation?.name === name && this.animations() && this.displayName(side, name) === animation.form ? animation : undefined
  }
  finishMegaAnimation(side: BattleSide, animation: MegaAnimation, event: AnimationEvent): void {
    if (event.target !== event.currentTarget || this.megaAnimations()[side] !== animation) return
    this.megaAnimations.update(current => ({ ...current, [side]: undefined }))
  }
  megaChoice(side: BattleSide, name: string): string {
    return selectedMegaForm(this.originalSet(side, name), this.state(side, name))
  }
  megaNote(side: BattleSide, name: string): string {
    return megaAssumption(this.originalSet(side, name), this.state(side, name))
  }
  chooseMega(side: BattleSide, name: string, form: string): void {
    if (!this.megaOptions(side, name).some(option => option.species === form)) return
    const active = this.isMega(side, name)
    this.setState(side, name, { megaChoice: form })
    if (active) this.toggleMega(side, name, true)
  }
  quickMega(side: BattleSide, name: string): void {
    if (!this.isMega(side, name) && !this.megaChoice(side, name)) {
      this.showDetails(side, name)
      return
    }
    this.toggleMega(side, name, !this.isMega(side, name))
  }
  toggleMega(side: BattleSide, name: string, enabled: boolean): void {
    const form = enabled ? this.megaChoice(side, name) : ""
    if (enabled && !form) {
      this.message.set("Choose a Mega form first.")
      return
    }
    const team = side === "own" ? this.team() : this.enemies()
    const state = side === "own" ? this.ownState : this.enemyState
    const previous = this.displayName(side, name)
    const next = setMegaForm(team, state(), name, form, defaultCombatState)
    const owner = this.megaWeatherOwner
    if (owner?.side === side && currentMegaForm(this.originalSet(side, owner.name), next[owner.name] ?? {}) !== owner.form) {
      if (this.field().weather === owner.weather) this.field.update(field => ({ ...field, weather: owner.previous }))
      this.megaWeatherOwner = undefined
    }
    state.set(next)
    this.setState(side, name, { abilityActive: false })
    const set = this.setFor(side, name)
    if (form && form !== previous && this.layout(side).active.includes(name)) {
      if (this.animations() && this.state(side, name).hp > 0) {
        this.megaAnimations.update(current => ({ ...current, [side]: { name, from: previous, form } }))
      }
      const weather = megaWeather(set.ability) as LiveField["weather"]
      if (weather) {
        this.megaWeatherOwner = { side, name, form, previous: this.field().weather, weather }
        this.field.update(field => ({ ...field, weather }))
      }
    }
    this.message.set(
      form ? `${set.species} selected: ${set.types.join(" / ")} · ${set.ability}. One Mega preview per side. Damage and actions updated.` : `${set.species} restored for the live calculations. Field changes after the Mega toggle are retained.`
    )
  }
  state(side: BattleSide, name: string): CombatState {
    return (side === "own" ? this.ownState() : this.enemyState())[name] ?? defaultCombatState()
  }
  layout(side: BattleSide): BattleLayout {
    return side === "own" ? this.own() : this.enemy()
  }
  cards(side: BattleSide, zone: BattleZone): string[] {
    const layout = this.layout(side)
    const names = zone === "bench" || zone === "reserve" ? layout[zone] : [layout.active[zone === "left" ? 0 : 1]].filter((name): name is string => !!name)
    return names.filter(name => (side === "own" ? this.team() : this.enemies()).some(set => set.species === name))
  }
  zoneFor(side: BattleSide, name: string): BattleZone {
    const layout = this.layout(side)
    return layout.active[0] === name ? "left" : layout.active[1] === name ? "right" : layout.bench.includes(name) ? "bench" : "reserve"
  }
  setState(side: BattleSide, name: string, patch: Partial<CombatState>): void {
    if (patch.hp !== undefined) patch = { ...patch, hp: Math.max(0, Math.min(100, Number(patch.hp) || 0)) }
    const signal = side === "own" ? this.ownState : this.enemyState
    signal.update(states => {
      const next = { ...states, [name]: { ...this.state(side, name), ...patch } }
      if (patch.tera) for (const other of Object.keys(next)) if (other !== name) next[other] = { ...next[other], tera: false }
      return next
    })
  }
  setBoost(side: BattleSide, name: string, stat: string, value: number): void {
    this.setState(side, name, { boosts: { ...this.state(side, name).boosts, [stat]: Number(value) } })
  }
  updateField<K extends keyof LiveField>(key: K, value: LiveField[K]): void {
    if (key === "weather") this.megaWeatherOwner = undefined
    this.field.update(field => ({ ...field, [key]: value }))
  }
  readonly canEnter = (drag: { data: { side: BattleSide } }, drop: { data: { side: BattleSide } }) => drag.data.side === drop.data.side
  drop(event: CdkDragDrop<{ side: BattleSide; zone: BattleZone }, unknown, { side: BattleSide; name: string }>): void {
    const target = [...event.container.element.nativeElement.querySelectorAll<HTMLElement>(".battle-card")].find(card => {
      const bounds = card.getBoundingClientRect()
      return event.dropPoint.x >= bounds.left && event.dropPoint.x <= bounds.right && event.dropPoint.y >= bounds.top && event.dropPoint.y <= bounds.bottom
    })?.dataset["species"]
    if (event.item.data.side === event.container.data.side) this.move(event.item.data.side, event.item.data.name, event.container.data.zone, target)
  }
  move(side: BattleSide, name: string, zone: BattleZone, benchTarget?: string): void {
    const before = this.layout(side)
    const result = placePokemon(before, name, zone, benchTarget)
    this.message.set(result.error)
    if (result.error) return
    ;(side === "own" ? this.own : this.enemy).set(result.layout)
    const replacement = result.layout.active.find(species => !!species && !before.active.includes(species))
    if (zone === "bench" && before.active.includes(name) && replacement) this.message.set(`${name} moved to the bench; ${replacement} takes its active slot.`)
    for (const species of [...before.active, ...result.layout.active].filter((value): value is string => !!value)) {
      const wasActive = before.active.includes(species),
        nowActive = result.layout.active.includes(species)
      if (wasActive && !nowActive) this.setState(side, species, { boosts: {}, protected: false, fresh: false, lockedMove: "", abilityActive: false, helpingHand: false, fireBoost: false, lastMoveFailed: false, trapped: false })
      if (!wasActive && nowActive) this.setState(side, species, { fresh: true, protected: false })
    }
  }
  usePlan(): void {
    const plan = this.plan()
    if (!plan) return
    const names = this.team().map(p => p.species)
    this.own.set({ active: [names[plan.leads[0]], names[plan.leads[1]]], bench: plan.back.map(i => names[i]), reserve: names.filter((_, i) => plan.omitted.includes(i)) })
    this.message.set("Suggested four placed. Drag to adjust before or during the battle.")
  }
  reset(): void {
    this.orderMoves.set({})
    this.damageAttackerChoices.set({})
    this.damageSelection.set(null)
    this.opponentMegaChoice.set(null)
    this.detail.set(null)
    this.megaAnimations.set({})
    this.megaWeatherOwner = undefined
    this.own.set(emptyLayout(this.team()))
    this.enemy.set(emptyLayout(this.enemies()))
    this.ownState.set({})
    this.enemyState.set({})
    this.field.set(defaultLiveField())
    this.battleNotes.set("")
    this.editor.set(null)
    this.message.set("Battle reset. Team imports and common sets are retained.")
  }
  applySetters(): void {
    const sets = [...activeNames(this.context(), "own").map(n => this.setFor("own", n)), ...activeNames(this.context(), "enemy").map(n => this.setFor("enemy", n))]
    const weathers = [...new Set(sets.map(p => weatherSetters[p.ability]).filter(weather => weather !== undefined))]
    const terrains = [...new Set(sets.map(p => terrainSetters[p.ability]).filter(terrain => terrain !== undefined))]
    if (!weathers.length && !terrains.length) {
      this.message.set("No active Pokémon has a recorded weather or terrain setter ability.")
      return
    }
    if (weathers.length === 1) this.updateField("weather", weathers[0])
    if (terrains.length === 1) this.updateField("terrain", terrains[0])
    this.message.set(
      weathers.length > 1 || terrains.length > 1
        ? "Competing setters are active. Choose the field that actually won the entry order; unambiguous fields were applied."
        : "Active setter effects applied where identified. Field effects remain until you change or reset them."
    )
  }
  intimidate(side: BattleSide, name: string): void {
    const context = this.context(),
      other = side === "own" ? "enemy" : "own"
    const source = livePokemon(context, side, name)
    source.abilityOn = true
    for (const foe of activeNames(context, other)) {
      const target = livePokemon(context, other, foe)
      checkIntimidate(source, target)
      this.setState(other, foe, { boosts: target.boosts })
    }
    this.message.set(`${name}'s Intimidate applied once to the current opposing active slots. Check other entry effects in the game.`)
  }
  statsLabel(side: BattleSide, name: string): string {
    return resolveLiveStats(this.setFor(side, name), side === "enemy" ? this.usage()[name] : undefined, this.state(side, name).stats, this.champions()).label
  }
  edit(side: BattleSide, name: string): void {
    this.detail.set(null)
    const stats = resolveLiveStats(this.setFor(side, name), side === "enemy" ? this.usage()[name] : undefined, this.state(side, name).stats, this.champions()).stats
    this.statNature = stats.nature ?? "Serious"
    this.statLevel = stats.level ?? 50
    this.statSystem = stats.sps ? "sp" : "ev"
    this.statInvestment = this.statKeys.map(key => (stats.sps ?? stats.evs)?.[key] ?? 0).join("/")
    this.statIvs = this.statKeys.map(key => stats.ivs?.[key] ?? 31).join("/")
    this.statTera = this.state(side, name).teraType ?? this.setFor(side, name).teraType
    this.editor.set({ side, name })
  }
  saveStats(): void {
    const editor = this.editor()
    if (!editor) return
    const investment = this.statInvestment.split("/").map(value => Number(value.trim()))
    const ivs = this.statIvs.split("/").map(value => Number(value.trim()))
    const maximum = this.statSystem === "sp" ? 32 : 252,
      total = this.statSystem === "sp" ? 66 : 510
    if (
      !getNatureData(this.statNature) ||
      !Number.isInteger(this.statLevel) ||
      this.statLevel < 1 ||
      this.statLevel > 100 ||
      investment.length !== 6 ||
      ivs.length !== 6 ||
      investment.some(v => !Number.isInteger(v) || v < 0 || v > maximum) ||
      investment.reduce((sum, v) => sum + v, 0) > total ||
      ivs.some(v => !Number.isInteger(v) || v < 0 || v > 31)
    ) {
      this.message.set("Check level 1–100, six investment values within the selected game's limits, and six IVs from 0–31.")
      return
    }
    const stats: SetStats = {
      level: this.statLevel,
      nature: this.statNature,
      [this.statSystem === "sp" ? "sps" : "evs"]: Object.fromEntries(this.statKeys.map((key, i) => [key, investment[i]])),
      ivs: this.statSystem === "ev" ? Object.fromEntries(this.statKeys.map((key, i) => [key, ivs[i]])) : undefined
    }
    this.setState(editor.side, editor.name, { stats, teraType: this.statTera, tera: !!this.statTera && this.state(editor.side, editor.name).tera })
    this.message.set(`${editor.name}'s live stats updated. Imported team text is retained.`)
  }
}
