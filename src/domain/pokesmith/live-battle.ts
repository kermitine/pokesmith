import { Field, Move, Pokemon } from "@calc"
import { calculateDamage } from "@calc/engine/calculate"
import { consumeBerryIfTriggered, getBerryRecovery } from "@calc/engine/berry"
import { computeMultiHitKOChance } from "@calc/engine/ko-chance"
import { checkIntimidate, checkItem } from "@calc/engine/pre-damage-effects"
import { getFinalSpeed, getQPBoostedStat, isGrounded } from "@calc/engine/stats"
import { extractDamageSubArrays } from "@calc/model/result"
import { getMoveData } from "@data/move-data"
import { AbilityName, ItemName, NatureName, StatsTable, StatusName, Terrain, TypeName, Weather } from "@data/types"
import { defense, moveMultiplier, moveType, SetStats, TeamSet, UsageSummary } from "./team-analysis"
import { currentMegaForm, megaAssumption, megaCalculationSet, megaOptions, MegaState, megaWeather, setMegaForm } from "./mega-evolution"

export type BattleSide = "own" | "enemy"
export type BattleZone = "left" | "right" | "bench" | "reserve"
export interface BattleLayout {
  active: [string | null, string | null]
  bench: string[]
  reserve: string[]
}
export interface CombatState extends MegaState {
  hp: number
  exactHp?: number
  status: StatusName | ""
  boosts: Partial<StatsTable>
  tera: boolean
  teraType?: string
  protected: boolean
  fresh: boolean
  abilityActive: boolean
  fireBoost?: boolean
  helpingHand?: boolean
  lastMoveFailed?: boolean
  lockedMove: string
  trapped?: boolean
  itemGone?: boolean
  stats?: SetStats
}
export interface LiveField {
  weather: Weather | ""
  terrain: Terrain | ""
  room: boolean
  ownTailwind: boolean
  enemyTailwind: boolean
  ownReflect: boolean
  enemyReflect: boolean
  ownScreen: boolean
  enemyScreen: boolean
  ownVeil: boolean
  enemyVeil: boolean
  ownWideGuard: boolean
  enemyWideGuard: boolean
  ownRedirect: string
  enemyRedirect: string
  ownRedirectMove?: string
  enemyRedirectMove?: string
}
export interface LiveContext {
  team: TeamSet[]
  enemies: TeamSet[]
  own: BattleLayout
  enemy: BattleLayout
  ownState: Record<string, CombatState>
  enemyState: Record<string, CombatState>
  field: LiveField
  usage: Record<string, UsageSummary>
  champions?: boolean
}
export interface LiveDamage {
  side: BattleSide
  attacker: string
  target: string
  targetSide: BattleSide
  move: string
  min: number
  max: number
  minPercent: number
  maxPercent: number
  expectedDamage?: number
  healingBerry?: { recovery: number; threshold: number }
  targetHp: number
  targetMaxHp: number
  speed: number
  targetSpeed: number
  priority: number
  accuracy: number
  koChance?: number
  hitCount?: string
  note: string
  error?: string
  survival?: boolean
}
export interface LiveAction {
  actor: string
  kind: "attack" | "switch" | "support"
  label: string
  target: string
  score: number
  reason: string
  damage?: LiveDamage
  pivotTo?: string
}
export interface LiveAdvice {
  plans: { actions: LiveAction[]; score: number; note: string }[]
  opponentPlans: { actions: LiveAction[]; score: number; note: string }[]
  outgoing: LiveDamage[]
  incoming: LiveDamage[]
  warnings: string[]
}

export const defaultCombatState = (): CombatState => ({ hp: 100, status: "", boosts: {}, tera: false, protected: false, fresh: true, abilityActive: false, lockedMove: "" })
export const defaultLiveField = (): LiveField => ({
  weather: "",
  terrain: "",
  room: false,
  ownTailwind: false,
  enemyTailwind: false,
  ownReflect: false,
  enemyReflect: false,
  ownScreen: false,
  enemyScreen: false,
  ownVeil: false,
  enemyVeil: false,
  ownWideGuard: false,
  enemyWideGuard: false,
  ownRedirect: "",
  enemyRedirect: ""
})
export const emptyLayout = (team: TeamSet[]): BattleLayout => ({ active: [null, null], bench: [], reserve: team.map(p => p.species) })
export function reconcileLayout(layout: BattleLayout, team: TeamSet[]): BattleLayout {
  const names = team.map(p => p.species)
  const active = layout.active.map(name => (name && names.includes(name) ? name : null)) as BattleLayout["active"]
  const bench = layout.bench.filter(name => names.includes(name))
  const reserve = names.filter(name => !active.includes(name) && !bench.includes(name))
  return { active, bench, reserve }
}
export function placePokemon(layout: BattleLayout, species: string, zone: BattleZone, benchTarget?: string): { layout: BattleLayout; error: string } {
  const all = [...layout.active, ...layout.bench, ...layout.reserve]
  if (!all.includes(species)) return { layout, error: "That Pokémon is no longer on this roster." }
  const sourceSlot = layout.active.indexOf(species)
  const fromBench = layout.bench.includes(species)
  const fromReserve = layout.reserve.includes(species)
  const active = layout.active.map(name => (name === species ? null : name)) as BattleLayout["active"]
  const bench = layout.bench.filter(name => name !== species)
  const reserve = layout.reserve.filter(name => name !== species)
  if (zone === "left" || zone === "right") {
    const slot = zone === "left" ? 0 : 1
    const replaced = active[slot]
    active[slot] = species
    if (replaced) {
      if (sourceSlot >= 0) active[sourceSlot] = replaced
      else if (fromBench) bench.push(replaced)
      else reserve.push(replaced)
    }
  } else if (zone === "bench" && bench.length === 2 && sourceSlot >= 0) {
    const target = benchTarget && bench.includes(benchTarget) ? bench.indexOf(benchTarget) : 0
    active[sourceSlot] = bench[target]
    bench[target] = species
  } else if (zone === "bench") bench.push(species)
  else reserve.push(species)
  if (bench.length > 2 || active.filter(Boolean).length + bench.length > 4) return { layout, error: "A VGC battle has two active slots and at most two in back. Move a member out first, or drop onto an occupied active slot to swap." }
  if (!fromReserve && zone === "reserve") reserve.sort((a, b) => all.indexOf(a) - all.indexOf(b))
  return { layout: { active, bench, reserve }, error: "" }
}

export function resolveLiveStats(set: TeamSet, usage?: UsageSummary, override?: SetStats, champions = false): { stats: SetStats; label: string; estimated: boolean } {
  const entered = set.stats ?? {}
  const common = usage?.spreads?.[0]
  const commonNature = common?.nature ? undefined : usage?.commonNature
  const stats: SetStats = {
    level: 50,
    nature: common?.nature ?? commonNature?.name ?? "Serious",
    ...(common ? (common.system === "sp" ? { sps: common.investment } : { evs: common.investment }) : champions ? { sps: {} } : { evs: {} })
  }
  for (const values of [entered, override]) {
    if (!values) continue
    if (values.level !== undefined) stats.level = values.level
    if (values.nature) stats.nature = values.nature
    if (values.evs) {
      stats.evs = values.evs
      delete stats.sps
    }
    if (values.sps) {
      stats.sps = values.sps
      delete stats.evs
    }
    if (values.ivs) stats.ivs = values.ivs
  }
  const supplied = !!(override?.evs || override?.sps || entered.evs || entered.sps)
  const system = stats.sps ? "SP" : "EV"
  const suppliedNature = override?.nature || entered.nature
  const estimated = !(supplied && suppliedNature)
  const label = supplied ? `Entered ${system} spread` : common ? `Common ${system} spread (${common.percent.toFixed(1)}%)` : `Baseline: zero ${system}s`
  const natureLabel = !suppliedNature && commonNature ? `${commonNature.name} (usage ${commonNature.percent.toFixed(1)}%)` : stats.nature
  return { stats, estimated, label: `${label} · Lv ${stats.level} · ${natureLabel}${stats.sps ? "" : " · unspecified IVs 31"}` }
}

export function stateFor(context: LiveContext, side: BattleSide, species: string): CombatState {
  return (side === "own" ? context.ownState : context.enemyState)[species] ?? defaultCombatState()
}
export function effectiveLiveSet(context: LiveContext, side: BattleSide, species: string): TeamSet {
  const set = (side === "own" ? context.team : context.enemies).find(p => p.species === species)!
  return megaCalculationSet(set, stateFor(context, side, species))
}
const setFor = effectiveLiveSet
const opposite = (side: BattleSide): BattleSide => (side === "own" ? "enemy" : "own")

