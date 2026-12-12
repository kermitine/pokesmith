import { calculate, Field, Move, Pokemon } from "@calc"
import { analyzeLiveBattle, calculateLiveDamage, defaultCombatState, defaultLiveField, emptyLayout, LiveContext, liveDamageMoves, liveMatchupProfile, livePokemon, placePokemon, reconcileLayout, resolveLiveStats } from "./live-battle"
import { normalizeUsage, parseOpponents, parseTeam } from "./team-analysis"
import { applyCommonSet, editOpponentSet, restoreKnownSet } from "./opponent-scout"

function battle(own: string, enemy: string): LiveContext {
  const team = parseTeam(own),
    enemies = parseTeam(enemy)
  return {
    team,
    enemies,
    own: { active: [team[0].species, team[1]?.species ?? null], bench: team.slice(2, 4).map(p => p.species), reserve: team.slice(4).map(p => p.species) },
    enemy: { active: [enemies[0].species, enemies[1]?.species ?? null], bench: enemies.slice(2, 4).map(p => p.species), reserve: enemies.slice(4).map(p => p.species) },
    ownState: {},
    enemyState: {},
    field: defaultLiveField(),
    usage: {}
  }
}

describe("live matchup weaknesses", () => {
  it("lists opposing Pokémon with super-effective moves once, including the bench", () => {
    const context = battle("Tyranitar\n- Earthquake", "Sneasler\n- Close Combat\n- Low Kick\n\nGarchomp\n- Protect\n\nPrimarina\n- Moonblast\n\nRillaboom")
    expect(liveMatchupProfile(context, "own", "Tyranitar").attackers).toEqual(["Sneasler", "Primarina"])
    expect(liveMatchupProfile(context, "enemy", "Sneasler").attackers).toEqual(["Tyranitar"])
    expect(liveMatchupProfile(context, "own", "Tyranitar").coverage.targets).toEqual(["Sneasler"])

    context.enemyState.Sneasler = { ...defaultCombatState(), hp: 0 }
    expect(liveMatchupProfile(context, "own", "Tyranitar").attackers).toEqual(["Primarina"])
  })

  it("updates incoming attackers when a live item or Tera type changes the effective matchup", () => {
    const context = battle("Heatran @ Air Balloon\nTera Type: Grass", "Garchomp\n- Earthquake")
    expect(liveMatchupProfile(context, "own", "Heatran").attackers).toEqual([])

    context.ownState.Heatran = { ...defaultCombatState(), itemGone: true }
    expect(liveMatchupProfile(context, "own", "Heatran").attackers).toEqual(["Garchomp"])

    context.ownState.Heatran.tera = true
    expect(liveMatchupProfile(context, "own", "Heatran").attackers).toEqual([])
  })
})

describe("damage by move and target", () => {
  it("keeps move order and groups opposing and allied damage under the same move", () => {
    const context = battle("Garchomp\n- Earthquake\n- Dragon Claw\n- Protect\n\nHeatran", "Regieleki\n\nPelipper")
    const moves = liveDamageMoves(context, "own", "Garchomp")

    expect(moves.map(move => move.name)).toEqual(["Earthquake", "Dragon Claw", "Protect"])
    expect(moves[0].hits.map(hit => hit.target)).toEqual(["Regieleki", "Pelipper"])
    expect(moves[0].hits[1].max).toBe(0)
    expect(moves[0].allyHits).toMatchObject([{ target: "Heatran", targetSide: "own" }])
    expect(moves[1].allyHits).toEqual([])
    expect(moves[2]).toMatchObject({ damaging: false, hits: [], allyHits: [] })
    expect(analyzeLiveBattle(context).outgoing).toEqual(moves.flatMap(move => [...move.hits, ...move.allyHits]))
  })
})

