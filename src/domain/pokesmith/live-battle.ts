import { calculate, Field, Move, Pokemon } from "@calc"
import { getFinalSpeed, getQPBoostedStat, isGrounded } from "@calc/engine/stats"
import { getMoveData } from "@data/move-data"
import { AbilityName, ItemName, NatureName, StatsTable, StatusName, Terrain, TypeName, Weather } from "@data/types"
import { SetStats, TeamSet, UsageSummary } from "./team-analysis"
import { currentMegaForm, megaAssumption, megaCalculationSet, MegaState } from "./mega-evolution"

export type BattleSide = "own" | "enemy"
export type BattleZone = "left" | "right" | "bench" | "reserve"
export interface BattleLayout {
  active: [string | null, string | null]
  bench: string[]
  reserve: string[]
}
export interface CombatState extends MegaState {
  hp: number
  status: StatusName | ""
  boosts: Partial<StatsTable>
  tera: boolean
  teraType?: string
  protected: boolean
  fresh: boolean
  abilityActive: boolean
  lockedMove: string
  trapped?: boolean
  itemGone?: boolean
  stats?: SetStats
}
export interface LiveField {
  weather: Weather | ""
  terrain: Terrain | ""
  room: number
  ownTailwind: number
  enemyTailwind: number
  ownReflect: boolean
  enemyReflect: boolean
  ownScreen: boolean
  enemyScreen: boolean
  ownWideGuard: boolean
  enemyWideGuard: boolean
  ownRedirect: string
  enemyRedirect: string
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
}
export interface LiveDamage {
  side: BattleSide
  attacker: string
  target: string
  move: string
  min: number
  max: number
  minPercent: number
  maxPercent: number
  targetHp: number
  speed: number
  targetSpeed: number
  priority: number
  accuracy: number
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
}
export interface LiveAdvice {
  plans: { actions: LiveAction[]; score: number; note: string }[]
  outgoing: LiveDamage[]
  incoming: LiveDamage[]
  warnings: string[]
}