export interface OpponentMega {
  key: string
  name: string
  form: string
  evidence: "Entered stone" | "Estimated stone" | "Possible form"
}

export function possibleOpponentMegas(context: LiveContext): OpponentMega[] {
  if (context.enemies.some(set => currentMegaForm(set, stateFor(context, "enemy", set.species)))) return []
  return context.enemies.flatMap(set => {
    const state = stateFor(context, "enemy", set.species)
    if (state.hp === 0 || state.itemGone || (!context.champions && state.tera)) return []
    const enteredItem = set.knownSet?.item || (set.estimated ? "" : set.item)
    return megaOptions(set)
      .filter(option => !enteredItem || option.stone === enteredItem)
      .map(option => ({
        key: `${set.species}|${option.species}`,
        name: set.species,
        form: option.species,
        evidence: enteredItem ? "Entered stone" : option.stone === set.item ? "Estimated stone" : "Possible form"
      }))
  })
}

export function withOpponentMega(context: LiveContext, mega: OpponentMega): LiveContext {
  const enemyState = setMegaForm(context.enemies, context.enemyState, mega.name, mega.form, defaultCombatState)
  if (enemyState === context.enemyState) return context
  const projected = updateState({ ...context, enemyState }, "enemy", mega.name, { abilityActive: false })
  const weather = megaWeather(setFor(projected, "enemy", mega.name).ability) as LiveField["weather"]
  return weather && activeNames(projected, "enemy").includes(mega.name) ? { ...projected, field: { ...projected.field, weather } } : projected
}

export function activeNames(context: LiveContext, side: BattleSide): string[] {
  const roster = side === "own" ? context.team : context.enemies
  return context[side].active.filter((name): name is string => !!name && roster.some(set => set.species === name) && stateFor(context, side, name).hp > 0)
}
export function livePokemon(context: LiveContext, side: BattleSide, species: string): Pokemon {
  const set = setFor(context, side, species)
  const state = stateFor(context, side, species)
  const { stats } = resolveLiveStats(set, side === "enemy" ? context.usage[species] : undefined, state.stats, context.champions)
  const pokemon = new Pokemon(set.species, {
    level: stats.level,
    nature: stats.nature as NatureName,
    evs: stats.evs,
    sps: stats.sps,
    ivs: stats.sps ? undefined : stats.ivs,
    ability: set.ability as AbilityName,
    item: (set.item as ItemName) || undefined,
    boosts: state.boosts,
    status: state.status,
    teraType: !context.champions && state.tera && !set.species.includes("-Mega") && (state.teraType || set.teraType) ? ((state.teraType || set.teraType) as TypeName) : undefined,
    abilityOn: set.ability !== "Intimidate" && state.abilityActive,
    fireBoost: context.champions && state.fireBoost,
    boostedStat: ["Protosynthesis", "Quark Drive"].includes(set.ability) ? "auto" : undefined
  })
  // The calculator normally defaults to a species' first ability. Unknown stays unknown here.
  pokemon.ability = (set.ability as AbilityName) || undefined
  if (["Protosynthesis", "Quark Drive"].includes(set.ability) && state.abilityActive) pokemon.boostedStat = getQPBoostedStat(pokemon) as typeof pokemon.boostedStat
  const maxHp = pokemon.maxHp()
  pokemon.originalCurrentHp = state.hp <= 0 ? 0 : Math.max(1, Math.min(maxHp, state.exactHp ?? Math.min(state.hp < 100 ? maxHp - 1 : maxHp, Math.round(maxHp * state.hp / 100))))
  checkItem(pokemon, false)
  return pokemon
}

/** The same current weather, terrain and Tailwind used by damage and turn order. */
export function liveSpeedField(context: LiveContext, side: BattleSide): Field {
  const weatherSuppressed = (["own", "enemy"] as const).some(team => activeNames(context, team).some(name => ["Cloud Nine", "Air Lock"].includes(setFor(context, team, name).ability)))
  return new Field({
    gameType: "Doubles",
    weather: weatherSuppressed ? undefined : context.field.weather || undefined,
    terrain: context.field.terrain || undefined,
    attackerSide: { isTailwind: context.field[side === "own" ? "ownTailwind" : "enemyTailwind"] },
    defenderSide: { isTailwind: context.field[side === "own" ? "enemyTailwind" : "ownTailwind"] }
  })
}

function liveMatchupSet(context: LiveContext, side: BattleSide, species: string) {
  const set = setFor(context, side, species)
  const state = stateFor(context, side, species)
  return { set: { ...set, teraType: state.teraType || set.teraType }, tera: !context.champions && state.tera, hp: state.hp }
}

export function liveMatchupProfile(context: LiveContext, side: BattleSide, species: string) {
  const otherSide = opposite(side)
  const roster = otherSide === "own" ? context.team : context.enemies
  const member = liveMatchupSet(context, side, species)
  const weather = liveSpeedField(context, side).weather
  const canHit = (attacker: typeof member, target: typeof member) =>
    attacker.set.moves.some(move => (moveMultiplier(attacker.set, move, target.set, { tera: attacker.tera, weather }, target.tera) ?? 0) > 1)
  const targets = new Set<string>()
  const attackers = new Set<string>()
  for (const { species: opposingSpecies } of roster) {
    const opponent = liveMatchupSet(context, otherSide, opposingSpecies)
    if (canHit(member, opponent)) targets.add(opponent.set.species)
    if (opponent.hp > 0 && canHit(opponent, member)) attackers.add(opponent.set.species)
  }
  const matchups = defense(member.set, { tera: member.tera })
  return {
    defense: {
      weaknesses: matchups.filter(matchup => matchup.multiplier > 1),
      resistances: matchups.filter(matchup => matchup.multiplier > 0 && matchup.multiplier < 1),
      immunities: matchups.filter(matchup => matchup.multiplier === 0)
    },
    attackers: [...attackers],
    coverage: {
      targets: [...targets],
      emptyLabel: !roster.length ? "No opposing team" : member.set.moves.length ? "None" : "Moves unknown",
      estimated: member.set.estimated
    }
  }
}

// Heal-flag moves in Pokémon Showdown's data/moves.ts. The bundled damage data
// retains drain but not the heal flag, so status healing needs this small lookup.
const TRIAGE_MOVES = new Set([
  "Absorb",
  "Bitter Blade",
  "Bouncy Bubble",
  "Draining Kiss",
  "Drain Punch",
  "Dream Eater",
  "Floral Healing",
  "Giga Drain",
  "Healing Wish",
  "Heal Order",
  "Heal Pulse",
  "Horn Leech",
  "Jungle Healing",
  "Leech Life",
  "Life Dew",
  "Lunar Blessing",
  "Lunar Dance",
  "Matcha Gotcha",
  "Mega Drain",
  "Milk Drink",
  "Moonlight",
  "Morning Sun",
  "Oblivion Wing",
  "Parabolic Charge",
  "Purify",
  "Recover",
  "Rest",
  "Revival Blessing",
  "Roost",
  "Shore Up",
  "Slack Off",
  "Soft-Boiled",
  "Strength Sap",
  "Swallow",
  "Synthesis",
  "Wish"
])

// The bundled damage dataset omits negative priorities. Values match Showdown's
// data/moves.ts; in particular, selecting Trick Room must not act at priority 0.
const NEGATIVE_PRIORITY: Record<string, number> = {
  "Trick Room": -7,
  "Circle Throw": -6,
  "Dragon Tail": -6,
  Roar: -6,
  Teleport: -6,
  Whirlwind: -6,
  Counter: -5,
  "Mirror Coat": -5,
  Avalanche: -4,
  Revenge: -4,
  "Beak Blast": -3,
  "Focus Punch": -3,
  "Shell Trap": -3,
  "Vital Throw": -1
}

export function liveMovePriority(pokemon: Pokemon, moveName: string, field: Field): number {
  const move = getMoveData(moveName)
  if (!move) return 0
  let priority = NEGATIVE_PRIORITY[moveName] ?? move.priority ?? 0
  if (moveName === "Grassy Glide") priority = field.terrain === "Grassy" && isGrounded(pokemon, field) ? 1 : 0
  if (pokemon.hasAbility("Prankster") && (move.category ?? "Status") === "Status") priority++
  if (pokemon.hasAbility("Gale Wings") && move.type === "Flying" && pokemon.currentHp() === pokemon.maxHp()) priority++
  if (pokemon.hasAbility("Triage") && TRIAGE_MOVES.has(moveName)) priority += 3
  return priority
}

