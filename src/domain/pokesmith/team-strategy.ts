import { getMoveData } from "@data/move-data"
import { getPokemonData } from "@data/pokemon-data"
import { TeamSet, UsageSummary } from "./team-analysis"

export type EvidenceSource = "entered" | "estimated" | "common" | "profile"
export interface StrategyEvidence {
  name: string
  source: EvidenceSource
  percent?: number
}
export interface StrategyRole {
  id: string
  label: string
  evidence: StrategyEvidence[]
}
export interface StrategyMember {
  index: number
  set: TeamSet
  baseSpeed: number
  physical: boolean
  special: boolean
  roles: StrategyRole[]
}
export interface TeamMode {
  id: string
  title: string
  members: number[]
  evidence: string[]
  source: string
  plan: string
  watch: string
}
export interface TeamStrategy {
  members: StrategyMember[]
  modes: TeamMode[]
  unknownMoves: string[]
}

export const ROLE_MOVES: Record<string, { label: string; moves: string[] }> = {
  "trick-room": { label: "Trick Room setter", moves: ["Trick Room"] },
  tailwind: { label: "Tailwind setter", moves: ["Tailwind"] },
  "speed-control": { label: "Speed control", moves: ["Icy Wind", "Electroweb", "Thunder Wave", "Glare", "Scary Face", "Bulldoze", "String Shot", "Quash", "After You"] },
  redirection: { label: "Redirection", moves: ["Follow Me", "Rage Powder"] },
  "fake-out": { label: "Fake Out", moves: ["Fake Out"] },
  setup: {
    label: "Setup win condition",
    moves: [
      "Swords Dance",
      "Nasty Plot",
      "Dragon Dance",
      "Quiver Dance",
      "Calm Mind",
      "Bulk Up",
      "Iron Defense",
      "Acid Armor",
      "Belly Drum",
      "Shell Smash",
      "Coil",
      "Geomancy",
      "Victory Dance",
      "No Retreat",
      "Clangorous Soul",
      "Fillet Away",
      "Shift Gear"
    ]
  },
  disruption: { label: "Disruption", moves: ["Taunt", "Encore", "Disable", "Imprison", "Trick", "Switcheroo", "Roar", "Whirlwind"] },
  "anti-setup": { label: "Anti-setup", moves: ["Haze", "Clear Smog", "Roar", "Whirlwind"] },
  sleep: { label: "Sleep pressure", moves: ["Spore", "Sleep Powder", "Hypnosis", "Yawn", "Lovely Kiss", "Dark Void", "Sing"] },
  burn: { label: "Attack reduction / burn", moves: ["Will-O-Wisp", "Charm", "Feather Dance", "Breaking Swipe"] },
  pivot: { label: "Pivot", moves: ["U-turn", "Volt Switch", "Flip Turn", "Parting Shot", "Teleport", "Chilly Reception", "Baton Pass"] },
  screens: { label: "Screens / team protection", moves: ["Reflect", "Light Screen", "Aurora Veil", "Wide Guard", "Quick Guard", "Crafty Shield", "Mat Block"] },
  sustain: { label: "Recovery / sustain", moves: ["Recover", "Roost", "Slack Off", "Soft-Boiled", "Synthesis", "Moonlight", "Morning Sun", "Strength Sap", "Life Dew", "Heal Pulse", "Pollen Puff", "Wish", "Rest", "Shore Up"] },
  support: { label: "Damage support", moves: ["Helping Hand", "Coaching", "Decorate", "Howl", "Acid Spray", "Fake Tears", "Metal Sound"] }
}

export const WEATHER = [
  { id: "rain", label: "Rain", abilities: ["Drizzle", "Primordial Sea"], moves: ["Rain Dance"], abusers: ["Swift Swim", "Rain Dish", "Dry Skin", "Hydration"] },
  { id: "sun", label: "Sun", abilities: ["Drought", "Desolate Land", "Orichalcum Pulse"], moves: ["Sunny Day"], abusers: ["Chlorophyll", "Solar Power", "Protosynthesis", "Flower Gift"] },
  { id: "sand", label: "Sand", abilities: ["Sand Stream", "Sand Spit"], moves: ["Sandstorm"], abusers: ["Sand Rush", "Sand Force", "Sand Veil"] },
  { id: "snow", label: "Snow", abilities: ["Snow Warning"], moves: ["Snowscape", "Chilly Reception"], abusers: ["Slush Rush", "Ice Body", "Snow Cloak"] }
]

export function evidenceLabel(evidence: StrategyEvidence): string {
  const source = { entered: "entered", estimated: "estimated", common: `common option ${evidence.percent?.toFixed(1)}%`, profile: "base stats" }[evidence.source]
  return `${evidence.name} · ${source}`
}