export const defaultCombatState = (): CombatState => ({ hp: 100, status: "", boosts: {}, tera: false, protected: false, fresh: true, abilityActive: false, lockedMove: "" })
export const defaultLiveField = (): LiveField => ({
  weather: "",
  terrain: "",
  room: 0,
  ownTailwind: 0,
  enemyTailwind: 0,
  ownReflect: false,
  enemyReflect: false,
  ownScreen: false,
  enemyScreen: false,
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

export function resolveLiveStats(set: TeamSet, usage?: UsageSummary, override?: SetStats): { stats: SetStats; label: string; estimated: boolean } {
  const entered = set.stats ?? {}
  const common = usage?.spreads?.[0]
  const stats: SetStats = { level: 50, nature: common?.nature ?? "Serious", ...(common ? (common.system === "sp" ? { sps: common.investment } : { evs: common.investment }) : { evs: {} }) }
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
  const estimated = !(supplied && (override?.nature || entered.nature))
  const label = supplied ? `Entered ${system} spread` : common ? `Common ${system} spread (${common.percent.toFixed(1)}%)` : entered.nature || override?.nature ? "Baseline: zero EVs, entered nature" : "Baseline: zero EVs, neutral nature"
  return { stats, estimated, label: `${label} · Lv ${stats.level} · ${stats.nature} · unspecified IVs 31` }
}

function stateFor(context: LiveContext, side: BattleSide, species: string): CombatState {
  return (side === "own" ? context.ownState : context.enemyState)[species] ?? defaultCombatState()
}
export function effectiveLiveSet(context: LiveContext, side: BattleSide, species: string): TeamSet {
  const set = (side === "own" ? context.team : context.enemies).find(p => p.species === species)!
  return megaCalculationSet(set, stateFor(context, side, species))
}
const setFor = effectiveLiveSet
const opposite = (side: BattleSide): BattleSide => (side === "own" ? "enemy" : "own")
export function activeNames(context: LiveContext, side: BattleSide): string[] {
  const roster = side === "own" ? context.team : context.enemies
  return context[side].active.filter((name): name is string => !!name && roster.some(set => set.species === name) && stateFor(context, side, name).hp > 0)
}
export function livePokemon(context: LiveContext, side: BattleSide, species: string): Pokemon {
  const set = setFor(context, side, species)
  const state = stateFor(context, side, species)
  const { stats } = resolveLiveStats(set, side === "enemy" ? context.usage[species] : undefined, state.stats)
  const pokemon = new Pokemon(set.species, {
    level: stats.level,
    nature: stats.nature as NatureName,
    evs: stats.evs,
    sps: stats.sps,
    ivs: stats.ivs,
    ability: set.ability as AbilityName,
    item: (set.item as ItemName) || undefined,
    boosts: state.boosts,
    status: state.status,
    teraType: state.tera && !set.species.includes("-Mega") && (state.teraType || set.teraType) ? ((state.teraType || set.teraType) as TypeName) : undefined,
    abilityOn: set.ability !== "Intimidate" && state.abilityActive,
    boostedStat: ["Protosynthesis", "Quark Drive"].includes(set.ability) ? "auto" : undefined
  })
  // The calculator normally defaults to a species' first ability. Unknown stays unknown here.
  pokemon.ability = (set.ability as AbilityName) || undefined
  if (["Protosynthesis", "Quark Drive"].includes(set.ability) && state.abilityActive) pokemon.boostedStat = getQPBoostedStat(pokemon) as typeof pokemon.boostedStat
  pokemon.originalCurrentHp = Math.max(0, Math.round((pokemon.maxHp() * state.hp) / 100))
  return pokemon
}

/** The same current weather, terrain and Tailwind used by damage and turn order. */
export function liveSpeedField(context: LiveContext, side: BattleSide): Field {
  const weatherSuppressed = (["own", "enemy"] as const).some(team => activeNames(context, team).some(name => ["Cloud Nine", "Air Lock"].includes(setFor(context, team, name).ability)))
  return new Field({
    gameType: "Doubles",
    weather: weatherSuppressed ? undefined : context.field.weather || undefined,
    terrain: context.field.terrain || undefined,
    attackerSide: { isTailwind: context.field[side === "own" ? "ownTailwind" : "enemyTailwind"] > 0 },
    defenderSide: { isTailwind: context.field[side === "own" ? "enemyTailwind" : "ownTailwind"] > 0 }
  })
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

function fieldFor(context: LiveContext, side: BattleSide, attackerName: string, targetName: string, moveName: string): Field {
  const other = opposite(side)
  const field = context.field
  const ownPartner = activeNames(context, side)
    .filter(name => name !== attackerName)
    .map(name => setFor(context, side, name))
  const targetPartner = activeNames(context, other)
    .filter(name => name !== targetName)
    .map(name => setFor(context, other, name))
  const all = [...activeNames(context, "own").map(name => setFor(context, "own", name)), ...activeNames(context, "enemy").map(name => setFor(context, "enemy", name))]
  const ability = (name: string) => all.some(p => p.ability === name)
  const data = getMoveData(moveName)!
  const targets = activeNames(context, other).length + (data.target === "allAdjacent" ? ownPartner.length : 0)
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
      isTailwind: field[side === "own" ? "ownTailwind" : "enemyTailwind"] > 0,
      isBattery: ownPartner.some(p => p.ability === "Battery"),
      isPowerSpot: ownPartner.some(p => p.ability === "Power Spot"),
      isSteelySpirit: ownPartner.some(p => p.ability === "Steely Spirit"),
      isFlowerGift: ownPartner.some(p => p.ability === "Flower Gift")
    },
    defenderSide: {
      isTailwind: field[other === "own" ? "ownTailwind" : "enemyTailwind"] > 0,
      isReflect: field[other === "own" ? "ownReflect" : "enemyReflect"],
      isLightScreen: field[other === "own" ? "ownScreen" : "enemyScreen"],
      isProtected: stateFor(context, other, targetName).protected,
      isFriendGuard: targetPartner.some(p => p.ability === "Friend Guard"),
      isFlowerGift: targetPartner.some(p => p.ability === "Flower Gift")
    }
  })
}