function fieldFor(context: LiveContext, side: BattleSide, attackerName: string, targetName: string, moveName: string, targetSide = opposite(side)): Field {
  const field = context.field
  const ownPartner = activeNames(context, side)
    .filter(name => name !== attackerName)
    .map(name => setFor(context, side, name))
  const targetPartner = activeNames(context, targetSide)
    .filter(name => name !== targetName && (targetSide !== side || name !== attackerName))
    .map(name => setFor(context, targetSide, name))
  const all = [...activeNames(context, "own").map(name => setFor(context, "own", name)), ...activeNames(context, "enemy").map(name => setFor(context, "enemy", name))]
  const ability = (name: string) => all.some(p => p.ability === name)
  const data = getMoveData(moveName)!
  const targets = activeNames(context, opposite(side)).length + (data.target === "allAdjacent" ? ownPartner.length : 0)
  return new Field({
    gameType: "Doubles",
    spreadTargets: targets,
    weather: liveSpeedField(context, side).weather,
    terrain: field.terrain || undefined,
    isFairyAura: ability("Fairy Aura"),
    isDarkAura: ability("Dark Aura"),
    isAuraBreak: ability("Aura Break"),
    isBeadsOfRuin: ability("Beads of Ruin"),
    isSwordOfRuin: ability("Sword of Ruin"),
    isTabletsOfRuin: ability("Tablets of Ruin"),
    isVesselOfRuin: ability("Vessel of Ruin"),
    attackerSide: {
      isTailwind: field[side === "own" ? "ownTailwind" : "enemyTailwind"],
      isHelpingHand: !!stateFor(context, side, attackerName).helpingHand,
      isBattery: ownPartner.some(p => p.ability === "Battery"),
      isPowerSpot: ownPartner.some(p => p.ability === "Power Spot"),
      isSteelySpirit: ownPartner.some(p => p.ability === "Steely Spirit"),
      isFlowerGift: ownPartner.some(p => p.ability === "Flower Gift")
    },
    defenderSide: {
      isTailwind: field[targetSide === "own" ? "ownTailwind" : "enemyTailwind"],
      isReflect: field[targetSide === "own" ? "ownReflect" : "enemyReflect"],
      isLightScreen: field[targetSide === "own" ? "ownScreen" : "enemyScreen"],
      isAuroraVeil: field[targetSide === "own" ? "ownVeil" : "enemyVeil"],
      isProtected: stateFor(context, targetSide, targetName).protected,
      isFriendGuard: targetPartner.some(p => p.ability === "Friend Guard"),
      isFlowerGift: targetPartner.some(p => p.ability === "Flower Gift")
    }
  })
}

export function liveAccuracy(context: LiveContext, moveName: string): number {
  const accuracy = getMoveData(moveName)?.accuracy
  if (context.champions) {
    if (moveName === "Rock Slide") return 95
    if (["Screech", "Steel Wing", "Metal Sound", "Frost Breath"].includes(moveName)) return 100
  }
  return typeof accuracy === "number" ? accuracy : 100
}

export function spreadMove(move: string): boolean {
  return ["allAdjacent", "allAdjacentFoes"].includes(getMoveData(move)?.target ?? "")
}

function liveRedirect(context: LiveContext, side: BattleSide, actor: string, attacker: Pokemon, move: string): string {
  const other = opposite(side)
  if (!["normal", "adjacentFoe", "any", "randomNormal"].includes(getMoveData(move)?.target ?? "") || attacker.hasAbility("Stalwart", "Propeller Tail") || move === "Snipe Shot") return ""
  const redirect = context.field[other === "own" ? "ownRedirect" : "enemyRedirect"]
  if (redirect && activeNames(context, other).includes(redirect)) {
    const redirector = setFor(context, other, redirect)
    const powder = (context.field[other === "own" ? "ownRedirectMove" : "enemyRedirectMove"] ?? (redirector.moves.includes("Rage Powder") && !redirector.moves.includes("Follow Me") ? "Rage Powder" : "")) === "Rage Powder"
    if (!powder || !(attacker.hasType("Grass") || attacker.hasAbility("Overcoat") || attacker.hasItem("Safety Goggles"))) return redirect
  }
  if (attacker.hasAbility("Mold Breaker", "Teravolt", "Turboblaze")) return ""
  const type = moveType(setFor(context, side, actor), move, { weather: liveSpeedField(context, side).weather, tera: !!attacker.teraType })
  const ability = type === "Electric" ? "Lightning Rod" : type === "Water" ? "Storm Drain" : ""
  if (!ability) return ""
  return activeNames(context, other).find(name => setFor(context, other, name).ability === ability) ?? ""
}

function expectedConnectedDamage(rolls: number[][], lowHits: number, highHits: number, perHitAccuracy: boolean, accuracy: number, loadedDice: boolean): number {
  return rolls.reduce((total, row, index) => {
    const hit = index + 1
    let chance = 1
    if (lowHits < highHits && perHitAccuracy && !loadedDice) chance = (accuracy / 100) ** index
    else if (hit > lowHits && lowHits === 2 && highHits === 5) chance = [0.65, 0.3, 0.15][hit - 3]
    else if (hit > lowHits && lowHits < highHits) chance = (highHits - hit + 1) / (highHits - lowHits + 1)
    return total + chance * row.reduce((sum, damage) => sum + damage, 0) / row.length
  }, 0)
}

type HitTiming = { targetAlreadyMoved?: boolean; targetDamaged?: boolean; damagedByTarget?: boolean }

