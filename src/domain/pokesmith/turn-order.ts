import { getFinalSpeed } from "@calc/engine/stats"
import { getMoveData } from "@data/move-data"
import { activeNames, BattleSide, defaultCombatState, effectiveLiveSet, LiveContext, liveMovePriority, livePokemon, liveSpeedField, resolveLiveStats } from "./live-battle"

export interface TurnOrderEntry {
  key: string
  side: BattleSide
  species: string
  displayName: string
  speed: number
  baseSpeed: number
  priority: number
  last: boolean
  move: string
  moves: string[]
  estimated: boolean
  source: string
  factors: string[]
  notes: string[]
  rank: number
  tied: boolean
}

export const turnOrderKey = (side: BattleSide, species: string): string => `${side}:${species}`

/** Current-state projection, not a simulation of effects from moves yet to happen. */
export function estimateTurnOrder(context: LiveContext, choices: Record<string, string> = {}): TurnOrderEntry[] {
  const entries = (["own", "enemy"] as const).flatMap(side =>
    activeNames(context, side).map(species => {
      const set = effectiveLiveSet(context, side, species)
      const state = (side === "own" ? context.ownState : context.enemyState)[species] ?? defaultCombatState()
      const pokemon = livePokemon(context, side, species)
      const field = liveSpeedField(context, side)
      const stats = resolveLiveStats(set, side === "enemy" ? context.usage[species] : undefined, state.stats)
      const key = turnOrderKey(side, species)
      const moves = set.moves.filter(move => !!getMoveData(move))
      const move = moves.includes(choices[key]) ? choices[key] : ""
      const factors: string[] = []
      const notes: string[] = []
      if (field.attackerSide.isTailwind) factors.push("Tailwind ×2")
      if (state.boosts.spe) factors.push(`${state.boosts.spe > 0 ? "+" : ""}${state.boosts.spe} Speed stages`)
      if (state.status === "par") factors.push(pokemon.hasAbility("Quick Feet") ? "Paralysis · Quick Feet" : "Paralysis ×½")
      if (pokemon.item) factors.push(pokemon.item)
      if (pokemon.ability) factors.push(pokemon.ability + (state.abilityActive ? " (active)" : ""))
      else notes.push("Ability unknown; no ability modifier assumed.")
      if (side === "enemy" && set.estimated) notes.push("Opponent set is estimated; its item, ability or spread may differ.")
      if (state.status === "slp" || state.status === "frz") notes.push("Needs to wake or thaw to act.")
      if (state.status === "par") notes.push("Full paralysis can prevent acting.")
      if (move && state.lockedMove && state.lockedMove !== move) notes.push(`Recorded move lock: ${state.lockedMove}; this move is unavailable.`)
      if (move === "Fake Out" && !state.fresh) notes.push("Fake Out fails after the entry turn.")
      if (["Sucker Punch", "Thunderclap", "Upper Hand", "Focus Punch"].includes(move)) notes.push("This move has an action-dependent success condition.")
      if (pokemon.hasItem("Quick Claw", "Custap Berry") || pokemon.hasAbility("Quick Draw")) notes.push("Conditional early-action effect may change this order; activation is not assumed.")
      if (pokemon.hasAbility("Klutz") && pokemon.item) notes.push("Klutz item suppression is not modeled by the Speed engine.")
      if (move === "After You" || move === "Quash" || move.includes("Pledge") || move === "Round") notes.push("This move can rearrange later actions; that sequence is not simulated.")
      const last = pokemon.hasAbility("Stall") || pokemon.hasItem("Lagging Tail", "Full Incense")
      if (last) notes.push("Acts later within its priority bracket.")
      return {
        key,
        side,
        species,
        displayName: set.species,
        speed: getFinalSpeed(pokemon, field, field.attackerSide),
        baseSpeed: pokemon.rawStats.spe,
        priority: move ? liveMovePriority(pokemon, move, field) : 0,
        last,
        move,
        moves,
        estimated: stats.estimated || (side === "enemy" && !!set.estimated),
        source: stats.label,
        factors,
        notes,
        rank: 0,
        tied: false
      }
    })
  )
  const compare = (a: TurnOrderEntry, b: TurnOrderEntry): number => b.priority - a.priority || Number(a.last) - Number(b.last) || (context.field.room > 0 ? a.speed - b.speed : b.speed - a.speed)
  entries.sort(compare)
  entries.forEach((entry, index) => {
    const previous = entries[index - 1]
    entry.rank = previous && compare(previous, entry) === 0 ? previous.rank : index + 1
    entry.tied = !!((previous && compare(previous, entry) === 0) || (entries[index + 1] && compare(entry, entries[index + 1]) === 0))
  })
  return entries
}