export function calculateLiveDamage(context: LiveContext, side: BattleSide, attackerName: string, targetName: string, moveName: string): LiveDamage {
  const other = opposite(side)
  const attacker = livePokemon(context, side, attackerName)
  const target = livePokemon(context, other, targetName)
  const state = stateFor(context, side, attackerName)
  const data = getMoveData(moveName)!
  const move = new Move(moveName, { ability: attacker.ability, item: attacker.item, pokemonName: attacker.name })
  const field = fieldFor(context, side, attackerName, targetName, moveName)
  // Grassy Glide's priority is conditional; the engine's move constructor is static.
  if (moveName === "Grassy Glide") move.priority = field.terrain === "Grassy" && isGrounded(attacker, field) ? 1 : 0
  const row: LiveDamage = {
    side,
    attacker: attackerName,
    target: targetName,
    move: moveName,
    min: 0,
    max: 0,
    minPercent: 0,
    maxPercent: 0,
    targetHp: target.currentHp(),
    speed: getFinalSpeed(attacker, field, field.attackerSide),
    targetSpeed: getFinalSpeed(target, field, field.defenderSide),
    priority: liveMovePriority(attacker, moveName, field),
    accuracy: typeof data.accuracy === "number" ? data.accuracy : 100,
    note: ""
  }
  if (state.hp <= 0 || target.currentHp() <= 0) return { ...row, note: "Fainted" }
  if (["slp", "frz"].includes(state.status)) return { ...row, note: "Cannot act without waking or thawing" }
  if (state.lockedMove && state.lockedMove !== moveName) return { ...row, note: "Locked into another move" }
  if (moveName === "Fake Out" && !state.fresh) return { ...row, note: "Fake Out fails after the entry turn" }
  if (row.priority > 0 && !["Mold Breaker", "Teravolt", "Turboblaze"].includes(attacker.ability ?? "") && activeNames(context, other).some(name => ["Armor Tail", "Queenly Majesty", "Dazzling"].includes(setFor(context, other, name).ability)))
    return { ...row, note: "Blocked by opposing priority protection" }
  if (context.field[other === "own" ? "ownWideGuard" : "enemyWideGuard"] && ["allAdjacent", "allAdjacentFoes"].includes(move.target)) return { ...row, note: "Blocked by Wide Guard" }
  const redirect = context.field[other === "own" ? "ownRedirect" : "enemyRedirect"]
  if (
    redirect &&
    redirect !== targetName &&
    activeNames(context, other).includes(redirect) &&
    !["allAdjacent", "allAdjacentFoes"].includes(move.target) &&
    !["Stalwart", "Propeller Tail"].includes(attacker.ability ?? "") &&
    moveName !== "Snipe Shot"
  ) {
    const redirector = setFor(context, other, redirect)
    const powder = redirector.moves.includes("Rage Powder") && !redirector.moves.includes("Follow Me")
    if (!powder || (!attacker.hasType("Grass") && !attacker.hasAbility("Overcoat") && !attacker.hasItem("Safety Goggles"))) return { ...row, note: `Redirected to ${redirect}` }
  }
  try {
    const result = calculate(attacker, target, move, field)
    const [min, max] = result.range()
    const survival = target.currentHp() === target.maxHp() && move.hits === 1 && (target.hasItem("Focus Sash") || (target.hasAbility("Sturdy") && !["Mold Breaker", "Teravolt", "Turboblaze"].includes(attacker.ability ?? "")))
    const note =
      max === 0
        ? "Blocked / immune under this field state"
        : survival && max >= target.currentHp()
          ? "Full-HP Focus Sash / Sturdy can preserve 1 HP if intact"
          : min >= target.currentHp()
            ? "Min roll reaches current HP if it connects"
            : max >= target.currentHp()
              ? "Some damage rolls reach current HP"
              : ""
    return { ...row, min, max, minPercent: (min / target.maxHp()) * 100, maxPercent: (max / target.maxHp()) * 100, note, survival }
  } catch {
    return { ...row, note: "Calculation unavailable for this combination", error: "Unsupported calculation" }
  }
}