export function calculateLiveDamage(context: LiveContext, side: BattleSide, attackerName: string, targetName: string, moveName: string, targetSide = opposite(side), timing?: HitTiming): LiveDamage {
  const attacker = livePokemon(context, side, attackerName)
  const target = livePokemon(context, targetSide, targetName)
  const state = stateFor(context, side, attackerName)
  const data = getMoveData(moveName)!
  const field = fieldFor(context, side, attackerName, targetName, moveName, targetSide)
  const priority = liveMovePriority(attacker, moveName, field)
  const buildMove = (hits?: number) => new Move(moveName, {
    ability: attacker.ability, item: attacker.item, pokemonName: attacker.name, hits, overrides: { priority },
    lastMoveFailed: state.lastMoveFailed, ...timing
  })
  const move = buildMove()
  const row: LiveDamage = {
    side,
    attacker: attackerName,
    target: targetName,
    targetSide,
    move: moveName,
    min: 0,
    max: 0,
    minPercent: 0,
    maxPercent: 0,
    targetHp: target.currentHp(),
    targetMaxHp: target.maxHp(),
    speed: getFinalSpeed(attacker, field, field.attackerSide),
    targetSpeed: getFinalSpeed(target, field, field.defenderSide),
    priority,
    accuracy: liveAccuracy(context, moveName),
    note: ""
  }
  if (state.hp <= 0 || target.currentHp() <= 0) return { ...row, note: "Fainted" }
  if (["slp", "frz"].includes(state.status)) return { ...row, note: "Cannot act without waking or thawing" }
  if (state.lockedMove && state.lockedMove !== moveName) return { ...row, note: "Locked into another move" }
  if (moveName === "Fake Out" && !state.fresh) return { ...row, note: "Fake Out fails after the entry turn" }
  if (side === targetSide && target.hasAbility("Telepathy")) return { ...row, note: "Blocked by Telepathy" }
  if (side !== targetSide && row.priority > 0 && !attacker.hasAbility("Mold Breaker", "Teravolt", "Turboblaze") && activeNames(context, targetSide).some(name => ["Armor Tail", "Queenly Majesty", "Dazzling"].includes(setFor(context, targetSide, name).ability)))
    return { ...row, note: "Blocked by opposing priority protection" }
  if (context.field[targetSide === "own" ? "ownWideGuard" : "enemyWideGuard"] && spreadMove(moveName) && !move.breaksProtect) return { ...row, note: "Blocked by Wide Guard" }
  const redirect = side === targetSide ? "" : liveRedirect(context, side, attackerName, attacker, moveName)
  if (redirect && redirect !== targetName) return { ...row, note: `Redirected to ${redirect}` }
  try {
    let lowHits = move.hits
    let highHits = move.hits
    if (Array.isArray(data.multihit)) {
      const [first, last] = data.multihit
      highHits = last
      lowHits = attacker.hasAbility("Skill Link") ? last : attacker.hasItem("Loaded Dice") ? Math.max(first, last - 1) : first
    } else if (data.multiaccuracy && !attacker.hasAbility("Skill Link")) {
      lowHits = attacker.hasItem("Loaded Dice") ? Math.min(4, highHits) : 1
    }
    const low = calculateDamage(attacker, target, lowHits === move.hits ? move : buildMove(lowHits), field, true)
    const high = highHits === lowHits ? low : calculateDamage(attacker, target, highHits === move.hits ? move : buildMove(highHits), field, true)
    const min = low.range()[0]
    const max = high.range()[1]
    const rolls = extractDamageSubArrays(high.damage)
    const healingBerry = getBerryRecovery(high.attacker, target, high.move, high.field)
    const fullHpProtection = target.currentHp() === target.maxHp() && (target.hasItem("Focus Sash") || high.defender.hasAbility("Sturdy"))
    const survival = max >= row.targetHp && fullHpProtection && rolls.filter(hit => hit.some(value => value > 0)).length === 1
    const lowRolls = extractDamageSubArrays(low.damage)
    const minCanKo = min >= row.targetHp && (!fullHpProtection || lowRolls.filter(hit => hit.some(value => value > 0)).length > 1) && (lowRolls.length === 1 || !healingBerry.recovery)
    // The shared estimator handles healing between hits. Keep Sash/Sturdy's
    // multi-hit KO odds open when an early roll can leave the target at 1 HP.
    const earlySurvival = fullHpProtection && rolls.length > 1 && rolls[0].some(damage => damage >= row.targetHp)
    let koChance: number | undefined
    if (survival || max < row.targetHp) koChance = 0
    else if (minCanKo && !earlySurvival) koChance = 1
    else if (low === high && !earlySurvival) {
      koChance = Math.min(1, computeMultiHitKOChance(rolls, row.targetHp, 0, row.targetMaxHp, healingBerry.recovery, healingBerry.threshold).chance)
    }
    const hitCount = lowHits !== highHits ? `${lowHits}–${highHits} hits` : Math.max(lowHits, rolls.length) > 1 ? `${Math.max(lowHits, rolls.length)} hits` : undefined
    const note =
      max === 0
        ? low.rawDesc.isProtected ? "Blocked by Protect" : low.rawDesc.defenderAbility ? `Blocked by ${low.rawDesc.defenderAbility}` : low.rawDesc.terrain === "Psychic" ? "Blocked by Psychic Terrain" : "No damage under this field state"
        : survival && max >= target.currentHp()
          ? "Full-HP Focus Sash / Sturdy can preserve 1 HP if intact"
          : (koChance ?? 0) >= 1 - 1e-9
            ? "Minimum roll KOs if it connects"
            : max >= target.currentHp()
              ? koChance === undefined ? "KO depends on hits and damage rolls" : `${(koChance * 100).toFixed(1).replace(/\.0$/, "")}% KO if it connects`
              : ""
    const charges = Object.hasOwn(chargeMoves, moveName) && !attacker.hasItem("Power Herb") && (!chargeMoves[moveName] || !field.weather?.includes(chargeMoves[moveName]))
    const condition = conditionalAttacks.has(moveName) ? "Requires a pending opposing attack" : charges ? "Damage on the second turn" : ""
    const expectedDamage = expectedConnectedDamage(rolls, lowHits, highHits, !!data.multiaccuracy, row.accuracy, attacker.hasItem("Loaded Dice"))
    return { ...row, min, max, minPercent: (min / target.maxHp()) * 100, maxPercent: (max / target.maxHp()) * 100, expectedDamage, healingBerry, note: [note, condition].filter(Boolean).join(" · "), survival, hitCount, koChance }
  } catch {
    return { ...row, note: "Calculation unavailable for this combination", error: "Unsupported calculation" }
  }
}

export function liveMoves(context: LiveContext, side: BattleSide, name: string) {
  const set = setFor(context, side, name)
  const moves = set.moves.map(move => ({ name: move, alternative: false }))
  if (side === "enemy" && set.estimated && !set.knownSet?.moves.length) {
    for (const option of (context.usage[name]?.moves ?? []).slice(0, 10)) {
      const move = getMoveData(option.name)
      if (move && option.percent >= 10 && !moves.some(row => row.name === move.name)) moves.push({ name: move.name, alternative: true })
    }
  }
  return moves
}

export function liveDamageMoves(context: LiveContext, side: BattleSide, attacker: string) {
  const other = opposite(side)
  const opponents = activeNames(context, other)
  const allies = activeNames(context, side).filter(name => name !== attacker)
  return liveMoves(context, side, attacker).map(move => {
    const damaging = isDamagingMove(move.name)
    const hits = damaging ? opponents.map(target => calculateLiveDamage(context, side, attacker, target, move.name)) : []
    const allyHits = damaging && getMoveData(move.name)?.target === "allAdjacent"
      ? allies.map(target => calculateLiveDamage(context, side, attacker, target, move.name, side)) : []
    return { ...move, damaging, spread: spreadMove(move.name), hits, allyHits }
  })
}

function damageRows(context: LiveContext, side: BattleSide): LiveDamage[] {
  return activeNames(context, side).flatMap(attacker => liveDamageMoves(context, side, attacker).flatMap(move => [...move.hits, ...move.allyHits]))
}
const protectMoves = new Set(["Protect", "Detect", "Spiky Shield", "Burning Bulwark", "King's Shield", "Baneful Bunker", "Silk Trap", "Obstruct"])
const sleepMoves = new Set(["Spore", "Sleep Powder", "Hypnosis", "Lovely Kiss", "Sing", "Grass Whistle"])
const conditionalAttacks = new Set(["Sucker Punch", "Thunderclap"])
const speedDropAttacks = new Set(["Icy Wind", "Electroweb", "Bulldoze", "Rock Tomb", "Low Sweep", "Mud Shot", "Glaciate", "Drum Beating"])
const chargeMoves: Record<string, string> = { "Solar Beam": "Sun", "Solar Blade": "Sun", "Electro Shot": "Rain", "Meteor Beam": "", "Sky Attack": "", "Skull Bash": "", "Phantom Force": "", "Shadow Force": "", Fly: "", Dig: "", Dive: "", Bounce: "" }
export const weatherSetters: Partial<Record<string, Weather>> = { Drought: "Sun", Drizzle: "Rain", "Sand Stream": "Sand", "Snow Warning": "Snow", "Orichalcum Pulse": "Sun", "Desolate Land": "Harsh Sunshine", "Primordial Sea": "Heavy Rain", "Delta Stream": "Strong Winds" }
export const terrainSetters: Partial<Record<string, Terrain>> = { "Grassy Surge": "Grassy", "Misty Surge": "Misty", "Psychic Surge": "Psychic", "Electric Surge": "Electric", "Hadron Engine": "Electric" }
const setupMoves: Record<string, Partial<StatsTable>> = {
  "Swords Dance": { atk: 2 }, "Nasty Plot": { spa: 2 }, "Calm Mind": { spa: 1, spd: 1 }, "Bulk Up": { atk: 1, def: 1 },
  "Dragon Dance": { atk: 1, spe: 1 }, "Quiver Dance": { spa: 1, spd: 1, spe: 1 }, "Iron Defense": { def: 2 }
}
const directHealing = new Set(["Recover", "Slack Off", "Roost", "Soft-Boiled", "Milk Drink", "Heal Order", "Synthesis", "Morning Sun", "Moonlight", "Shore Up"])

type TurnChoice = LiveAction & { side: BattleSide }
type ActionPlan = LiveAdvice["plans"][number]
const mean = (row: LiveDamage) => row.expectedDamage ?? (row.min + row.max) / 2
const formatHit = (row: LiveDamage) => `${row.minPercent.toFixed(1)}–${row.maxPercent.toFixed(1)}%`
const hitChance = (row: LiveDamage) => row.accuracy / 100
const damageValue = (row: LiveDamage) => {
  const ko = row.koChance ?? (row.max >= row.targetHp ? 0.35 : 0)
  return (75 * Math.min(row.targetHp, mean(row)) / row.targetMaxHp + 45 * ko) * hitChance(row)
}

const cannotMove = (state: CombatState) => ["slp", "frz"].includes(state.status)
const isDamagingMove = (name: string) => {
  const data = getMoveData(name)
  return !!data && (data.category !== "Status" || name === "Nature Power" || name === "Pain Split")
}
const getEffectiveSpeed = (context: LiveContext, side: BattleSide, name: string): number => {
  const field = liveSpeedField(context, side)
  return getFinalSpeed(livePokemon(context, side, name), field, field.attackerSide)
}
const stateKey = (side: BattleSide) => side === "own" ? "ownState" : "enemyState"
function updateState(context: LiveContext, side: BattleSide, name: string, patch: Partial<CombatState>): LiveContext {
  const key = stateKey(side)
  return { ...context, [key]: { ...context[key], [name]: { ...stateFor(context, side, name), ...patch } } }
}

