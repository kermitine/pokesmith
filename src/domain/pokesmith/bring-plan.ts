import { TeamSet, UsageSummary } from "./team-analysis"
import { teamMatchups } from "./team-matchup"
import { analyzeTeamStrategy, hasRole, ROLE_MOVES, StrategyMember, TeamStrategy, WEATHER } from "./team-strategy"

export interface BringPlan {
  leads: number[]
  back: number[]
  omitted: number[]
  score: number
  covered: number
  neutralOrBetter: number
  reasons: string[]
  opening: string[]
  cautions: string[]
  contributions: { index: number; text: string }[]
}
export interface BringRecommendations {
  plans: BringPlan[]
  evaluated: number
  warnings: string[]
  message: string
}
export interface BringOptions {
  teraIndex?: number
  weather?: string
  excluded?: number[]
  usage?: Record<string, UsageSummary>
}

function combinations(values: number[], count: number): number[][] {
  if (!count) return [[]]
  return values.flatMap((value, index) => combinations(values.slice(index + 1), count - 1).map(rest => [value, ...rest]))
}
const offensiveValue = (value: number | null): number => (value === null ? 0 : value === 0 ? -1 : value < 1 ? -0.5 : value === 1 ? 0.5 : value >= 4 ? 2 : 1.5)
const defensiveValue = (value: number | null): number => (value === null ? 0 : value === 0 ? 1.5 : value < 1 ? 1 : value === 1 ? 0 : value >= 4 ? -2 : -1)
const attacks = (member: StrategyMember): boolean => member.physical || member.special
const role = (members: StrategyMember[], id: string): boolean => members.some(m => hasRole(m, id, false))
const move = (members: StrategyMember[], name: string): boolean => members.some(m => m.set.moves.includes(name))
const names = (members: StrategyMember[]): string => members.map(m => m.set.species).join(" + ")

function synergy(members: StrategyMember[], foe: TeamStrategy): number {
  let score = 0
  if (members.some(m => hasRole(m, "trick-room", false) && members.some(other => other.index !== m.index && hasRole(other, "slow-attacker", false)))) score += 4
  if (members.some(m => hasRole(m, "tailwind", false) && members.some(other => other.index !== m.index && attacks(other)))) score += foe.modes.some(m => m.id === "trick-room") ? 0.5 : 2.5
  if (members.some(m => hasRole(m, "redirection", false) && members.some(other => other.index !== m.index && (hasRole(other, "setup", false) || hasRole(other, "trick-room", false))))) score += 3
  for (const weather of WEATHER) {
    if (members.some(m => hasRole(m, `weather-${weather.id}`, false) && members.some(other => other.index !== m.index && hasRole(other, `abuser-${weather.id}`, false)))) score += 3
  }
  const dozo = members.some(m => m.set.species === "Dondozo")
  const commander = members.some(m => m.set.species.startsWith("Tatsugiri") && m.set.ability === "Commander")
  if (commander) score += dozo ? 8 : -6
  return score
}

function fakeOutWorks(user: StrategyMember, enemy: TeamSet, opponents: TeamSet[], allies: TeamSet[]): boolean {
  if (!user.set.moves.includes("Fake Out")) return false
  if (enemy.types.includes("Ghost") && !["Scrappy", "Mind's Eye"].includes(user.set.ability)) return false
  if (["Inner Focus", "Shield Dust"].includes(enemy.ability) || enemy.item === "Covert Cloak") return false
  if (opponents.some(p => ["Armor Tail", "Dazzling", "Queenly Majesty"].includes(p.ability))) return false
  const grounded = !enemy.types.includes("Flying") && enemy.ability !== "Levitate" && enemy.item !== "Air Balloon"
  return !(grounded && [...opponents, ...allies].some(p => p.ability === "Psychic Surge" || p.moves.includes("Psychic Terrain")))
}

function roomDenial(members: StrategyMember[]): boolean {
  return members.some(m => m.set.moves.includes("Imprison") && m.set.moves.includes("Trick Room"))
}