describe("live stats and engine integration", () => {
  it("preserves level, nature, zero IVs and EVs through imports and calculator clones", () => {
    const set = parseTeam("Torkoal\nLevel: 100\nIVs: 0 Atk / 0 Spe\nEVs: 252 HP / 252 SpA / 4 SpD\nQuiet Nature\n- Eruption")[0]
    expect(set.stats?.ivs?.spe).toBe(0)
    const context = battle("Torkoal\nLevel: 100\nIVs: 0 Atk / 0 Spe\nEVs: 252 HP / 252 SpA / 4 SpD\nQuiet Nature\n- Eruption", "Snorlax")
    const pokemon = livePokemon(context, "own", "Torkoal")
    expect(pokemon.rawStats.hp).toBe(344)
    expect(pokemon.rawStats.spe).toBe(40)
    expect(pokemon.clone().rawStats).toEqual(pokemon.rawStats)
    expect(pokemon.clone().level).toBe(100)
    expect(pokemon.clone().ivs.spe).toBe(0)
  })
  it("matches the existing reference damage for equivalent 252 EV and 32 SP attacks", () => {
    const context = battle("Incineroar\nEVs: 252 Atk\nAdamant Nature\n- Low Kick", "Snorlax")
    const row = calculateLiveDamage(context, "own", "Incineroar", "Snorlax", "Low Kick")
    expect([row.min, row.max]).toEqual([194, 230])
    const sp = new Pokemon("Incineroar", { nature: "Adamant", sps: { atk: 32 } })
    expect(livePokemon(context, "own", "Incineroar").rawStats.atk).toBe(sp.rawStats.atk)
  })
  it("interprets Champions usage as SP, other formats as EV, and rejects malformed spreads", () => {
    const common = normalizeUsage({
      format: "gen9championsvgc2026",
      spreads_list: [
        ["Careful:30/0/13/0/21/2", 8],
        ["MadeUp:32/0/0/0/0/0", 10],
        ["Adamant:252/0/0/0/0/0", 20]
      ]
    })
    expect(common.spreads).toHaveLength(1)
    expect(common.spreads![0].system).toBe("sp")
    const sv = normalizeUsage({ format: "gen9vgc2026", spreads_list: [["Adamant:252/252/0/0/4/0", 50]] })
    expect(sv.spreads![0].system).toBe("ev")
    expect(resolveLiveStats(parseTeam("Incineroar")[0], common).stats.sps?.hp).toBe(30)
  })
  it("uses Champions In-Game Doubles spreads and natures as separate usage estimates", () => {
    const context = battle("Pelipper", "Regieleki")
    const summary = normalizeUsage({
      category: "in_game",
      format: "championsdoubles",
      moves_list: [["Electroweb", "92.0"], ["Volt Switch", "89.1"]],
      abilities_list: [["Transistor", "100.0"]],
      items_list: [["Focus Sash", "53.8"]],
      spreads_list: [["2/0/0/32/0/32", "69.0"], ["32/0/0/32/0/32", "90.0"]],
      natures_list: [["Modest", "36.2"], ["Unknown", "95.0"], ["Timid", "57.3"]]
    })
    const set = applyCommonSet(context.enemies[0], summary)
    context.enemies[0] = set
    context.usage.Regieleki = summary
    context.champions = true

    expect(summary.spreads).toEqual([{ investment: { hp: 2, atk: 0, def: 0, spa: 32, spd: 0, spe: 32 }, system: "sp", percent: 69 }])
    expect(summary.commonNature).toEqual({ name: "Timid", percent: 57.3 })
    expect(set).toMatchObject({ moves: ["Electroweb", "Volt Switch"], ability: "Transistor", item: "Focus Sash", estimated: true })
    expect(livePokemon(context, "enemy", "Regieleki").rawStats).toEqual(new Pokemon("Regieleki", { level: 50, nature: "Timid", sps: { hp: 2, spa: 32, spe: 32 } }).rawStats)
    expect(calculateLiveDamage(context, "enemy", "Regieleki", "Pelipper", "Electroweb").max).toBeGreaterThan(0)
    expect(resolveLiveStats(set, summary).label).toContain("Timid (usage 57.3%)")
    expect(resolveLiveStats(set, summary, { nature: "Modest" }).stats.nature).toBe("Modest")
  })
  it("preserves entered stats when estimating, editing, and resetting opposing sets", () => {
    const original = parseTeam("Garchomp\nEVs: 252 Atk / 252 Spe / 4 HP\nIVs: 0 SpA\nJolly Nature\n- Earthquake")[0]
    const usage = normalizeUsage({ moves_list: [["Rock Slide", 70]], abilities_list: [["Rough Skin", 70]], format: "gen9champions", spreads_list: [["Adamant:32/32/0/0/2/0", 50]] })
    const edited = editOpponentSet(applyCommonSet(original, usage), "item", "Choice Scarf")
    expect(restoreKnownSet(edited).stats).toEqual(original.stats)
    const stats = resolveLiveStats(edited, usage)
    expect(stats.stats.evs?.spe).toBe(252)
    expect(stats.stats.sps).toBeUndefined()
    expect(stats.stats.nature).toBe("Jolly")
  })
  it("uses live stat overrides before entered or estimated spreads", () => {
    const set = parseTeam("Garchomp\nEVs: 252 Atk\nAdamant Nature")[0]
    const resolved = resolveLiveStats(set, undefined, { sps: { hp: 32 }, nature: "Bold", ivs: { atk: 0 } })
    expect(resolved.stats.evs).toBeUndefined()
    expect(resolved.stats.sps?.hp).toBe(32)
    expect(resolved.stats.ivs?.atk).toBe(0)
    expect(resolved.estimated).toBe(false)
  })
  it("keeps unknown abilities unknown instead of silently assigning the first species ability", () => {
    const context = battle("Garchomp\n- Earthquake", "Rotom-Wash")
    expect(livePokemon(context, "enemy", "Rotom-Wash").ability).toBeUndefined()
    expect(livePokemon(context, "enemy", "Rotom-Wash").clone().ability).toBeUndefined()
    expect(calculateLiveDamage(context, "own", "Garchomp", "Rotom-Wash", "Earthquake").max).toBeGreaterThan(0)
    context.enemies[0].ability = "Levitate"
    expect(calculateLiveDamage(context, "own", "Garchomp", "Rotom-Wash", "Earthquake").max).toBe(0)
  })
  it("rejects impossible imported investment and levels", () => {
    expect(() => parseTeam("Pikachu\nLevel: 101")).toThrow(/Invalid level/)
    expect(() => parseTeam("Pikachu\nEVs: 253 Atk")).toThrow(/Invalid EV/)
    expect(() => parseTeam("Pikachu\nIVs: 32 Atk")).toThrow(/Invalid IV/)
    expect(() => parseTeam("Pikachu\nSPs: 33 Atk")).toThrow(/Invalid SP/)
  })
})
describe("battle board placement", () => {
  const roster = parseOpponents("Incineroar, Rillaboom, Flutter Mane, Garchomp, Amoonguss, Milotic")
  it("starts unrevealed and supports active-slot swaps with unique membership", () => {
    let layout = emptyLayout(roster)
    layout = placePokemon(layout, "Incineroar", "left").layout
    layout = placePokemon(layout, "Rillaboom", "right").layout
    layout = placePokemon(layout, "Incineroar", "right").layout
    expect(layout.active).toEqual(["Rillaboom", "Incineroar"])
    expect(new Set([...layout.active, ...layout.bench, ...layout.reserve]).size).toBe(6)
  })
  it("enforces four brought members and two backline slots without losing a card", () => {
    let layout = emptyLayout(roster)
    for (const [name, zone] of [
      ["Incineroar", "left"],
      ["Rillaboom", "right"],
      ["Flutter Mane", "bench"],
      ["Garchomp", "bench"]
    ] as const)
      layout = placePokemon(layout, name, zone).layout
    const blocked = placePokemon(layout, "Milotic", "bench")
    expect(blocked.error).toMatch(/two in back/)
    expect(blocked.layout).toEqual(layout)
    const swap = placePokemon(layout, "Garchomp", "left").layout
    expect(swap.active[0]).toBe("Garchomp")
    expect(swap.bench).toContain("Incineroar")
    const toFullBench = placePokemon(layout, "Incineroar", "bench", "Garchomp")
    expect(toFullBench.error).toBe("")
    expect(toFullBench.layout.active[0]).toBe("Garchomp")
    expect(toFullBench.layout.bench).toEqual(["Flutter Mane", "Incineroar"])
  })
  it("removes deleted opponents and returns newly added names to reserve", () => {
    let layout = placePokemon(emptyLayout(roster), "Incineroar", "left").layout
    layout = reconcileLayout(layout, parseOpponents("Garchomp, Rillaboom, Torkoal"))
    expect(layout.active).toEqual([null, null])
    expect(layout.reserve).toEqual(["Garchomp", "Rillaboom", "Torkoal"])
  })
})
describe("live damage and action suggestions", () => {
  it("uses the allied side's screen and includes friendly fire in spread damage", () => {
    const context = battle("Garchomp\n- Earthquake\n\nIncineroar", "Heatran")
    const ally = calculateLiveDamage(context, "own", "Garchomp", "Incineroar", "Earthquake", "own")
    context.field.enemyReflect = true
    expect(calculateLiveDamage(context, "own", "Garchomp", "Incineroar", "Earthquake", "own").max).toBe(ally.max)
    context.field.ownReflect = true
    const guarded = analyzeLiveBattle(context).outgoing.find(row => row.targetSide === "own")
    expect(guarded!.max).toBeLessThan(ally.max)
  })

  it("pairs an ally's Protect with Earthquake even when the opponent has no recorded attack", () => {
    const context = battle("Garchomp\n- Earthquake\n\nIncineroar\n- Protect", "Heatran")
    const plan = analyzeLiveBattle(context).plans[0]
    expect(plan.actions.map(action => action.label)).toEqual(["Earthquake", "Protect"])
    expect(plan.actions[1].reason).toContain("friendly fire")
  })

  it("uses actual HP and reports the full range of legal hit counts", () => {
    const context = battle("Cloyster\n- Icicle Spear", "Garchomp")
    context.enemyState.Garchomp = { ...defaultCombatState(), hp: 50, exactHp: 92 }
    const variable = calculateLiveDamage(context, "own", "Cloyster", "Garchomp", "Icicle Spear")
    expect(variable.targetHp).toBe(92)
    expect(variable.hitCount).toBe("2–5 hits")
    context.team[0].ability = "Skill Link"
    const fixed = calculateLiveDamage(context, "own", "Cloyster", "Garchomp", "Icicle Spear")
    expect(fixed.hitCount).toBe("5 hits")
    expect(fixed.min).toBeGreaterThan(variable.min)
    expect(fixed.max).toBe(variable.max)
  })

  it("uses the Reg M-D Mega Heatran ability and carries Fire Boost into the Mega form", () => {
    const context = battle("Heatran @ Heatranite\nAbility: Flash Fire\n- Heat Wave", "Snorlax\n- Body Slam")
    context.champions = true
    context.ownState.Heatran = { ...defaultCombatState(), megaForm: "Heatran-Mega" }
    expect(livePokemon(context, "own", "Heatran").ability).toBe("Water Compaction")
    const normal = calculateLiveDamage(context, "own", "Heatran", "Snorlax", "Heat Wave")
    context.ownState.Heatran.fireBoost = true
    expect(calculateLiveDamage(context, "own", "Heatran", "Snorlax", "Heat Wave").min).toBeGreaterThan(normal.max)
  })

  it("accounts for opposing Lightning Rod and the format's Rock Slide accuracy", () => {
    const context = battle("Garchomp\n- Rock Slide\n- Thunder Fang", "Gyarados\n- Waterfall\n\nRaichu\nAbility: Lightning Rod")
    context.champions = true
    expect(calculateLiveDamage(context, "own", "Garchomp", "Gyarados", "Rock Slide").accuracy).toBe(95)
    expect(calculateLiveDamage(context, "own", "Garchomp", "Gyarados", "Thunder Fang").note).toBe("Redirected to Raichu")
  })

  it("plans for enemy speed control and rates partner support over damage alone", () => {
    const context = battle("Incineroar\n- Fake Out\n- Flare Blitz\n\nGarchomp\n- Earthquake\n- Dragon Claw", "Hatterene\n- Trick Room\n- Psychic\n\nTorkoal\n- Eruption")
    const advice = analyzeLiveBattle(context)
    expect(advice.opponentPlans.some(plan => plan.actions.some(action => action.label === "Trick Room"))).toBe(true)
    expect(advice.plans.some(plan => plan.actions.some(action => action.label === "Fake Out" && action.target === "Hatterene"))).toBe(true)
  })

  it("recalculates burn, boosts, HP-based Eruption, screens and weather", () => {
    const context = battle("Torkoal\nEVs: 252 SpA\nModest Nature\n- Eruption\n\nGarchomp\n- Earthquake", "Snorlax\n- Body Slam")
    const baseline = calculateLiveDamage(context, "own", "Torkoal", "Snorlax", "Eruption")
    context.ownState["Torkoal"] = { ...defaultCombatState(), hp: 40 }
    expect(calculateLiveDamage(context, "own", "Torkoal", "Snorlax", "Eruption").max).toBeLessThan(baseline.max)
    context.ownState = {}
    context.field.weather = "Sun"
    expect(calculateLiveDamage(context, "own", "Torkoal", "Snorlax", "Eruption").max).toBeGreaterThan(baseline.max)
    context.field.weather = ""
    context.field.enemyScreen = true
    expect(calculateLiveDamage(context, "own", "Torkoal", "Snorlax", "Eruption").max).toBeLessThan(baseline.max)
    const physical = calculateLiveDamage(context, "own", "Garchomp", "Snorlax", "Earthquake")
    context.ownState["Garchomp"] = { ...defaultCombatState(), status: "brn" }
    expect(calculateLiveDamage(context, "own", "Garchomp", "Snorlax", "Earthquake").max).toBeLessThan(physical.max)
    context.ownState["Garchomp"] = { ...defaultCombatState(), boosts: { atk: 2 } }
    expect(calculateLiveDamage(context, "own", "Garchomp", "Snorlax", "Earthquake").max).toBeGreaterThan(physical.max)
  })
  it("calculates spread reduction from actual target count without changing doubles screens", () => {
    const attacker = new Pokemon("Torkoal"),
      defender = new Pokemon("Snorlax"),
      move = new Move("Heat Wave")
    const one = calculate(attacker, defender, move, new Field({ gameType: "Doubles", spreadTargets: 1 })).range()[1]
    const two = calculate(attacker, defender, move, new Field({ gameType: "Doubles", spreadTargets: 2 })).range()[1]
    expect(one).toBeGreaterThan(two)
    expect(new Field({ spreadTargets: 1 }).clone().spreadTargets).toBe(1)
  })
  it("respects partner Armor Tail, Psychic Terrain, and Fake Out's entry-turn restriction", () => {
    const context = battle("Incineroar\n- Fake Out\n- Flare Blitz", "Garchomp\n- Earthquake\n\nFarigiraf\nAbility: Armor Tail\n- Psychic")
    expect(calculateLiveDamage(context, "own", "Incineroar", "Garchomp", "Fake Out").max).toBe(0)
    context.enemy.active[1] = null
    context.field.terrain = "Psychic"
    expect(calculateLiveDamage(context, "own", "Incineroar", "Garchomp", "Fake Out").max).toBe(0)
    context.field.terrain = ""
    expect(calculateLiveDamage(context, "own", "Incineroar", "Garchomp", "Fake Out").max).toBeGreaterThan(0)
    context.ownState["Incineroar"] = { ...defaultCombatState(), fresh: false }
    expect(calculateLiveDamage(context, "own", "Incineroar", "Garchomp", "Fake Out").note).toMatch(/entry turn/)
  })
  it("includes Tera typing and live move locks", () => {
    const context = battle("Garchomp\nTera Type: Fire\n- Tera Blast\n- Earthquake", "Scizor\n- Iron Head")
    const before = calculateLiveDamage(context, "own", "Garchomp", "Scizor", "Tera Blast")
    context.ownState["Garchomp"] = { ...defaultCombatState(), tera: true }
    expect(calculateLiveDamage(context, "own", "Garchomp", "Scizor", "Tera Blast").min).toBeGreaterThan(before.max)
    context.ownState["Garchomp"].lockedMove = "Tera Blast"
    expect(calculateLiveDamage(context, "own", "Garchomp", "Scizor", "Earthquake").note).toMatch(/Locked/)
  })
  it("checks Wide Guard and manually recorded redirection", () => {
    const context = battle("Flutter Mane\n- Dazzling Gleam\n- Moonblast", "Garchomp\n- Earthquake\n\nIndeedee-F\n- Follow Me")
    context.field.enemyWideGuard = true
    expect(calculateLiveDamage(context, "own", "Flutter Mane", "Garchomp", "Dazzling Gleam").max).toBe(0)
    context.field.enemyRedirect = "Indeedee-F"
    expect(calculateLiveDamage(context, "own", "Flutter Mane", "Garchomp", "Moonblast").note).toMatch(/Redirected/)
    expect(calculateLiveDamage(context, "own", "Flutter Mane", "Indeedee-F", "Moonblast").max).toBeGreaterThan(0)
  })
  it("ranks complete two-action plans and never switches both users into one bench member", () => {
    const context = battle("Garchomp\n- Earthquake\n- Dragon Claw\n\nFlutter Mane\n- Moonblast\n- Protect\n\nRillaboom\n- Wood Hammer\n\nIncineroar\n- Flare Blitz", "Milotic\n- Ice Beam\n- Scald\n\nKingambit\n- Kowtow Cleave\n- Iron Head")
    const advice = analyzeLiveBattle(context)
    expect(advice.plans).toHaveLength(3)
    for (const plan of advice.plans) {
      expect(plan.actions).toHaveLength(2)
      expect(plan.actions.some(a => a.actor === "Garchomp")).toBe(true)
      if (plan.actions.every(a => a.kind === "switch")) expect(plan.actions[0].target).not.toBe(plan.actions[1].target)
    }
    expect(advice.outgoing.some(row => row.move === "Earthquake")).toBe(true)
    expect(advice.incoming.some(row => row.move === "Ice Beam")).toBe(true)
  })
  it("does not suggest actions for fainted users or against unrevealed opponents", () => {
    const context = battle("Garchomp\n- Earthquake\n\nFlutter Mane\n- Moonblast", "Milotic\n- Ice Beam")
    context.ownState["Garchomp"] = { ...defaultCombatState(), hp: 0 }
    expect(analyzeLiveBattle(context).plans.every(plan => plan.actions.every(a => a.actor !== "Garchomp"))).toBe(true)
    context.enemy.active = [null, null]
    expect(analyzeLiveBattle(context).plans).toEqual([])
  })
  it("does not invent attacks or suggest defensively safe switches from missing moves", () => {
    const context = battle("Garchomp\n- Dragon Claw\n\nFlutter Mane\n- Moonblast\n\nIncineroar\n- Flare Blitz", "Milotic")
    const advice = analyzeLiveBattle(context)
    expect(advice.incoming).toEqual([])
    expect(advice.warnings.join(" ")).toMatch(/moves unknown/)
    expect(advice.plans.every(plan => plan.actions.every(a => a.kind !== "switch"))).toBe(true)
  })
  it("changes effective Speed for Tailwind, paralysis, and priority moves", () => {
    const context = battle("Rillaboom\n- Grassy Glide", "Garchomp\n- Dragon Claw")
    const before = calculateLiveDamage(context, "own", "Rillaboom", "Garchomp", "Grassy Glide")
    context.field.ownTailwind = true
    context.field.terrain = "Grassy"
    const after = calculateLiveDamage(context, "own", "Rillaboom", "Garchomp", "Grassy Glide")
    expect(after.speed).toBe(before.speed * 2)
    expect(after.priority).toBe(1)
    context.ownState["Rillaboom"] = { ...defaultCombatState(), status: "par" }
    expect(calculateLiveDamage(context, "own", "Rillaboom", "Garchomp", "Grassy Glide").speed).toBe(before.speed)
  })
  it("flags intact Focus Sash and avoids treating its full-HP target as a simple knockout", () => {
    const context = battle("Garchomp\nEVs: 252 Atk\nAdamant Nature\n- Earthquake", "Pikachu @ Focus Sash\n- Thunderbolt")
    const damage = calculateLiveDamage(context, "own", "Garchomp", "Pikachu", "Earthquake")
    expect(damage.max).toBeGreaterThan(damage.targetHp)
    expect(damage.survival).toBe(true)
    expect(damage.note).toMatch(/preserve 1 HP/)
  })
  it("does not recommend switches blocked by a recorded Shadow Tag", () => {
    const context = battle("Garchomp\n- Dragon Claw\n\nIncineroar\n- Flare Blitz\n\nFlutter Mane\n- Moonblast", "Gothitelle\nAbility: Shadow Tag\n- Psychic")
    expect(analyzeLiveBattle(context).plans.every(plan => plan.actions.every(action => action.kind !== "switch"))).toBe(true)
    context.enemy.active = [null, null]
    expect(analyzeLiveBattle(context).plans).toEqual([])
  })
  it("recommends Spore where eligible and respects powder and terrain immunities", () => {
    const context = battle("Amoonguss\n- Spore\n- Pollen Puff", "Garchomp\n- Dragon Claw")
    expect(analyzeLiveBattle(context).plans.some(plan => plan.actions.some(action => action.label === "Spore"))).toBe(true)
    context.field.terrain = "Electric"
    expect(analyzeLiveBattle(context).plans.every(plan => plan.actions.every(action => action.label !== "Spore"))).toBe(true)
    context.field.terrain = ""
    context.enemies[0].item = "Safety Goggles"
    expect(analyzeLiveBattle(context).plans.every(plan => plan.actions.every(action => action.label !== "Spore"))).toBe(true)
  })
  it("includes redirection support when eligible single-target attacks threaten a partner", () => {
    const context = battle("Amoonguss\n- Rage Powder\n\nGarchomp\n- Dragon Claw", "Milotic\n- Ice Beam")
    expect(analyzeLiveBattle(context).plans.some(plan => plan.actions.some(action => action.label === "Rage Powder"))).toBe(true)
  })
  it("tracks consumed items and an explicitly retained paradox boost", () => {
    const context = battle("Flutter Mane @ Booster Energy\nAbility: Protosynthesis\nEVs: 252 SpA\n- Moonblast", "Pikachu @ Focus Sash\n- Thunderbolt")
    const boosted = calculateLiveDamage(context, "own", "Flutter Mane", "Pikachu", "Moonblast")
    context.ownState["Flutter Mane"] = { ...defaultCombatState(), itemGone: true }
    const consumed = calculateLiveDamage(context, "own", "Flutter Mane", "Pikachu", "Moonblast")
    expect(consumed.max).toBeLessThan(boosted.max)
    context.ownState["Flutter Mane"].abilityActive = true
    expect(calculateLiveDamage(context, "own", "Flutter Mane", "Pikachu", "Moonblast").max).toBe(boosted.max)
    context.enemyState["Pikachu"] = { ...defaultCombatState(), itemGone: true }
    expect(calculateLiveDamage(context, "own", "Flutter Mane", "Pikachu", "Moonblast").survival).toBe(false)
  })
})