function switchIn(context: LiveContext, side: BattleSide, actor: string, target: string): LiveContext {
  const layout = context[side]
  const active = layout.active.map(name => name === actor ? target : name) as BattleLayout["active"]
  const bench = layout.bench.map(name => name === target ? actor : name)
  const outgoing = livePokemon(context, side, actor)
  const healed = outgoing.hasAbility("Regenerator") ? Math.min(outgoing.maxHp(), outgoing.currentHp() + Math.floor(outgoing.maxHp() / 3)) : outgoing.currentHp()
  let next = updateState({ ...context, [side]: { ...layout, active, bench } }, side, actor, {
    boosts: {}, protected: false, lockedMove: "", abilityActive: false, helpingHand: false, fireBoost: false, lastMoveFailed: false,
    hp: healed * 100 / outgoing.maxHp(), exactHp: healed,
    status: outgoing.hasAbility("Natural Cure") ? "" : outgoing.status
  })
  next = updateState(next, side, target, { boosts: {}, protected: false, lockedMove: "", fresh: true, abilityActive: false, helpingHand: false, lastMoveFailed: false })
  const entrant = setFor(next, side, target)
  const weather = weatherSetters[entrant.ability]
  const terrain = terrainSetters[entrant.ability]
  if (weather || terrain) next = { ...next, field: { ...next.field, weather: weather ?? next.field.weather, terrain: terrain ?? next.field.terrain } }
  if (entrant.ability === "Intimidate") {
    const source = livePokemon(next, side, target)
    source.abilityOn = true
    const other = opposite(side)
    for (const name of activeNames(next, other)) {
      const foe = livePokemon(next, other, name)
      checkIntimidate(source, foe)
      next = updateState(next, other, name, { boosts: foe.boosts })
    }
  }
  return next
}

function healingFraction(context: LiveContext, side: BattleSide, move: string): number {
  const weather = liveSpeedField(context, side).weather
  if (["Synthesis", "Morning Sun", "Moonlight"].includes(move)) return weather?.includes("Sun") ? 2 / 3 : weather ? 1 / 4 : 1 / 2
  if (move === "Shore Up" && weather === "Sand") return 2 / 3
  return 1 / 2
}

function canSwitch(context: LiveContext, side: BattleSide, actor: string): boolean {
  const pokemon = livePokemon(context, side, actor)
  if (pokemon.hasType("Ghost") || pokemon.hasItem("Shed Shell")) return true
  if (stateFor(context, side, actor).trapped) return false
  const field = liveSpeedField(context, side)
  return !activeNames(context, opposite(side)).some(name => {
    const ability = setFor(context, opposite(side), name).ability
    return (ability === "Shadow Tag" && !pokemon.hasAbility("Shadow Tag")) || (ability === "Arena Trap" && isGrounded(pokemon, field)) || (ability === "Magnet Pull" && pokemon.hasType("Steel"))
  })
}

function statusBlocked(context: LiveContext, side: BattleSide, actor: string, target: string, move: string): boolean {
  const other = opposite(side)
  const user = livePokemon(context, side, actor)
  const foe = livePokemon(context, other, target)
  const field = liveSpeedField(context, side)
  const grounded = isGrounded(foe, field)
  const redirect = liveRedirect(context, side, actor, user, move)
  if (stateFor(context, other, target).protected || foe.hasAbility("Good as Gold", "Magic Bounce") || (redirect && redirect !== target)) return true
  if (liveMovePriority(user, move, field) > 0) {
    if ((user.hasAbility("Prankster") && foe.hasType("Dark")) || (grounded && field.terrain === "Psychic")) return true
    if (!user.hasAbility("Mold Breaker", "Teravolt", "Turboblaze") && activeNames(context, other).some(name => ["Armor Tail", "Queenly Majesty", "Dazzling"].includes(setFor(context, other, name).ability))) return true
  }
  if (move === "Taunt") return foe.hasAbility("Oblivious", "Aroma Veil") || foe.hasItem("Mental Herb") || activeNames(context, other).some(name => setFor(context, other, name).ability === "Aroma Veil")
  if (!sleepMoves.has(move)) return false
  return !!foe.status || foe.hasAbility("Insomnia", "Vital Spirit", "Sweet Veil", "Purifying Salt", "Comatose") ||
    activeNames(context, other).some(name => setFor(context, other, name).ability === "Sweet Veil") ||
    (foe.hasAbility("Leaf Guard") && !!field.weather?.includes("Sun")) || (grounded && ["Electric", "Misty"].includes(field.terrain ?? "")) ||
    (["Spore", "Sleep Powder"].includes(move) && (foe.hasType("Grass") || foe.hasAbility("Overcoat") || foe.hasItem("Safety Goggles")))
}

function order(context: LiveContext, a: TurnChoice, b: TurnChoice): number {
  if (a.kind === "switch" || b.kind === "switch") {
    return Number(b.kind === "switch") - Number(a.kind === "switch") || getEffectiveSpeed(context, b.side, b.actor) - getEffectiveSpeed(context, a.side, a.actor)
  }
  const left = livePokemon(context, a.side, a.actor)
  const right = livePokemon(context, b.side, b.actor)
  const leftField = liveSpeedField(context, a.side)
  const rightField = liveSpeedField(context, b.side)
  const goesLast = (pokemon: Pokemon) => pokemon.hasAbility("Stall") || pokemon.hasItem("Lagging Tail", "Full Incense")
  const speedDifference = getFinalSpeed(left, leftField, leftField.attackerSide) - getFinalSpeed(right, rightField, rightField.attackerSide)
  return liveMovePriority(right, b.label, rightField) - liveMovePriority(left, a.label, leftField) || Number(goesLast(left)) - Number(goesLast(right)) || (context.field.room ? speedDifference : -speedDifference)
}

function speedEdge(context: LiveContext, side: BattleSide): number {
  const speeds = (s: BattleSide) => activeNames(context, s).map(name => getEffectiveSpeed(context, s, name))
  const their = speeds(opposite(side))
  return speeds(side).reduce((sum, speed) => sum + their.filter(other => context.field.room ? speed < other : speed > other).length, 0)
}

function speedControl(context: LiveContext, side: BattleSide, move: string): LiveContext {
  const field = move === "Trick Room"
    ? { ...context.field, room: !context.field.room }
    : { ...context.field, [side === "own" ? "ownTailwind" : "enemyTailwind"]: true }
  return { ...context, field }
}

function isPivot(move: string): boolean {
  return ["U-turn", "Volt Switch", "Flip Turn", "Parting Shot", "Chilly Reception"].includes(move)
}
function choiceReason(row: LiveDamage): string {
  return `${row.attacker} ${row.move} → ${row.target} (${formatHit(row)})`
}

