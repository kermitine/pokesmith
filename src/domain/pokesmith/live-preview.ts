import { BringOptions, recommendBring } from "./bring-plan"
import { effectiveLiveSet, LiveContext, liveSpeedField, stateFor } from "./live-battle"
import { currentMegaForm } from "./mega-evolution"
import { analyzeTeamStrategy } from "./team-strategy"
import { UsageSummary } from "./team-analysis"

export function liveTeamPreview(context: LiveContext, options: Pick<BringOptions, "teraIndex" | "weather" | "excluded">) {
  const team = context.team.map(set => effectiveLiveSet(context, "own", set.species))
  const enemies = context.enemies.map(set => effectiveLiveSet(context, "enemy", set.species))
  const usage: Record<string, UsageSummary> = {}
  for (const [index, original] of context.enemies.entries()) {
    const summary = context.usage[original.species]
    if (summary) usage[enemies[index].species] = summary
  }
  const requestedTera = options.teraIndex ?? -1
  const original = context.team[requestedTera]
  const teraIndex = context.champions || (original && currentMegaForm(original, stateFor(context, "own", original.species))) ? -1 : requestedTera
  const weather = context.field.weather ? liveSpeedField(context, "own").weather : options.weather
  return {
    team,
    enemies,
    teraIndex,
    strategy: analyzeTeamStrategy(enemies, usage),
    recommendations: recommendBring(team, enemies, { ...options, teraIndex, weather, usage })
  }
}