/** Deterministic team-preview screen. Scores are relative heuristics, never win odds. */
export function recommendBring(team: TeamSet[], opponents: TeamSet[], options: BringOptions = {}): BringRecommendations {
  const available = team.map((_, index) => index).filter(index => !options.excluded?.includes(index))
  const warnings: string[] = []
  const result = (message: string): BringRecommendations => ({ plans: [], evaluated: 0, warnings, message })
  if (!opponents.length) return result("Add an opposing team to compare lead and backline plans.")
  if (available.length < 4) return result("Make at least four team members available to suggest a VGC bring four.")
  if (!available.some(index => team[index].moves.length)) return result("Enter your team's moves to recommend a bring four.")
  const ours = analyzeTeamStrategy(team)
  const theirs = analyzeTeamStrategy(opponents, options.usage)
  const grid = teamMatchups(team, opponents, options)
  if (!available.some(i => grid[i].outgoing.some(cell => cell.state === "known")))
    return result("Add ordinary damaging moves to your team to compare offensive contributions. Status and fixed-damage moves alone cannot establish a bring-four ranking.")
  if (opponents.some(p => !p.moves.length))
    warnings.push(
      `Missing opposing moves: ${opponents
        .filter(p => !p.moves.length)
        .map(p => p.species)
        .join(", ")}. Unknown attacks receive no defensive safety credit.`
    )
  if (opponents.some(p => p.estimated)) warnings.push("Some opposing fields are usage estimates assembled independently; these are not confirmed sets.")
  if (available.some(index => !team[index].moves.length)) warnings.push("Some of your movesets are missing. Their offensive contribution is unknown.")
  if (opponents.length < 6) warnings.push(`Only ${opponents.length} opposing slots are entered. Unentered slots cannot influence the ranking.`)
  if (options.teraIndex !== undefined && options.teraIndex >= 0) warnings.push(`Plans that include ${team[options.teraIndex]?.species ?? "the selected member"} assume its selected Tera preview. Other plans do not use Tera.`)
  const hasRoom = theirs.modes.some(m => m.id === "trick-room")
  const hasSetup = theirs.modes.some(m => m.id.startsWith("setup-") || m.id === "commander")
  const priorityBlocked = theirs.members.some(m => hasRole(m, "priority-block") || m.roles.some(r => r.id === "terrain" && r.evidence.some(e => ["Psychic Surge", "Psychic Terrain"].includes(e.name))))
  const punishment = theirs.members.filter(m => hasRole(m, "stat-punish"))
  const candidates: BringPlan[] = []
  for (const four of combinations(available, 4)) {
    const members = four.map(i => ours.members[i])
    let selectionScore = synergy(members, theirs)
    const coverage = opponents.map((_, e) => Math.max(...four.map(i => grid[i].outgoing[e].best ?? -1)))
    const covered = coverage.filter(value => value > 1).length
    const neutralOrBetter = coverage.filter(value => value >= 1).length
    for (let e = 0; e < opponents.length; e++) {
      const relevant = theirs.modes.some(mode => mode.members.includes(e)) ? 1.3 : 1
      selectionScore += Math.max(...four.map(i => offensiveValue(grid[i].outgoing[e].best))) * 5 * relevant
      selectionScore += Math.max(...four.map(i => defensiveValue(grid[i].incoming[e].best))) * 2
      if (four.filter(i => (grid[i].outgoing[e].best ?? 0) > 1).length > 1) selectionScore += 1
    }
    if (hasRoom && roomDenial(members)) selectionScore += 5
    else if (hasRoom && move(members, "Taunt")) selectionScore += 1.5
    if (hasSetup && role(members, "anti-setup")) selectionScore += 4
    if (members.filter(attacks).length < 2) selectionScore -= 8

    for (const leads of combinations(four, 2)) {
      const leadMembers = leads.map(i => ours.members[i])
      const back = four.filter(i => !leads.includes(i))
      const backMembers = back.map(i => ours.members[i])
      let leadScore = synergy(leadMembers, theirs)
      for (let e = 0; e < opponents.length; e++) {
        leadScore += Math.max(...leads.map(i => offensiveValue(grid[i].outgoing[e].best))) * 1.5
        leadScore += leads.reduce((score, i) => score + defensiveValue(grid[i].incoming[e].best), 0) * 0.6
        if (leads.every(i => (grid[i].incoming[e].best ?? 0) > 1)) leadScore -= 1.5
        if (leads.some(i => (grid[i].incoming[e].best ?? 0) > 1) && back.some(i => grid[i].incoming[e].best !== null && grid[i].incoming[e].best! < 1)) leadScore += 0.7
      }
      const usableFakeOut = leadMembers.some(m =>
        opponents.some(enemy =>
          fakeOutWorks(
            m,
            enemy,
            opponents,
            leadMembers.map(lead => lead.set)
          )
        )
      )
      if (usableFakeOut && leadMembers.some(attacks)) leadScore += 2.5
      if (leadMembers.some(m => hasRole(m, "redirection", false) && leadMembers.some(other => other.index !== m.index && attacks(other)))) leadScore += 2
      if (role(leadMembers, "speed-control") && leadMembers.some(attacks)) leadScore += 1.5
      if (role(leadMembers, "support") && leadMembers.some(attacks)) leadScore += 1
      if (role(leadMembers, "screens")) leadScore += 1
      if (role(leadMembers, "intimidate")) leadScore += theirs.members.some(m => m.physical) ? 1.5 : 0
      leadScore -= leadMembers.filter(m => hasRole(m, "intimidate", false)).length * punishment.length * 3
      if (hasRoom && roomDenial(leadMembers)) leadScore += 5
      if (hasRoom && move(leadMembers, "Taunt")) leadScore += 1.5
      if (!leadMembers.some(attacks)) leadScore -= 10
      // A Protect-only slot has no opening contribution even if its typing is good.
      leadScore -= leadMembers.filter(m => !attacks(m) && !m.roles.length).length * 4

      const reasons = [`These four have super-effective coverage into ${covered} of ${opponents.length} opponents, and neutral-or-better coverage into ${neutralOrBetter}.`]
      const added = opponents.filter((_, e) => !leads.some(i => (grid[i].outgoing[e].best ?? 0) > 1) && back.some(i => (grid[i].outgoing[e].best ?? 0) > 1))
      reasons.push(added.length ? `${names(backMembers)} add super-effective options into ${added.map(p => p.species).join(", ")} from the back.` : `${names(backMembers)} retain coverage and support options after the opening.`)
      if (hasRoom && roomDenial(members)) reasons.push("Keep the member with both Imprison and Trick Room available to contest their room plan.")
      if (hasSetup && role(members, "anti-setup")) reasons.push("This four preserves an anti-setup tool; check its targeting and immunities before relying on it.")
      const opening: string[] = []
      for (const member of leadMembers) {
        const partner = leadMembers.find(m => m.index !== member.index)!
        if (hasRole(member, "trick-room", false) && hasRole(partner, "slow-attacker", false)) opening.push(`${member.set.species} can set Trick Room for ${partner.set.species}'s slow attacker profile. Confirm actual Speed first.`)
        if (hasRole(member, "tailwind", false) && attacks(partner)) opening.push(`${member.set.species} can establish Tailwind while ${partner.set.species} applies pressure.${hasRoom ? " Avoid giving their Trick Room mode a free setup turn." : ""}`)
        if (
          opponents.some(enemy =>
            fakeOutWorks(
              member,
              enemy,
              opponents,
              leadMembers.map(lead => lead.set)
            )
          )
        )
          opening.push(`${member.set.species} offers conditional Fake Out support for ${partner.set.species}; check priority protection and flinch immunity.`)
        if (hasRole(member, "redirection", false) && (attacks(partner) || hasRole(partner, "trick-room", false)))
          opening.push(`${member.set.species} can redirect eligible single-target moves to support ${partner.set.species}. Spread moves and redirection bypasses remain a threat.`)
        if (hasRole(member, "setup", false)) opening.push(`${member.set.species} has a boosting option; use it only when its partner or positioning creates an opening.`)
        const speedMoves = member.set.moves.filter(name => ROLE_MOVES["speed-control"].moves.includes(name))
        if (speedMoves.length) opening.push(`${member.set.species} offers ${speedMoves.join(" / ")} to contest turn order. Check accuracy, immunities, and actual Speed before relying on it.`)
        if (hasRole(member, "support", false)) opening.push(`${member.set.species} has damage-support tools for its partner; choose between support and attacking based on the active matchup.`)
        if (hasRole(member, "intimidate", false))
          opening.push(`${member.set.species} brings Intimidate on entry.${punishment.length ? " Their stat-drop abilities can punish that opening." : " Check opposing abilities before relying on the Attack drop."}`)
        if (hasRoom && member.set.moves.includes("Taunt")) opening.push(`${member.set.species} can attempt Taunt on a setter; speed, redirection, Mental Herb, ability and priority restrictions can prevent denial.`)
      }
      if (roomDenial(leadMembers) && hasRoom) opening.unshift("Imprison + Trick Room on the same lead can deny their Trick Room while that user remains active and Imprison is in effect.")
      if (!opening.length) opening.push("Apply pressure with the lead's best available coverage, keeping the backline available to reposition. Check the grids before choosing a target.")
      const cautions: string[] = []
      const gaps = opponents.filter((_, index) => coverage[index] < 1)
      if (gaps.length) cautions.push(`No neutral-or-better ordinary damaging coverage into ${gaps.map(p => p.species).join(", ")} with these four.`)
      const shared = opponents.filter((_, e) => leads.every(i => (grid[i].incoming[e].best ?? 0) > 1))
      if (shared.length) cautions.push(`Both leads have a type weakness to an entered or estimated attack from ${shared.map(p => p.species).join(", ")}.`)
      if (hasRoom && !roomDenial(members)) cautions.push("Their Trick Room mode remains live. Pressure, conditional disruption, or stalling may be needed; fast base stats alone are not an answer.")
      if (hasSetup && !role(members, "anti-setup")) cautions.push("These four have no identified stat-reset, phazing, or Unaware tool. Preserve pressure on their setup win condition.")
      if (priorityBlocked && (role(members, "fake-out") || role(members, "priority"))) cautions.push("The opponent has possible priority protection. Do not rely on Fake Out or priority damage without checking terrain and active abilities.")
      if (punishment.length && role(members, "intimidate")) cautions.push(`Your Intimidate can activate or benefit ${names(punishment)}'s stat-drop ability. Check which opponents are active before bringing it in.`)
      if (opponents.some(p => !p.moves.length)) cautions.push("Missing opposing moves prevent a complete defensive comparison; unknown does not mean safe.")
      const contributions = four.map(index => {
        const targets = opponents.filter((_, e) => (grid[index].outgoing[e].best ?? 0) > 1).map(p => p.species)
        const neutral = grid[index].outgoing.filter(cell => (cell.best ?? 0) >= 1).length
        const tools = ours.members[index].roles.filter(r => !["slow-attacker", "fast-attacker", "spread", "priority"].includes(r.id)).map(r => r.label)
        const parts = [targets.length ? `Super-effective options into ${targets.join(", ")}.` : `Neutral-or-better ordinary coverage into ${neutral} opponents.`]
        if (tools.length) parts.push(`Tools: ${tools.join(", ")}.`)
        if (!team[index].moves.length) return { index, text: "Moves unknown; offensive contribution cannot be established." }
        return { index, text: parts.join(" ") }
      })
      candidates.push({ leads, back, omitted: team.map((_, i) => i).filter(i => !four.includes(i)), score: selectionScore + leadScore, covered, neutralOrBetter, reasons, opening: [...new Set(opening)], cautions, contributions })
    }
  }
  candidates.sort((a, b) => b.score - a.score || a.leads.join(",").localeCompare(b.leads.join(",")) || a.back.join(",").localeCompare(b.back.join(",")))
  // Show distinct lead pairs; reserve an alternative for a different bring four.
  const plans: BringPlan[] = []
  const first = candidates[0]
  if (first) {
    plans.push(first)
    const alternative = candidates.find(p => p.leads.join(",") !== first.leads.join(","))
    if (alternative) plans.push(alternative)
    const firstFour = [...first.leads, ...first.back].sort().join(",")
    const differentFour = candidates.find(p => [...p.leads, ...p.back].sort().join(",") !== firstFour && !plans.some(chosen => chosen.leads.join(",") === p.leads.join(",")))
    const third = differentFour ?? candidates.find(p => !plans.some(chosen => chosen.leads.join(",") === p.leads.join(",")))
    if (third) plans.push(third)
  }
  return { plans, evaluated: candidates.length, warnings, message: "" }
}