function choicesFor(context: LiveContext, side: BattleSide, actor: string, rows: LiveDamage[], incoming: LiveDamage[]): TurnChoice[] {
  const other = opposite(side)
  const foes = activeNames(context, other)
  const state = stateFor(context, side, actor)
  const pokemon = livePokemon(context, side, actor)
  const field = liveSpeedField(context, side)
  const threats = incoming.filter(row => row.target === actor && row.targetSide === side && row.max > 0).sort((a, b) => damageValue(b) - damageValue(a))
  const topThreats = threats.filter((row, index) => threats.findIndex(hit => row.attacker === hit.attacker) === index)
  const danger = topThreats.reduce((sum, row) => sum + damageValue(row), 0)
  const ownRows = rows.filter(row => row.attacker === actor)
  const bench = context[side].bench.filter(name => stateFor(context, side, name).hp > 0)
  const choices: TurnChoice[] = []
  const add = (kind: TurnChoice["kind"], label: string, target: string, score: number, reason: string, damage?: LiveDamage, pivotTo?: string) =>
    choices.push({ side, actor, kind, label, target, score, reason, damage, pivotTo })
  const switchOptions = bench.map(target => {
    const switched = switchIn(context, side, actor, target)
    const replies = topThreats.map(hit => calculateLiveDamage(switched, other, hit.attacker, target, hit.move))
    const exposure = foes.reduce((sum, name) => sum + Math.max(0, ...liveMoves(switched, other, name)
      .filter(move => isDamagingMove(move.name))
      .map(move => damageValue(calculateLiveDamage(switched, other, name, target, move.name)))), 0)
    return { target, pressure: replies.reduce((sum, hit) => sum + damageValue(hit), 0), exposure, reason: replies.map(choiceReason).join(", ") }
  }).sort((a, b) => a.pressure + a.exposure * 0.25 - b.pressure - b.exposure * 0.25)
  const legalSwitch = canSwitch(context, side, actor)
  for (const { target, pressure, exposure, reason } of switchOptions) {
    if (legalSwitch && topThreats.length && foes.every(name => liveMoves(context, other, name).length) && (danger - pressure >= 10 || topThreats.some(row => row.max >= row.targetHp) && pressure < danger))
      add("switch", `Switch to ${target}`, target, (danger - pressure) * 0.8 - Math.max(0, exposure - danger) * 0.25, `Covers ${topThreats.map(choiceReason).join(", ")}. On the switch: ${reason}.`)
  }
  if (cannotMove(state)) return choices

  const seen = new Set<string>()
  for (const row of ownRows) {
    if (row.targetSide !== other || row.max === 0) continue
    const spread = spreadMove(row.move)
    if (spread && seen.has(row.move)) continue
    seen.add(row.move)
    const hits = spread ? ownRows.filter(hit => hit.move === row.move) : [row]
    let score = hits.reduce((sum, hit) => sum + damageValue(hit) * (hit.targetSide === side ? -1.2 : 1), 0)
    if (conditionalAttacks.has(row.move)) score *= 0.65
    if (row.move === "Fake Out") {
      const target = livePokemon(context, other, row.target)
      if (!target.hasAbility("Inner Focus", "Shield Dust") && !target.hasItem("Covert Cloak")) score += 18
    }
    if (speedDropAttacks.has(row.move) && !context.field.room) score += 12
    if (topThreats.some(hit => hit.min >= hit.targetHp && order(context, { actor: hit.attacker, side: other, label: hit.move, kind: "attack" } as TurnChoice, { actor, side, label: row.move, kind: "attack" } as TurnChoice) < 0)) score *= 0.7
    const reason = hits.map(hit => `${hit.target}${hit.targetSide === side ? " (ally)" : ""} ${formatHit(hit)}${hit.note ? ` (${hit.note})` : ""}`).join(", ")
    const destination = isPivot(row.move) ? switchOptions[0]?.target : undefined
    add("attack", row.move, spread ? "Adjacent targets" : row.target, score + (destination ? 5 : 0), reason + (destination ? `. Pivot into ${destination} if the move lands.` : "."), row, destination)
  }

  const ally = activeNames(context, side).find(name => name !== actor)
  for (const { name: move } of liveMoves(context, side, actor)) {
    if (state.lockedMove && state.lockedMove !== move) continue
    if (protectMoves.has(move) && !state.protected) {
      const protectedContext = updateState(context, side, actor, { protected: true })
      const blocked = topThreats.filter(hit => calculateLiveDamage(protectedContext, other, hit.attacker, actor, hit.move).max < hit.max)
      const allyHit = rows.filter(hit => hit.target === actor && hit.targetSide === side && hit.max > 0)
        .sort((a, b) => damageValue(b) - damageValue(a))
        .find(hit => calculateLiveDamage(protectedContext, side, hit.attacker, actor, hit.move, side).max < hit.max)
      if (blocked.length || allyHit) {
        const reason = [
          blocked.length ? `Covers ${blocked.map(choiceReason).join(", ")} if they target ${actor}.` : "",
          allyHit ? `Blocks friendly fire from ${choiceReason(allyHit)}.` : ""
        ].filter(Boolean).join(" ")
        const value = blocked.reduce((sum, hit) => sum + damageValue(hit) * 0.64, 0) + (allyHit ? damageValue(allyHit) * 0.45 : 0)
        add("support", move, "Self", Math.min(70, value), reason)
      }
    }
    if (move === "Wide Guard" && incoming.some(hit => hit.targetSide === side && hit.max > 0 && spreadMove(hit.move))) {
      const spreads = [...new Set(incoming.filter(hit => hit.targetSide === side && hit.max > 0 && spreadMove(hit.move)).map(hit => `${hit.attacker}’s ${hit.move}`))]
      add("support", move, "Your side", 37, `Blocks ${spreads.join(", ")} for both slots.`)
    }
    if (move === "Trick Room" || move === "Tailwind" && !field.attackerSide.isTailwind) {
      const gain = speedEdge(speedControl(context, side, move), side) - speedEdge(context, side)
      if (gain > 0) add("support", move, "Field", 25 + gain * 10, `Flips ${gain} active Speed matchup${gain === 1 ? "" : "s"} at equal priority.`)
    }
    if (ally && ["Follow Me", "Rage Powder"].includes(move)) {
      const redirected = { ...context, field: { ...context.field, [side === "own" ? "ownRedirect" : "enemyRedirect"]: actor, [side === "own" ? "ownRedirectMove" : "enemyRedirectMove"]: move } }
      const draws = incoming.filter(hit => hit.targetSide === side && hit.target === ally && hit.max > 0 &&
        liveRedirect(redirected, other, hit.attacker, livePokemon(context, other, hit.attacker), hit.move) === actor)
      if (draws.length) {
        const threat = draws.sort((a, b) => damageValue(b) - damageValue(a))[0]
        const taken = calculateLiveDamage(redirected, other, threat.attacker, actor, threat.move)
        add("support", move, "Self", Math.max(15, damageValue(threat) * 0.65 - damageValue(taken) * 0.28), `Draws ${choiceReason(threat)} toward ${actor} (${formatHit(taken)} to ${actor}).`)
      }
    }
    if (ally && move === "Helping Hand" && rows.some(hit => hit.attacker === ally && hit.targetSide === other && hit.max > 0))
      add("support", move, ally, 26, `Boosts ${ally}’s next attack by 50%.`)
    if (move === "Haze") {
      const foeBoosts = foes.reduce((sum, name) => sum + Object.values(stateFor(context, other, name).boosts).reduce((a, b) => a + b, 0), 0)
      const ownBoosts = activeNames(context, side).reduce((sum, name) => sum + Object.values(stateFor(context, side, name).boosts).reduce((a, b) => a + b, 0), 0)
      if (foeBoosts > ownBoosts) add("support", move, "Field", 30 + 7 * (foeBoosts - ownBoosts), "Clears the opposing stat advantage, including boosts on both sides.")
    }
    if (directHealing.has(move) && state.hp <= 70 && danger < 85) {
      const recovery = Math.min(100 - state.hp, healingFraction(context, side, move) * 100)
      add("support", move, "Self", recovery * 0.7, `Can recover up to ${recovery.toFixed(0)}% of ${actor}’s maximum HP.`)
    }
    if (setupMoves[move] && danger < 65 && Object.keys(setupMoves[move]).some(stat => (state.boosts[stat as keyof StatsTable] ?? 0) < 6))
      add("support", move, "Self", 25, `Builds pressure while ${actor} can take the listed hits.`)
    if (sleepMoves.has(move) || move === "Taunt" || move === "Parting Shot") {
      for (const target of foes) {
        if (statusBlocked(context, side, actor, target, move)) continue
        const tools = liveMoves(context, other, target).map(row => row.name).filter(name => sleepMoves.has(name) || setupMoves[name] || ["Trick Room", "Tailwind", "Follow Me", "Rage Powder", "Wide Guard"].includes(name))
        if (move === "Taunt" && tools.length) add("support", move, target, 42, `Can stop ${target} from using ${tools.join(", ")} if Taunt goes first.`)
        if (move === "Parting Shot" && switchOptions.length)
          add("support", move, target, 29, `Lowers ${target}’s Attack and Sp. Atk, then brings in ${switchOptions[0].target}.`, undefined, switchOptions[0].target)
        if (sleepMoves.has(move)) add("support", move, target, (38 + Math.min(22, danger / 4)) * liveAccuracy(context, move) / 100, `Can put ${target} to sleep and deny its action if it lands in time.`)
      }
    }
  }
  // Keep the best attacks and meaningful non-attacks in the search even when one KO dominates the initial estimate.
  const sorted = choices.sort((a, b) => b.score - a.score)
  const best = [...sorted.filter(c => c.kind === "attack").slice(0, 4), ...sorted.filter(c => c.kind !== "attack").slice(0, 4)]
  const priorityDisruption = sorted.find(c => c.label === "Fake Out")
  const defensiveSwitch = sorted.find(c => c.kind === "switch")
  return [...new Set([...best, ...[priorityDisruption, defensiveSwitch].filter((choice): choice is TurnChoice => !!choice)])]
}

function pairChoices(choices: TurnChoice[][]): TurnChoice[][] {
  const active = choices.filter(list => list.length)
  if (active.length < 2) return (active[0] ?? []).map(choice => [choice])
  return active[0].flatMap(first => active[1].flatMap(second => {
    const destination = (a: TurnChoice) => a.kind === "switch" ? a.target : a.pivotTo
    return destination(first) && destination(first) === destination(second) ? [] : [[first, second]]
  }))
}