export function hasRole(member: StrategyMember, role: string, includeCommon = true): boolean {
  return member.roles.some(value => value.id === role && (includeCommon || value.evidence.some(e => e.source !== "common")))
}

export function analyzeTeamStrategy(team: TeamSet[], usage: Record<string, UsageSummary> = {}): TeamStrategy {
  const members = team.map((set, index): StrategyMember => {
    const stats = getPokemonData(set.species)!.baseStats
    const moves: StrategyEvidence[] = set.moves.map(name => ({ name, source: set.estimated && !set.knownSet?.moves.length ? "estimated" : "entered" }))
    // A fully supplied (even partial) move list is authoritative. Alternatives only
    // supplement an unknown or generated set, and never become its actual moves.
    if (!set.moves.length || (set.estimated && !set.knownSet?.moves.length)) {
      for (const option of usage[set.species]?.moves ?? []) {
        const move = getMoveData(option.name)
        if (move && option.percent >= 10 && !moves.some(e => e.name === move.name)) moves.push({ name: move.name, source: "common", percent: option.percent })
      }
    }
    const roles: StrategyRole[] = []
    const add = (id: string, label: string, evidence: StrategyEvidence[]) => {
      const existing = roles.find(r => r.id === id)
      if (existing) existing.evidence.push(...evidence)
      else if (evidence.length) roles.push({ id, label, evidence })
    }
    const ability: StrategyEvidence[] = set.ability ? [{ name: set.ability, source: set.estimated && !set.knownSet?.ability ? "estimated" : "entered" }] : []
    const attacks = set.moves.map(name => getMoveData(name)!).filter(move => move.category !== "Status")
    for (const [id, rule] of Object.entries(ROLE_MOVES))
      add(
        id,
        rule.label,
        moves.filter(e => rule.moves.includes(e.name))
      )
    add(
      "priority",
      "Priority options",
      moves.filter(e => {
        const move = getMoveData(e.name)!
        return move.category !== "Status" && ((move.priority ?? 0) > 0 || e.name === "Grassy Glide") && e.name !== "Fake Out"
      })
    )
    add(
      "spread",
      "Spread attacks",
      moves.filter(e => ["allAdjacent", "allAdjacentFoes"].includes(getMoveData(e.name)?.target ?? ""))
    )
    add(
      "intimidate",
      "Intimidate",
      ability.filter(e => e.name === "Intimidate")
    )
    add(
      "stat-punish",
      "Punishes stat drops",
      ability.filter(e => ["Defiant", "Competitive", "Contrary"].includes(e.name))
    )
    add(
      "priority-block",
      "Priority protection",
      ability.filter(e => ["Armor Tail", "Queenly Majesty", "Dazzling"].includes(e.name))
    )
    add(
      "anti-setup",
      "Ignores stat boosts",
      ability.filter(e => e.name === "Unaware")
    )
    add(
      "prankster",
      "Priority status",
      ability.filter(e => e.name === "Prankster")
    )
    add("terrain", "Terrain setter", [
      ...ability.filter(e => ["Psychic Surge", "Grassy Surge", "Electric Surge", "Misty Surge", "Hadron Engine"].includes(e.name)),
      ...moves.filter(e => ["Psychic Terrain", "Grassy Terrain", "Electric Terrain", "Misty Terrain"].includes(e.name))
    ])
    for (const weather of WEATHER) {
      add(`weather-${weather.id}`, `${weather.label} setter`, [...ability.filter(e => weather.abilities.includes(e.name)), ...moves.filter(e => weather.moves.includes(e.name))])
      add(
        `abuser-${weather.id}`,
        `${weather.label} ability synergy`,
        ability.filter(e => weather.abusers.includes(e.name))
      )
    }
    if (attacks.length && stats.spe <= 60) add("slow-attacker", "Slow attacker profile", [{ name: `Base Speed ${stats.spe}`, source: "profile" }])
    if (attacks.length && stats.spe >= 100) add("fast-attacker", "Fast attacker profile", [{ name: `Base Speed ${stats.spe}`, source: "profile" }])
    return { index, set, baseSpeed: stats.spe, physical: attacks.some(move => move.category === "Physical"), special: attacks.some(move => move.category === "Special"), roles }
  })

  const modes: TeamMode[] = []
  const withRole = (id: string) => members.filter(m => hasRole(m, id))
  const names = (group: StrategyMember[]) => group.map(m => m.set.species).join(", ")
  const mode = (id: string, title: string, core: StrategyMember[], role: string, plan: string, watch: string, extra: StrategyMember[] = []) => {
    if (!core.length) return
    const evidence = core.flatMap(m => m.roles.filter(r => r.id === role).flatMap(r => r.evidence.map(e => ({ ...e, name: `${m.set.species}: ${e.name}` }))))
    modes.push({
      id,
      title,
      members: [...new Set([...core, ...extra].map(m => m.index))],
      evidence: evidence.map(evidenceLabel),
      source: evidence.some(e => e.source === "common") ? "Common alternative" : evidence.some(e => e.source === "estimated") ? "Usage estimate" : evidence.every(e => e.source === "profile") ? "Base-stat profile" : "Set-supported idea",
      plan,
      watch
    })
  }
  const slow = withRole("slow-attacker")
  const room = withRole("trick-room")
  mode(
    "trick-room",
    "Trick Room mode",
    room,
    "trick-room",
    `${names(room)} can reverse turn order.${slow.length ? ` Slow attacker candidates: ${names(slow)}.` : " No slow attacking partner is established from the entered moves."}`,
    "Deny or stall the setup; Taunt can be blocked, and redirection or Fake Out can protect the setter. Base Speed alone does not establish turn order.",
    slow
  )
  const wind = withRole("tailwind")
  mode(
    "tailwind",
    "Tailwind offense",
    wind,
    "tailwind",
    `${names(wind)} can enable its attacking partners by doubling the team's Speed.`,
    "Contest speed control, pressure the setter, or use a suitable Trick Room plan. Priority attacks may bypass the speed advantage."
  )
  for (const weather of WEATHER) {
    const setters = withRole(`weather-${weather.id}`)
    const abusers = withRole(`abuser-${weather.id}`)
    mode(
      weather.id,
      `${weather.label} mode`,
      setters,
      `weather-${weather.id}`,
      `${names(setters)} can establish ${weather.label.toLowerCase()}.${abusers.length ? ` Ability synergies: ${names(abusers)}.` : " No matching weather ability is established on a partner."}`,
      "Track weather changes and opposing setters; a weather ability alone does not establish a sweep or exact Speed.",
      abusers
    )
  }
  const setup = withRole("setup")
  const redirect = withRole("redirection")
  for (const sweeper of setup) {
    const partners = redirect.filter(m => m.index !== sweeper.index)
    mode(
      `setup-${sweeper.index}`,
      `${sweeper.set.species} setup`,
      [sweeper],
      "setup",
      `${sweeper.set.species} may turn a boosting turn into a late-game win condition.${partners.length ? ` ${names(partners)} can provide redirection support.` : " Look for an opportunity to interrupt its boosting turn."}`,
      "Keep offensive pressure or an appropriate Haze, Clear Smog, phazing, or Taunt option. These tools have different immunities and targeting restrictions.",
      partners
    )
  }
  const dozo = members.find(m => m.set.species === "Dondozo")
  const commander = members.find(m => m.set.species.startsWith("Tatsugiri") && (!m.set.ability || m.set.ability === "Commander"))
  if (dozo && commander)
    modes.push({
      id: "commander",
      title: "Dondozo + Tatsugiri",
      members: [dozo.index, commander.index],
      evidence: [`${commander.set.species}: ${commander.set.ability || "Commander ability unconfirmed"}`, "Dondozo: paired species"],
      source: !commander.set.ability ? "Species pairing only" : commander.set.estimated && !commander.set.knownSet?.ability ? "Usage estimate" : "Set-supported idea",
      plan: "With Commander, Tatsugiri boosts Dondozo's stats while both are on the field. Dondozo becomes the central win condition.",
      watch: "Preserve a stat-reset or other reliable answer to boosted Dondozo. Clear Smog needs to connect; Unaware ignores relevant boosts but does not reset them."
    })
  const psychic = members.filter(m => m.roles.some(r => r.id === "terrain" && r.evidence.some(e => ["Psychic Surge", "Psychic Terrain"].includes(e.name))))
  const expanding = members.filter(m => m.set.moves.includes("Expanding Force"))
  mode(
    "psychic",
    "Psychic Terrain offense",
    psychic.length && expanding.length ? psychic : [],
    "terrain",
    `${names(expanding)} can use Expanding Force under Psychic Terrain. Grounded targets also gain protection from opposing priority.`,
    "Check terrain control, Dark-type immunities, positioning, and Wide Guard where applicable.",
    expanding
  )
  if (!modes.length) {
    const fast = withRole("fast-attacker")
    mode(
      "fast-pressure",
      "Fast offensive pressure",
      fast.length >= 2 ? fast : [],
      "fast-attacker",
      `${names(fast)} have fast base-Speed profiles and listed attacks. They may aim to maintain immediate offensive pressure.`,
      "Investment, items, priority, and speed control still decide the actual turn order."
    )
  }
  return { members, modes, unknownMoves: members.filter(m => !m.set.moves.length).map(m => m.set.species) }
}
