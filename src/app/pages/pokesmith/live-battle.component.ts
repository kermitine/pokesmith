import { afterNextRender, Component, computed, DestroyRef, effect, ElementRef, inject, input, output, signal, TemplateRef, untracked, ViewChild } from "@angular/core"
import { DecimalPipe, NgTemplateOutlet } from "@angular/common"
import { A11yModule } from "@angular/cdk/a11y"
import { FormsModule } from "@angular/forms"
import { CdkDragDrop, DragDropModule } from "@angular/cdk/drag-drop"
import { getMoveData } from "@data/move-data"
import { NATURE_DETAILS, getNatureData } from "@data/nature-data"
import { StatsTable } from "@data/types"
import { checkIntimidate } from "@calc/engine/pre-damage-effects"
import { BringPlan } from "../../../domain/pokesmith/bring-plan"
import { ALL_TYPES, defense, Matchup, moveCoverage, SetStats, TeamSet, UsageSummary } from "../../../domain/pokesmith/team-analysis"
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
  LiveContext,
  LiveDamage,
  LiveField,
  liveMoves,
  livePokemon,
  liveSpeedField,
  placePokemon,
  reconcileLayout,
  resolveLiveStats
} from "../../../domain/pokesmith/live-battle"

type LiveDamageGroup = { side: BattleSide; attacker: string; move: string; spread: boolean; rows: LiveDamage[] }