interface TurnOutcome {
  score: number
  events: string[]
}

function simulateTurn(initial: LiveContext, own: TurnChoice[], reply: TurnChoice[], reverseTies = false): TurnOutcome {
  let context = initial
  let score = 0
  const events: string[] = []
  const pending = [...own, ...reply]
  const inputOrder = new Map(pending.map((action, index) => [action, index]))
  const acted = new Set<TurnChoice>()
  const flinched = new Set<string>()
  const taunted = new Set<string>()
  const attackedBy = new Map<string, Set<string>>()
  const guarded = new Map<string, string>()
  const weather = (side: BattleSide) => liveSpeedField(context, side).weather ?? ""
  const key = (side: BattleSide, name: string) => `${side}:${name}`
  const initialEdge = speedEdge(context, "own") - speedEdge(context, "enemy")
  const benefit = (side: BattleSide, value: number) => score += side === "own" ? value : -value
  const currentTarget = (side: BattleSide, original: string) => context[side].active[initial[side].active.indexOf(original)]
  const lowerHp = (row: LiveDamage, damage: number) => {
    const target = livePokemon(context, row.targetSide, row.target)
    const current = target.currentHp()
    const afterDamage = Math.max(row.survival ? 1 : 0, current - damage)
    const berry = row.healingBerry && consumeBerryIfTriggered(afterDamage, target.maxHp(), row.healingBerry.recovery, row.healingBerry.threshold)
    const remaining = berry ? berry.hp : afterDamage
    const sign = row.targetSide === "enemy" ? 1 : -1
    score += sign * (70 * (current - remaining) / target.maxHp() + (remaining === 0 ? 45 : 0))
    context = updateState(context, row.targetSide, row.target, { hp: 100 * remaining / target.maxHp(), exactHp: remaining, ...(berry && berry.consumed ? { itemGone: true } : {}) })
  }
  while (pending.length) {
    // Tailwind can change the order of later actions in the same turn.
    const sequence = context
    pending.sort((a, b) => {
      const difference = order(a.kind === "switch" && b.kind === "switch" ? initial : sequence, a, b)
      return difference || (inputOrder.get(a)! - inputOrder.get(b)!) * (reverseTies ? -1 : 1)
    })
    const action = pending.shift()!
    const { side, actor, label } = action
    const other = opposite(side)
    if (!activeNames(context, side).includes(actor)) continue
    const actorKey = key(side, actor)
    const state = stateFor(context, side, actor)
    if (action.kind === "switch") {
      if (!activeNames(context, side).includes(action.target)) {
        const before = livePokemon(context, side, actor)
        context = switchIn(context, side, actor, action.target)
        const after = livePokemon(context, side, actor)
        benefit(side, 70 * (after.currentHp() - before.currentHp()) / before.maxHp())
      }
      continue
    }
    if (flinched.has(actorKey) || cannotMove(state) || (action.kind === "support" && taunted.has(actorKey))) continue
    acted.add(action)
    const user = livePokemon(context, side, actor)
    let target = currentTarget(other, action.target)
    const redirect = liveRedirect(context, side, actor, user, label)
    if (redirect) target = redirect
    if (action.kind === "attack") {
      const foes = activeNames(context, other)
      if (!target || !foes.includes(target)) target = foes[0]
      const victimAction = pending.find(move => move.side === other && move.actor === target)
      if (conditionalAttacks.has(label) && (!victimAction || victimAction.kind !== "attack")) continue
      if (label === "Focus Punch" && attackedBy.has(actorKey)) continue
      if (label === "Upper Hand" && (!victimAction || victimAction.kind !== "attack" || liveMovePriority(livePokemon(context, other, victimAction.actor), victimAction.label, liveSpeedField(context, other)) <= 0)) continue
      if (Object.hasOwn(chargeMoves, label) && !user.hasItem("Power Herb") &&
        (!chargeMoves[label] || !weather(side).includes(chargeMoves[label]))) {
        benefit(side, label === "Meteor Beam" || label === "Electro Shot" ? 12 : 4)
        continue
      }
      const victims = spreadMove(label) ? foes : target ? [target] : []
      const hits = victims.map(name => calculateLiveDamage(context, side, actor, name, label, other, {
        targetAlreadyMoved: [...acted].some(move => move.side === other && move.actor === name),
        targetDamaged: attackedBy.has(key(other, name)),
        damagedByTarget: attackedBy.get(actorKey)?.has(key(other, name))
      }))
      if (getMoveData(label)?.target === "allAdjacent") {
        const ally = activeNames(context, side).find(name => name !== actor)
        if (ally) hits.push(calculateLiveDamage(context, side, actor, ally, label, side))
      }
      for (const hit of hits) {
        if (!hit.max) {
          const guard = guarded.get(key(hit.targetSide, hit.target))
          if (guard && hit.note === "Blocked by Protect") events.push(`${hit.target}’s ${guard} blocks ${actor}’s ${label}`)
          if (hit.note === "Blocked by Wide Guard") events.push(`Wide Guard blocks ${actor}’s ${label} into ${hit.target}`)
          if (hit.note === "Blocked by Flash Fire") context = updateState(context, hit.targetSide, hit.target, context.champions ? { fireBoost: true } : { abilityActive: true })
          continue
        }
        const victim = livePokemon(context, hit.targetSide, hit.target)
        // Only remove a combatant from the model on a minimum-roll KO with full accuracy.
        // Credit favorable rolls without assuming their target misses its action.
        const chance = hitChance(hit) * (state.status === "par" ? 0.75 : 1)
        const typicalDamage = Math.round(mean(hit) * chance)
        const certainKo = (hit.koChance ?? 0) >= 1 - 1e-9 && chance === 1
        lowerHp(hit, certainKo ? hit.targetHp : Math.min(typicalDamage, Math.max(0, hit.targetHp - 1)))
        const targetKey = key(hit.targetSide, hit.target)
        const sources = attackedBy.get(targetKey) ?? new Set<string>()
        sources.add(actorKey)
        attackedBy.set(targetKey, sources)
        if (!certainKo && !hit.survival && hit.max >= hit.targetHp) benefit(side, (hit.targetSide === side ? -1 : 1) * 22 * (hit.koChance ?? 0.35) * chance)
        if (certainKo) events.push(`${actor}’s ${label} KOs ${hit.target}`)
        if (chance === 1 && ["Fake Out", "Upper Hand"].includes(label) && !victim.hasAbility("Inner Focus", "Shield Dust") && !victim.hasItem("Covert Cloak") &&
          pending.some(move => move.side === hit.targetSide && move.actor === hit.target)) {
          flinched.add(key(hit.targetSide, hit.target))
          events.push(`${actor}’s ${label} stops ${hit.target} from acting`)
        }
        if (label === "Rock Slide" && !victim.hasAbility("Inner Focus", "Shield Dust") && !victim.hasItem("Covert Cloak") &&
          pending.some(move => move.side === hit.targetSide && move.actor === hit.target) && !certainKo) {
          benefit(side, (hit.targetSide === side ? -1 : 1) * 20 * chance * (context.champions ? 0.2 : 0.3))
        }
        if (speedDropAttacks.has(label) && chance >= 0.9 && !certainKo && !victim.hasAbility("Clear Body", "Full Metal Body", "White Smoke", "Mirror Armor", "Shield Dust") && !victim.hasItem("Clear Amulet", "Covert Cloak")) {
          const drop = victim.hasAbility("Contrary") ? 1 : victim.hasAbility("Simple") ? -2 : -1
          const targetState = stateFor(context, hit.targetSide, hit.target)
          context = updateState(context, hit.targetSide, hit.target, { boosts: { ...targetState.boosts, spe: Math.max(-6, Math.min(6, (targetState.boosts.spe ?? 0) + drop)) } })
        }
      }
      if (label === "Feint" && target && activeNames(context, other).includes(target) && hits.some(hit => hit.max > 0)) {
        context = updateState(context, other, target, { protected: false })
        context = { ...context, field: { ...context.field, [other === "own" ? "ownWideGuard" : "enemyWideGuard"]: false } }
      }
      if (action.pivotTo && hits.some(hit => hit.targetSide === other && hit.max > 0)) context = switchIn(context, side, actor, action.pivotTo)
      continue
    }
    if (protectMoves.has(label)) {
      context = updateState(context, side, actor, { protected: true })
      guarded.set(actorKey, label)
    } else if (label === "Wide Guard") {
      context = { ...context, field: { ...context.field, [side === "own" ? "ownWideGuard" : "enemyWideGuard"]: true } }
    } else if (label === "Follow Me" || label === "Rage Powder") {
      context = { ...context, field: { ...context.field, [side === "own" ? "ownRedirect" : "enemyRedirect"]: actor, [side === "own" ? "ownRedirectMove" : "enemyRedirectMove"]: label } }
    } else if (label === "Tailwind" || label === "Trick Room") {
      context = speedControl(context, side, label)
    } else if (label === "Helping Hand" && activeNames(context, side).includes(action.target)) {
      context = updateState(context, side, action.target, { helpingHand: true })
    } else if (label === "Haze") {
      for (const team of ["own", "enemy"] as const) for (const name of activeNames(context, team)) context = updateState(context, team, name, { boosts: {} })
      benefit(side, 22)
    } else if (directHealing.has(label)) {
      const healed = Math.min(user.maxHp() - user.currentHp(), Math.floor(user.maxHp() * healingFraction(context, side, label)))
      const hp = user.currentHp() + healed
      context = updateState(context, side, actor, { hp: hp * 100 / user.maxHp(), exactHp: hp })
      benefit(side, 70 * healed / user.maxHp())
    } else if (setupMoves[label]) {
      const boosts = { ...state.boosts }
      for (const [stat, delta] of Object.entries(setupMoves[label])) {
        const name = stat as keyof StatsTable
        boosts[name] = Math.min(6, (boosts[name] ?? 0) + delta)
      }
      context = updateState(context, side, actor, { boosts })
      benefit(side, action.score)
    } else if ((sleepMoves.has(label) || label === "Taunt" || label === "Parting Shot") && target && activeNames(context, other).includes(target) && !statusBlocked(context, side, actor, target, label)) {
      if (sleepMoves.has(label)) {
        benefit(side, 28 * liveAccuracy(context, label) / 100)
        if (liveAccuracy(context, label) === 100 && state.status !== "par") {
          context = updateState(context, other, target, { status: "slp" })
          if (pending.some(move => move.side === other && move.actor === target)) events.push(`${actor} puts ${target} to sleep before it moves`)
        }
      } else if (label === "Taunt") {
        taunted.add(key(other, target))
        benefit(side, pending.some(move => move.side === other && move.actor === target && move.kind === "support") ? 24 : 10)
      } else if (action.pivotTo) {
        const targetSet = livePokemon(context, other, target)
        if (!targetSet.hasAbility("Magic Bounce", "Soundproof", "Mirror Armor")) {
          const boosts = { ...stateFor(context, other, target).boosts }
          if (!targetSet.hasAbility("Clear Body", "White Smoke", "Full Metal Body", "Contrary") && !targetSet.hasItem("Clear Amulet")) {
            for (const stat of ["atk", "spa"] as const) boosts[stat] = Math.max(-6, (boosts[stat] ?? 0) - 1)
            context = updateState(context, other, target, { boosts })
            benefit(side, 12)
          }
          context = switchIn(context, side, actor, action.pivotTo)
        }
      }
    }
  }
  if ([...acted].some(action => action.label === "Tailwind" || action.label === "Trick Room" || setupMoves[action.label])) {
    score += (speedEdge(context, "own") - speedEdge(context, "enemy") - initialEdge) * 5
  }
  return { score, events }
}