function damageRows(context: LiveContext, side: BattleSide, targets = activeNames(context, opposite(side))): LiveDamage[] {
  return activeNames(context, side).flatMap(name =>
    setFor(context, side, name)
      .moves.filter(move => getMoveData(move)?.category !== "Status")
      .flatMap(move => targets.map(target => calculateLiveDamage(context, side, name, target, move)))
  )
}
const mean = (damage: LiveDamage): number => (damage.min + damage.max) / 2
function actsBefore(a: LiveDamage, b: LiveDamage, room: number): boolean {
  return a.priority !== b.priority ? a.priority > b.priority : a.speed !== b.speed && (room ? a.speed < b.speed : a.speed > b.speed)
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
      if (currentMegaForm(original, state)) warnings.push(`${name}: using ${set.species} with ${set.ability}. Existing moves and investment are retained; this is a selected Mega scenario.`)
      const stats = resolveLiveStats(set, side === "enemy" ? context.usage[name] : undefined, stateFor(context, side, name).stats)
      if (stats.estimated) warnings.push(`${name}: ${stats.label}. Damage and Speed depend on this assumption.`)
      if (!set.moves.length) warnings.push(`${name}: moves unknown. Missing attacks cannot be treated as safe.`)
      if (!set.ability) warnings.push(`${name}: ability unknown; no ability is assumed.`)
    }
  if (enemy.some(name => setFor(context, "enemy", name).estimated)) warnings.push("Opponent moves, ability, and item may be independently estimated from usage. Update known details as they are revealed.")
  if (!own.length || !enemy.length) return { plans: [], outgoing, incoming, warnings }
  const bench = context.own.bench.filter(name => stateFor(context, "own", name).hp > 0)
  const pressure = (hits: LiveDamage[], target: string): number => enemy.reduce((total, attacker) => total + Math.max(0, ...hits.filter(row => row.attacker === attacker && row.target === target).map(row => row.maxPercent)), 0)
  const choices = own.map(actor => {
    const actions: LiveAction[] = []
    const state = stateFor(context, "own", actor)
    const set = setFor(context, "own", actor)
    const worst = pressure(incoming, actor)
    const seenSpreadMoves = new Set<string>()
    for (const row of outgoing.filter(row => row.attacker === actor && row.max > 0)) {
      const moveTarget = getMoveData(row.move)?.target
      const spreadMove = moveTarget === "allAdjacent" || moveTarget === "allAdjacentFoes"
      if (spreadMove && seenSpreadMoves.has(row.move)) continue
      if (spreadMove) seenSpreadMoves.add(row.move)
      let score = (Math.min(130, (mean(row) / Math.max(1, row.targetHp)) * 100) * row.accuracy) / 100
      if (row.min >= row.targetHp && !row.survival) score += 30
      const earlierThreat = incoming.filter(hit => hit.target === actor && hit.maxPercent >= state.hp && actsBefore(hit, row, context.field.room))
      if (earlierThreat.length) score -= 40
      if (row.speed === row.targetSpeed && row.priority === 0) score -= 3
      let reason = `${row.minPercent.toFixed(1)}–${row.maxPercent.toFixed(1)}% of ${row.target}'s max HP. ${row.note}`
      if (earlierThreat.length) reason += " A listed opposing attack may KO this user before it acts."
      if (spreadMove) {
        const spreadHits = outgoing.filter(hit => hit.attacker === actor && hit.move === row.move)
        if (spreadHits.length > 1) reason += ` Spread damage: ${spreadHits.map(hit => `${hit.target} ${hit.minPercent.toFixed(1)}-${hit.maxPercent.toFixed(1)}%${hit.max === 0 ? " (blocked)" : ""}`).join("; ")}.`
      }
      if (row.accuracy < 100) reason += ` ${row.accuracy}% base accuracy.`
      if (["Sucker Punch", "Thunderclap"].includes(row.move)) {
        score *= 0.65
        reason += " Fails unless its attack condition is met."
      }
      if (row.move === "Fake Out") {
        score += 12
        reason += " Flinch depends on immunity, item, and move order."
      }
      if (getMoveData(row.move)?.target === "allAdjacent") {
        const ally = own.find(name => name !== actor)
        if (ally) {
          const friendlyContext: LiveContext = { ...context, enemies: context.team, enemyState: context.ownState, enemy: { active: [ally, null], bench: [], reserve: [] } }
          const friendly = calculateLiveDamage(friendlyContext, "own", actor, ally, row.move)
          score -= friendly.maxPercent * 0.4
          reason += ` Ally ${ally} could take ${friendly.minPercent.toFixed(1)}–${friendly.maxPercent.toFixed(1)}% too; check Protect or immunity.`
        }
      }
      if (spreadMove)
        score += outgoing.filter(hit => hit.attacker === actor && hit.move === row.move && hit.target !== row.target).reduce((sum, hit) => sum + Math.min(60, (mean(hit) / Math.max(1, hit.targetHp)) * 100) * 0.6, 0)
      const target = getMoveData(row.move)?.target === "allAdjacentFoes" ? "All opposing slots" : getMoveData(row.move)?.target === "allAdjacent" ? "All adjacent Pokémon" : row.target
      actions.push({ actor, kind: "attack", label: row.move, target, score, reason, damage: row })
    }
    if (!["slp", "frz"].includes(state.status)) {
      const legalMove = (name: string) => set.moves.includes(name) && (!state.lockedMove || state.lockedMove === name)
      if (["Protect", "Detect", "Spiky Shield", "Burning Bulwark", "King's Shield", "Baneful Bunker", "Silk Trap"].some(legalMove) && !state.protected) {
        const bypass = enemy.some(name => setFor(context, "enemy", name).ability === "Unseen Fist")
        const protectMove = ["Protect", "Detect", "Spiky Shield", "Burning Bulwark", "King's Shield", "Baneful Bunker", "Silk Trap"].find(legalMove)!
        const protectThreats = enemy
          .map(attacker => incoming.filter(hit => hit.attacker === attacker && hit.target === actor && hit.max > 0).sort((a, b) => b.maxPercent - a.maxPercent)[0])
          .filter((hit): hit is LiveDamage => !!hit)
        const threatSummary = protectThreats.length
          ? `Strongest listed attacks into ${actor}: ${protectThreats.map(hit => `${hit.attacker} ${hit.move} ${hit.minPercent.toFixed(1)}-${hit.maxPercent.toFixed(1)}%`).join("; ")}.`
          : `No listed damaging move currently threatens ${actor}.`
        actions.push({
          actor,
          kind: "support",
          label: protectMove,
          target: "Self",
          score: Math.min(100, worst) * (bypass ? 0.15 : 0.5) + (context.field.room ? 12 : 0),
          reason: `${threatSummary} ${protectMove} can block a listed attack if it targets ${actor}. These are possible attacks, not a prediction of their choices or targets. ${bypass ? "Unseen Fist can bypass protection with contact attacks." : "Protect-breaking moves and consecutive-use failure still matter."}`
        })
      }
      if (legalMove("Tailwind") && !context.field.ownTailwind)
        actions.push({
          actor,
          kind: "support",
          label: "Tailwind",
          target: "Your side",
          score: context.field.room ? 8 : 42,
          reason: "Establish speed control for both active members. It does not bypass priority; their attacks or disruption may happen first."
        })
      if (legalMove("Trick Room")) {
        const slow = own.some(name =>
          enemy.every(foe => {
            const order = calculateLiveDamage(context, "own", name, foe, "Trick Room")
            return order.speed < order.targetSpeed
          })
        )
        if ((slow && !context.field.room) || (!slow && context.field.room))
          actions.push({
            actor,
            kind: "support",
            label: "Trick Room",
            target: "Field",
            score: 43,
            reason: context.field.room
              ? "Consider reversing active Trick Room for your faster side. The move has very low priority."
              : "Your slower active attacker may benefit from reversed order. Trick Room has very low priority and can be disrupted."
          })
      }
      if (legalMove("Haze") && enemy.some(name => Object.values(stateFor(context, "enemy", name).boosts).some(value => value > 0)))
        actions.push({ actor, kind: "support", label: "Haze", target: "Field", score: 65, reason: "Reset the recorded boosts on both sides. Check whether your own boosts and the move order make this worthwhile." })
      for (const sleepMove of ["Spore", "Sleep Powder", "Hypnosis", "Lovely Kiss", "Sing"].filter(legalMove))
        for (const target of enemy) {
          const foe = livePokemon(context, "enemy", target)
          const field = fieldFor(context, "own", actor, target, sleepMove)
          const powder = ["Spore", "Sleep Powder"].includes(sleepMove)
          const grounded = isGrounded(foe, field)
          const priorityBlocked = set.ability === "Prankster" && (foe.hasType("Dark") || (field.terrain === "Psychic" && grounded) || enemy.some(name => ["Armor Tail", "Queenly Majesty", "Dazzling"].includes(setFor(context, "enemy", name).ability)))
          const blocked =
            !!foe.status ||
            foe.hasAbility("Insomnia", "Vital Spirit", "Sweet Veil", "Purifying Salt", "Good as Gold", "Magic Bounce", "Comatose") ||
            enemy.some(name => setFor(context, "enemy", name).ability === "Sweet Veil") ||
            (foe.hasAbility("Leaf Guard") && field.weather?.includes("Sun")) ||
            (grounded && ["Electric", "Misty"].includes(field.terrain ?? "")) ||
            (powder && (foe.hasType("Grass") || foe.hasAbility("Overcoat") || foe.hasItem("Safety Goggles")))
          if (!blocked && !priorityBlocked) {
            const accuracy = getMoveData(sleepMove)?.accuracy
            actions.push({
              actor,
              kind: "support",
              label: sleepMove,
              target,
              score: 48 * (typeof accuracy === "number" ? accuracy / 100 : 1),
              reason: "Attempt to disable this active threat with sleep. Move order, accuracy, Protect, redirection, and unrecorded effects determine whether it succeeds."
            })
          }
        }
      const ally = own.find(name => name !== actor)
      if (ally && !context.field.ownRedirect)
        for (const redirect of ["Follow Me", "Rage Powder"].filter(legalMove)) {
          const eligible = incoming.filter(
            hit =>
              hit.target === ally &&
              !["allAdjacent", "allAdjacentFoes"].includes(getMoveData(hit.move)?.target ?? "") &&
              hit.move !== "Snipe Shot" &&
              !["Stalwart", "Propeller Tail"].includes(setFor(context, "enemy", hit.attacker).ability) &&
              (redirect !== "Rage Powder" || (!livePokemon(context, "enemy", hit.attacker).hasType("Grass") && setFor(context, "enemy", hit.attacker).ability !== "Overcoat" && setFor(context, "enemy", hit.attacker).item !== "Safety Goggles"))
          )
          const eligibleThreats = eligible.filter(hit => hit.max > 0)
          if (eligibleThreats.length)
            actions.push({
              actor,
              kind: "support",
              label: redirect,
              target: "Self",
              score: Math.min(60, Math.max(...eligible.map(hit => hit.maxPercent)) * 0.45) + 15,
              reason: `Possible attacks into ${ally}: ${eligibleThreats.map(hit => `${hit.attacker} ${hit.move} ${hit.minPercent.toFixed(1)}-${hit.maxPercent.toFixed(1)}%`).join("; ")}. ${redirect} may draw those single-target moves here; spread attacks, bypass abilities, move order, and powder immunities still matter.`
            })
        }
      if (legalMove("Taunt"))
        for (const target of enemy) {
          const foe = setFor(context, "enemy", target)
          const field = fieldFor(context, "own", actor, target, "Taunt")
          const blocked =
            ["Oblivious", "Aroma Veil", "Good as Gold", "Magic Bounce"].includes(foe.ability) ||
            (set.ability === "Prankster" &&
              (livePokemon(context, "enemy", target).hasType("Dark") ||
                (field.terrain === "Psychic" && isGrounded(livePokemon(context, "enemy", target), field)) ||
                enemy.some(name => ["Armor Tail", "Queenly Majesty", "Dazzling"].includes(setFor(context, "enemy", name).ability))))
          if (!blocked && foe.item !== "Mental Herb" && foe.moves.some(name => ["Trick Room", "Tailwind", "Spore", "Follow Me", "Rage Powder", "Swords Dance", "Nasty Plot", "Calm Mind"].includes(name)))
            actions.push({ actor, kind: "support", label: "Taunt", target, score: 44, reason: "Attempt to disrupt the listed status tools. Speed, Protect, redirection, and unrecorded effects can prevent this." })
        }
    }
    for (const target of bench) {
      if (!incoming.some(row => row.target === actor) || enemy.some(name => !setFor(context, "enemy", name).moves.length)) continue
      const pokemon = livePokemon(context, "own", actor)
      const field = fieldFor(context, "own", actor, enemy[0], "Tackle")
      const trapped =
        state.trapped ||
        (!pokemon.hasType("Ghost") &&
          !pokemon.hasItem("Shed Shell") &&
          enemy.some(name => {
            const ability = setFor(context, "enemy", name).ability
            return (ability === "Shadow Tag" && !pokemon.hasAbility("Shadow Tag")) || (ability === "Arena Trap" && isGrounded(pokemon, field)) || (ability === "Magnet Pull" && pokemon.hasType("Steel"))
          }))
      if (trapped) continue
      const switched: LiveContext = { ...context, own: { ...context.own, active: context.own.active.map(name => (name === actor ? target : name)) as BattleLayout["active"] } }
      const danger = pressure(damageRows(switched, "enemy", [target]), target)
      const hp = stateFor(context, "own", target).hp
      const currentOpportunity = Math.max(0, ...outgoing.filter(row => row.attacker === actor).map(row => (row.maxPercent * row.accuracy) / 100))
      const switchOpportunity = Math.max(0, ...damageRows(switched, "own").filter(row => row.attacker === target).map(row => (row.maxPercent * row.accuracy) / 100))
      const dangerReduction = worst - danger
      const preventsKnockout = worst >= state.hp && danger < hp
      const opensBetterMatchup = switchOpportunity >= currentOpportunity + 20
      if (dangerReduction < 15 && !preventsKnockout && !opensBetterMatchup) continue
      const opportunityChange = switchOpportunity - currentOpportunity
      actions.push({
        actor,
        kind: "switch",
        label: `Switch to ${target}`,
        target,
        score: 24 + Math.max(-40, Math.min(60, dangerReduction)) * 0.45 + (preventsKnockout ? 28 : 0) + Math.max(-15, Math.min(24, opportunityChange * 0.35)) - (danger >= hp ? 30 : 0),
        reason: `Pivot value: listed maximum incoming pressure changes from ${worst.toFixed(1)}% to ${danger.toFixed(1)}% of max HP; best listed damage opportunity changes from ${currentOpportunity.toFixed(1)}% to ${switchOpportunity.toFixed(1)}%. Incoming entry effects, new targeting, and hazards need manual review.`
      })
    }
    return actions.sort((a, b) => b.score - a.score)
  })
  const plans: LiveAdvice["plans"] = []
  const pairs = choices.length === 1 ? choices[0].map(action => [action]) : choices[0].flatMap(first => choices[1].map(second => [first, second]))
  for (const actions of pairs) {
    if (actions.length === 2 && actions.every(action => action.kind === "switch") && actions[0].target === actions[1].target) continue
    let score = actions.reduce((sum, action) => sum + action.score, 0)
    let note = "Compare this opening with the damage tables; the opponent's next actions are unknown."
    if (actions.length === 2 && actions.every(action => action.damage && enemy.includes(action.target)) && actions[0].target === actions[1].target) {
      const first = actions[0].damage!,
        second = actions[1].damage!
      if (first.min >= first.targetHp || second.min >= second.targetHp) {
        score -= 35
        note = "Both target the same opponent. A single attack may already reach its current HP; consider covering the other slot."
      } else if (first.min + second.min >= first.targetHp) {
        score += 16
        note = "Focus-fire candidate: the two minimum rolls sum to current HP. This is not a combined KO calculation; order, berries, Protect and target movement can change it."
      }
    }
    if (actions.length === 2 && actions.every(action => action.kind === "support")) score -= 25
    plans.push({ actions, score, note })
  }
  plans.sort((a, b) => b.score - a.score)
  const unique = plans.filter((plan, index) => !plans.slice(0, index).some(previous => previous.actions.map(a => `${a.actor}:${a.label}:${a.target}`).join("|") === plan.actions.map(a => `${a.actor}:${a.label}:${a.target}`).join("|")))
  const recommended = unique.slice(0, 3)
  const pivotPlan = unique.find(plan => plan.actions.some(action => action.kind === "switch"))
  if (pivotPlan && !recommended.includes(pivotPlan)) {
    if (recommended.length === 3) recommended[2] = pivotPlan
    else recommended.push(pivotPlan)
    recommended.sort((a, b) => b.score - a.score)
  }
  if ([...outgoing, ...incoming].some(row => row.error)) warnings.push("Some calculations are unsupported and are excluded from damage-based suggestions.")
  return { outgoing, incoming, plans: recommended, warnings }
}