@Component({ selector: "app-live-battle", imports: [FormsModule, DragDropModule, NgTemplateOutlet, DecimalPipe, A11yModule, BattleSpriteComponent], templateUrl: "./live-battle.component.html" })
export class LiveBattleComponent {
  team = input.required<TeamSet[]>()
  enemies = input.required<TeamSet[]>()
  usage = input.required<Record<string, UsageSummary>>()
  champions = input(false)
  plan = input<BringPlan>()
  open = input(false)
  opponentTemplate = input.required<TemplateRef<unknown>>()
  setsTemplate = input.required<TemplateRef<unknown>>()
  previewTemplate = input.required<TemplateRef<unknown>>()
  closed = output<void>()
  pane = signal<"actions" | "order" | "damage" | "field" | "opponents" | "preview">("actions")
  mobileView = signal<"board" | "inspector">("board")
  detail = signal<{ side: BattleSide; name: string } | null>(null)
  @ViewChild("backButton") private backButton?: ElementRef<HTMLButtonElement>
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
  turn = signal(1)
  readonly battleNotes = signal("")
  message = signal("")
  editor = signal<{ side: BattleSide; name: string } | null>(null)
  direction = signal<BattleSide>("own")
  orderMoves = signal<Record<string, string>>({})
  animationPreference = signal<boolean | null>(null)
  private reducedMotion = signal(false)
  private destroyRef = inject(DestroyRef)
  animations = computed(() => this.animationPreference() ?? !this.reducedMotion())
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
  readonly screenFields = [
    { key: "ownReflect", label: "Your Reflect" },
    { key: "ownScreen", label: "Your Light Screen" },
    { key: "enemyReflect", label: "Their Reflect" },
    { key: "enemyScreen", label: "Their Light Screen" },
    { key: "ownVeil", label: "Your Aurora Veil" },
    { key: "enemyVeil", label: "Their Aurora Veil" },
    { key: "ownWideGuard", label: "Your Wide Guard" },
    { key: "enemyWideGuard", label: "Their Wide Guard" }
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
  advice = computed(() => analyzeLiveBattle(this.context()))
  damageRows = computed(() => (this.direction() === "own" ? this.advice().outgoing : this.advice().incoming))
  damageGroups = computed<LiveDamageGroup[]>(() => {
    const groups: LiveDamageGroup[] = []
    for (const row of this.damageRows()) {
      const spread = ["allAdjacent", "allAdjacentFoes"].includes(getMoveData(row.move)?.target ?? "")
      const group = spread ? groups.find(candidate => candidate.spread && candidate.side === row.side && candidate.attacker === row.attacker && candidate.move === row.move) : undefined
      if (group) group.rows.push(row)
      else groups.push({ side: row.side, attacker: row.attacker, move: row.move, spread, rows: [row] })
    }
    return groups
  })
  opponentPotentialMoves = computed(() => {
    const incoming = this.advice().incoming
    const active = activeNames(this.context(), "enemy")
    return this.enemies().map(rosterSet => {
      const species = rosterSet.species
      const set = this.setFor("enemy", species)
      return {
        species,
        active: active.includes(species),
        estimated: !!set.estimated,
        moves: liveMoves(this.context(), "enemy", species).map(({ name, alternative }) => ({
          name,
          alternative,
          category: getMoveData(name)?.category ?? "Unknown",
          hits: incoming.filter(row => row.attacker === species && row.move === name)
        }))
      }
    })
  })
  damageTarget(row: LiveDamage): string {
    return this.displayName(row.targetSide, row.target) + (row.side === row.targetSide ? " (ally)" : "")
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
  }
  sideTitle(side: BattleSide): string {
    return side === "own" ? "Your side" : "Opponent"
  }
  chooseOrderMove(key: string, move: string): void {
    this.orderMoves.update(choices => ({ ...choices, [key]: move }))
  }
  showPane(pane: "actions" | "order" | "damage" | "field" | "opponents" | "preview"): void {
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
  defenseProfile(side: BattleSide, name: string): { weaknesses: Matchup[]; resistances: Matchup[]; immunities: Matchup[] } {
    const state = this.state(side, name)
    const set = this.setFor(side, name)
    const matchups = defense({ ...set, teraType: state.teraType || set.teraType }, { tera: !this.champions() && state.tera })
    return {
      weaknesses: matchups.filter(matchup => matchup.multiplier > 1),
      resistances: matchups.filter(matchup => matchup.multiplier > 0 && matchup.multiplier < 1),
      immunities: matchups.filter(matchup => matchup.multiplier === 0)
    }
  }
  coverageProfile(side: BattleSide, name: string) {
    const set = this.setFor(side, name)
    const state = this.state(side, name)
    const options = { tera: !this.champions() && state.tera, weather: liveSpeedField(this.context(), side).weather }
    const covered = new Set(moveCoverage({ ...set, teraType: state.teraType || set.teraType }, options).flatMap(move => move.targets))
    return { types: ALL_TYPES.filter(type => covered.has(type)), hasMoves: set.moves.length > 0, estimated: set.estimated }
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
    const previousForm = currentMegaForm(this.originalSet(side, name), this.state(side, name))
    const next = setMegaForm(team, state(), name, form, defaultCombatState)
    const owner = this.megaWeatherOwner
    if (owner?.side === side && currentMegaForm(this.originalSet(side, owner.name), next[owner.name] ?? {}) !== owner.form) {
      if (this.field().weather === owner.weather) this.field.update(field => ({ ...field, weather: owner.previous }))
      this.megaWeatherOwner = undefined
    }
    state.set(next)
    this.setState(side, name, { abilityActive: false })
    const set = this.setFor(side, name)
    if (form && form !== previousForm && this.layout(side).active.includes(name)) {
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
  sprite(name: string): string {
    return `assets/sprites/pokemon-home/${encodeURIComponent(name === "Type: Null" ? "Type-Null" : name)}.webp`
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
  updateField(key: keyof LiveField, value: string | number | boolean): void {
    if (key === "weather") this.megaWeatherOwner = undefined
    if (["room", "ownTailwind", "enemyTailwind"].includes(key)) value = Math.max(0, Math.min(key === "room" ? 5 : 4, Math.trunc(Number(value) || 0)))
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
    this.detail.set(null)
    this.megaWeatherOwner = undefined
    this.own.set(emptyLayout(this.team()))
    this.enemy.set(emptyLayout(this.enemies()))
    this.ownState.set({})
    this.enemyState.set({})
    this.field.set(defaultLiveField())
    this.turn.set(1)
    this.battleNotes.set("")
    this.editor.set(null)
    this.message.set("Battle reset. Team imports and common sets are retained.")
  }
  nextTurn(): void {
    this.orderMoves.set({})
    for (const side of ["own", "enemy"] as const) for (const name of this.layout(side).active) if (name) this.setState(side, name, { fresh: false, protected: false, helpingHand: false })
    this.field.update(field => ({
      ...field,
      room: Math.max(0, field.room - 1),
      ownTailwind: Math.max(0, field.ownTailwind - 1),
      enemyTailwind: Math.max(0, field.enemyTailwind - 1),
      ownWideGuard: false,
      enemyWideGuard: false,
      ownRedirect: "",
      enemyRedirect: "",
      ownRedirectMove: undefined,
      enemyRedirectMove: undefined
    }))
    this.turn.update(turn => turn + 1)
    this.message.set("Turn advanced. Update HP, status, boosts and remaining field effects from the game; damage is not applied automatically.")
  }
  applySetters(): void {
    const sets = [...activeNames(this.context(), "own").map(n => this.setFor("own", n)), ...activeNames(this.context(), "enemy").map(n => this.setFor("enemy", n))]
    const weather: Record<string, string> = {
      Drought: "Sun",
      Drizzle: "Rain",
      "Snow Warning": "Snow",
      "Sand Stream": "Sand",
      "Orichalcum Pulse": "Sun",
      "Primordial Sea": "Heavy Rain",
      "Desolate Land": "Harsh Sunshine",
      "Delta Stream": "Strong Winds"
    }
    const terrain: Record<string, string> = { "Psychic Surge": "Psychic", "Grassy Surge": "Grassy", "Electric Surge": "Electric", "Hadron Engine": "Electric", "Misty Surge": "Misty" }
    const weathers = [...new Set(sets.flatMap(p => (weather[p.ability] ? [weather[p.ability]] : [])))]
    const terrains = [...new Set(sets.flatMap(p => (terrain[p.ability] ? [terrain[p.ability]] : [])))]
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