function replyCandidates(context: LiveContext, choices: TurnChoice[][]): TurnChoice[][] {
  const replyScore = (pair: TurnChoice[]) => pair.reduce((score, action) => {
    const carried = context.usage[action.actor]?.moves.find(move => move.name === action.label)?.percent
    const estimate = setFor(context, "enemy", action.actor)
    const alternative = estimate.estimated && !estimate.knownSet?.moves.length && !estimate.moves.includes(action.label) && carried !== undefined
    return score + action.score * (alternative ? 0.7 + 0.3 * carried / 100 : 1)
  }, 0)
  const pairs = pairChoices(choices).sort((a, b) => replyScore(b) - replyScore(a))
  // Include credible offense, protection/switching, and speed/disruption even when the damage option scores highest.
  const defensive = (action: TurnChoice) => action.kind === "switch" || protectMoves.has(action.label) || action.label === "Wide Guard"
  const control = (action: TurnChoice) => (action.kind === "support" && !defensive(action)) || action.label === "Fake Out"
  const foeSlots = activeNames(context, "own")
  const selected = [
    ...pairs.slice(0, 2),
    pairs.find(pair => pair.some(control)),
    pairs.find(pair => pair.some(defensive)),
    ...foeSlots.map(name => pairs.find(pair => pair.every(action => action.kind === "attack" && (action.target === name || spreadMove(action.label)))))
  ].filter((pair): pair is TurnChoice[] => !!pair)
  return [...new Set(selected)].slice(0, 6)
}

function summarize(actions: TurnChoice[]): string {
  return actions.map(action => `${action.actor}: ${action.label}${action.kind === "attack" && !spreadMove(action.label) ? ` into ${action.target}` : ""}`).join(" + ")
}

export function analyzeLiveBattle(context: LiveContext): LiveAdvice {
  const outgoing = damageRows(context, "own")
  const incoming = damageRows(context, "enemy")
  const warnings: string[] = []
  const own = activeNames(context, "own")
  const enemy = activeNames(context, "enemy")
  for (const side of ["own", "enemy"] as const)
    for (const name of activeNames(context, side)) {
      const set = setFor(context, side, name)
      const original = (side === "own" ? context.team : context.enemies).find(set => set.species === name)!
      const state = stateFor(context, side, name)
      const assumption = megaAssumption(original, state)
      if (assumption) warnings.push(`${name}: ${assumption}`)
      if (currentMegaForm(original, state)) warnings.push(`${name}: using ${set.species} with ${set.ability}.`)
      const stats = resolveLiveStats(set, side === "enemy" ? context.usage[name] : undefined, state.stats, context.champions)
      if (stats.estimated) warnings.push(`${name}: ${stats.label}. Damage and Speed depend on this assumption.`)
      if (!set.moves.length) warnings.push(`${name}: moves unknown. Unseen attacks may change the safest play.`)
      if (!set.ability) warnings.push(`${name}: ability unknown.`)
    }
  if (enemy.some(name => setFor(context, "enemy", name).estimated)) warnings.push("Opponent moves, ability, and item may be independently estimated from usage. Common alternatives can belong to different sets.")
  if ([...outgoing, ...incoming].some(row => row.error)) warnings.push("Some move calculations are unavailable.")
  if (!own.length || !enemy.length) return { plans: [], opponentPlans: [], outgoing, incoming, warnings }

  const replies = replyCandidates(context, enemy.map(actor => choicesFor(context, "enemy", actor, incoming, outgoing)))
  const opponentPlans = replies.slice(0, 4).map(actions => ({
    actions,
    score: actions.reduce((sum, action) => sum + action.score, 0),
    note: summarize(actions)
  }))
  const plans: ActionPlan[] = pairChoices(own.map(actor => choicesFor(context, "own", actor, outgoing, incoming))).map(actions => {
    const outcomes = (replies.length ? replies : [[]]).map(reply => {
      const first = simulateTurn(context, actions, reply)
      const combined = [...actions, ...reply]
      const reverse = combined.some((action, index) => combined.slice(index + 1).some(other => order(context, action, other) === 0))
        ? simulateTurn(context, actions, reply, true) : first
      return { reply, score: (first.score + reverse.score) / 2, events: first.events.filter(event => reverse.events.includes(event)) }
    })
    const worst = outcomes.reduce((a, b) => a.score < b.score ? a : b)
    const best = outcomes.reduce((a, b) => a.score > b.score ? a : b)
    const average = outcomes.reduce((sum, outcome) => sum + outcome.score, 0) / outcomes.length
    const score = average * 0.6 + worst.score * 0.4 + actions.reduce((sum, action) => sum + action.score, 0) * 0.12
    const note = [
      best.events.length ? `${best.events.slice(0, 2).join(". ")} in one of the replies checked.` : "",
      worst.reply.length ? `Toughest reply checked: ${summarize(worst.reply)}.` : "No opposing action could be estimated from the recorded set."
    ].filter(Boolean).join(" ")
    return { actions, score, note }
  })
  plans.sort((a, b) => b.score - a.score)
  const recommended = plans.slice(0, 3)
  const pivot = plans.find(plan => plan.actions.some(action => action.kind === "switch" || action.pivotTo))
  if (pivot && !recommended.includes(pivot) && pivot.score >= (recommended[0]?.score ?? 0) - 35) {
    recommended[Math.min(2, recommended.length)] = pivot
  }
  return { outgoing, incoming, plans: recommended, opponentPlans, warnings }
}
