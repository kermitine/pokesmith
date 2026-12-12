import { currentMegaForm, megaAssumption, megaCalculationSet, megaOptions, megaWeather, selectedMegaForm, setMegaForm } from "./mega-evolution"
import { analyzeLiveBattle, calculateLiveDamage, defaultCombatState, defaultLiveField, livePokemon, LiveContext, possibleOpponentMegas, withOpponentMega } from "./live-battle"
import { liveTeamPreview } from "./live-preview"
import { normalizeUsage, parseTeam } from "./team-analysis"

function battle(own: string, enemy: string): LiveContext {
  const team = parseTeam(own),
    enemies = parseTeam(enemy)
  return {
    team,
    enemies,
    own: { active: [team[0].species, team[1]?.species ?? null], bench: team.slice(2, 4).map(set => set.species), reserve: [] },
    enemy: { active: [enemies[0].species, enemies[1]?.species ?? null], bench: [], reserve: [] },
    ownState: {},
    enemyState: {},
    field: defaultLiveField(),
    usage: {}
  }
}

describe("Mega Evolution choices and reversible state", () => {
  it("offers only mapped forms and respects special base-form names", () => {
    expect(megaOptions(parseTeam("Pikachu")[0])).toEqual([])
    expect(megaOptions(parseTeam("Groudon @ Red Orb")[0])).toEqual([])
    expect(megaOptions(parseTeam("Slowbro-Galar")[0])).toEqual([])
    expect(megaOptions(parseTeam("Floette-Eternal")[0])).toEqual([{ species: "Floette-Mega", stone: "Floettite" }])
    expect(megaOptions(parseTeam("Floette")[0])).toEqual([])
  })
  it("selects the held stone's variant and asks for a choice when multiple forms are unknown", () => {
    expect(selectedMegaForm(parseTeam("Charizard @ Charizardite Y")[0], {})).toBe("Charizard-Mega-Y")
    expect(selectedMegaForm(parseTeam("Charizard")[0], {})).toBe("")
    expect(selectedMegaForm(parseTeam("Mewtwo @ Mewtwonite X")[0], {})).toBe("Mewtwo-Mega-X")
    expect(selectedMegaForm(parseTeam("Gengar")[0], {})).toBe("Gengar-Mega")
  })
  it("updates typing and ability while retaining supplied stats, moves, HP, status and boosts", () => {
    const set = parseTeam("Charizard @ Choice Scarf\nAbility: Blaze\nEVs: 252 SpA / 252 Spe / 4 HP\nIVs: 0 Atk\nTimid Nature\n- Heat Wave")[0]
    const before = { Charizard: { ...defaultCombatState(), hp: 45, status: "par" as const, boosts: { spa: 2 }, tera: true } }
    const states = setMegaForm([set], before, "Charizard", "Charizard-Mega-X", defaultCombatState)
    const mega = megaCalculationSet(set, states["Charizard"])
    expect(mega.species).toBe("Charizard-Mega-X")
    expect(mega.types).toEqual(["Fire", "Dragon"])
    expect(mega.ability).toBe("Tough Claws")
    expect(mega.item).toBe("Charizardite X")
    expect(mega.moves).toEqual(set.moves)
    expect(mega.stats).toEqual(set.stats)
    expect(states["Charizard"]).toMatchObject({ hp: 45, status: "par", boosts: { spa: 2 }, tera: false })
    expect(before["Charizard"].tera).toBe(true)
    const reverted = setMegaForm([set], states, "Charizard", "", defaultCombatState)
    expect(megaCalculationSet(set, reverted["Charizard"])).toEqual(set)
    expect(selectedMegaForm(set, reverted["Charizard"])).toBe("Charizard-Mega-X")
  })
  it("allows one selected Mega per side and preserves the other member's battle state", () => {
    const team = parseTeam("Charizard\n\nGengar")
    const first = setMegaForm(team, { Charizard: { ...defaultCombatState(), hp: 70 } }, "Charizard", "Charizard-Mega-Y", defaultCombatState)
    const second = setMegaForm(team, first, "Gengar", "Gengar-Mega", defaultCombatState)
    expect(currentMegaForm(team[0], second["Charizard"])).toBe("")
    expect(second["Charizard"].hp).toBe(70)
    expect(currentMegaForm(team[1], second["Gengar"])).toBe("Gengar-Mega")
  })
  it("ignores incompatible or unsupported forms without altering state", () => {
    const team = parseTeam("Pikachu\n\nCharizard")
    const states = { Pikachu: defaultCombatState() }
    expect(setMegaForm(team, states, "Pikachu", "Gengar-Mega", defaultCombatState)).toBe(states)
    expect(setMegaForm(team, states, "Charizard", "Charizard-Mega-Z", defaultCombatState)).toBe(states)
  })
  it("recognizes imported Mega forms and does not invent a base ability on reversal", () => {
    const set = parseTeam("Charizard-Mega-Y @ Charizardite Y\nAbility: Drought\n- Heat Wave")[0]
    expect(currentMegaForm(set, {})).toBe("Charizard-Mega-Y")
    expect(megaCalculationSet(set, {}).ability).toBe("Drought")
    const base = megaCalculationSet(set, { megaForm: "" })
    expect(base.species).toBe("Charizard")
    expect(base.ability).toBe("")
    expect(base.item).toBe("Charizardite Y")
  })
  it("keeps the Mega stone intact and makes hypothetical item replacements explicit", () => {
    const set = parseTeam("Garchomp @ Choice Scarf")[0]
    const state = { megaForm: "Garchomp-Mega", itemGone: true }
    expect(megaCalculationSet(set, state).item).toBe("Garchompite")
    expect(megaAssumption(set, state)).toMatch(/Garchompite instead of Choice Scarf/)
    expect(megaCalculationSet(set, { ...state, megaForm: "" }).item).toBe("")
    expect(megaAssumption(parseTeam("Garchomp @ Garchompite")[0], state)).toBe("")
  })
})

describe("opponent Mega scenarios in Advice and Preview", () => {
  it("offers compatible forms from entered stones, estimated stones, and unknown items", () => {
    const context = battle("Clodsire", "Charizard @ Charizardite Y\n\nVenusaur @ Leftovers\n\nGyarados @ Gyaradosite\n\nGengar")
    context.enemies[2].estimated = true
    expect(possibleOpponentMegas(context).map(({ form, evidence }) => [form, evidence])).toEqual([
      ["Charizard-Mega-Y", "Entered stone"],
      ["Gyarados-Mega", "Estimated stone"],
      ["Gengar-Mega", "Possible form"]
    ])
    context.enemyState.Gyarados = { ...defaultCombatState(), hp: 0 }
    expect(possibleOpponentMegas(context).map(mega => mega.form)).not.toContain("Gyarados-Mega")
  })

  it("reuses Mega typing, abilities and stats in both tools without setting the recorded form", () => {
    const context = battle(
      "Clodsire\nAbility: Water Absorb\n- Earthquake\n\nTyranitar\n- Rock Slide\n\nBlissey\n- Protect\n\nUmbreon\n- Protect",
      "Gyarados @ Gyaradosite\nAbility: Intimidate\n- Waterfall"
    )
    const mega = possibleOpponentMegas(context)[0]
    const projection = withOpponentMega(context, mega)
    const damage = (value: LiveContext) => analyzeLiveBattle(value).incoming.find(row => row.move === "Waterfall" && row.target === "Clodsire")!.max

    expect(damage(context)).toBe(0)
    expect(damage(projection)).toBeGreaterThan(0)
    expect(liveTeamPreview(context, {}).recommendations.plans[0].covered).toBe(1)
    const preview = liveTeamPreview(projection, {})
    expect(preview.recommendations.plans[0].covered).toBe(0)
    expect(preview.strategy.members[0].set).toMatchObject({ species: "Gyarados-Mega", ability: "Mold Breaker" })
    expect(context.enemyState).toEqual({})
    expect(possibleOpponentMegas(projection)).toEqual([])
  })

  it("projects Mega weather and keeps base-form usage evidence in Preview", () => {
    const context = battle("Garchomp", "Charizard @ Charizardite Y\n- Heat Wave")
    context.enemies[0].estimated = true
    context.usage.Charizard = normalizeUsage({ moves_list: [["Tailwind", "40"]] })
    const projection = withOpponentMega(context, possibleOpponentMegas(context).find(mega => mega.form === "Charizard-Mega-Y")!)
    expect(projection.field.weather).toBe("Sun")
    expect(context.field.weather).toBe("")
    expect(liveTeamPreview(projection, {}).strategy.modes.map(mode => mode.id)).toEqual(expect.arrayContaining(["sun", "tailwind"]))
  })
})

describe("Mega forms in live damage, speed and action calculations", () => {
  it("uses Mega Garchomp's actual stats and loses the estimated Choice Scarf speed boost", () => {
    const context = battle("Garchomp @ Choice Scarf\nAbility: Rough Skin\nEVs: 252 Atk / 252 Spe / 4 HP\nJolly Nature\n- Dragon Claw", "Snorlax\n- Body Slam")
    const before = calculateLiveDamage(context, "own", "Garchomp", "Snorlax", "Dragon Claw")
    context.ownState = setMegaForm(context.team, context.ownState, "Garchomp", "Garchomp-Mega", defaultCombatState)
    const after = calculateLiveDamage(context, "own", "Garchomp", "Snorlax", "Dragon Claw")
    const mega = livePokemon(context, "own", "Garchomp")
    expect(mega.name).toBe("Garchomp-Mega")
    expect(mega.ability).toBe("Sand Force")
    expect(mega.item).toBe("Garchompite")
    expect(mega.rawStats.atk).toBeGreaterThan(livePokemon({ ...context, ownState: {} }, "own", "Garchomp").rawStats.atk)
    expect(after.max).toBeGreaterThan(before.max)
    expect(after.speed).toBe(mega.rawStats.spe)
    expect(after.speed).toBeLessThan(before.speed)
    expect(context.own.active[0]).toBe("Garchomp")
  })
  it("recalculates the opponent's defensive typing when Gyarados becomes Water/Dark", () => {
    const context = battle("Garchomp\n- Earthquake", "Gyarados\nAbility: Intimidate\n- Waterfall")
    expect(calculateLiveDamage(context, "own", "Garchomp", "Gyarados", "Earthquake").max).toBe(0)
    context.enemyState = setMegaForm(context.enemies, context.enemyState, "Gyarados", "Gyarados-Mega", defaultCombatState)
    expect(calculateLiveDamage(context, "own", "Garchomp", "Gyarados", "Earthquake").max).toBeGreaterThan(0)
    expect(livePokemon(context, "enemy", "Gyarados").ability).toBe("Mold Breaker")
  })
  it("uses Mega Venusaur's Thick Fat and boosted defenses on incoming attacks", () => {
    const context = battle("Arcanine\n- Flare Blitz", "Venusaur\nAbility: Chlorophyll\n- Energy Ball")
    const before = calculateLiveDamage(context, "own", "Arcanine", "Venusaur", "Flare Blitz")
    context.enemyState = setMegaForm(context.enemies, context.enemyState, "Venusaur", "Venusaur-Mega", defaultCombatState)
    const after = calculateLiveDamage(context, "own", "Arcanine", "Venusaur", "Flare Blitz")
    expect(after.max).toBeLessThan(before.min)
  })
  it("uses Mega Kangaskhan's Parental Bond rather than its base ability", () => {
    const context = battle("Kangaskhan\nAbility: Scrappy\n- Double-Edge", "Snorlax\n- Body Slam")
    const before = calculateLiveDamage(context, "own", "Kangaskhan", "Snorlax", "Double-Edge")
    context.ownState = setMegaForm(context.team, context.ownState, "Kangaskhan", "Kangaskhan-Mega", defaultCombatState)
    expect(livePokemon(context, "own", "Kangaskhan").ability).toBe("Parental Bond")
    expect(calculateLiveDamage(context, "own", "Kangaskhan", "Snorlax", "Double-Edge").min).toBeGreaterThan(before.max)
  })
  it("uses Mega Gengar's Shadow Tag when considering bench switches", () => {
    const context = battle("Garchomp\n- Dragon Claw\n\nIncineroar\n- Flare Blitz\n\nRillaboom\n- Wood Hammer", "Gengar\nAbility: Cursed Body\n- Shadow Ball")
    context.enemyState = setMegaForm(context.enemies, context.enemyState, "Gengar", "Gengar-Mega", defaultCombatState)
    const advice = analyzeLiveBattle(context)
    expect(advice.plans.length).toBeGreaterThan(0)
    expect(advice.plans.every(plan => plan.actions.every(action => action.kind !== "switch"))).toBe(true)
    expect(advice.warnings.join(" ")).toMatch(/Gengar-Mega with Shadow Tag/)
  })
  it("uses a Mega partner's Lightning Rod immunity and ability in live calculations", () => {
    const context = battle("Pikachu\n- Thunderbolt", "Sceptile\nAbility: Overgrow\n- Dragon Pulse")
    const before = calculateLiveDamage(context, "own", "Pikachu", "Sceptile", "Thunderbolt")
    context.enemyState = setMegaForm(context.enemies, context.enemyState, "Sceptile", "Sceptile-Mega", defaultCombatState)
    expect(before.max).toBeGreaterThan(0)
    expect(calculateLiveDamage(context, "own", "Pikachu", "Sceptile", "Thunderbolt").max).toBe(0)
  })
  it("preserves a selected Mega when it switches out and does not combine it with Tera", () => {
    const context = battle("Gyarados\nTera Type: Flying\n- Waterfall", "Snorlax\n- Body Slam")
    context.ownState = { Gyarados: { ...defaultCombatState(), megaForm: "Gyarados-Mega", tera: true } }
    expect(livePokemon(context, "own", "Gyarados").teraType).toBeUndefined()
    context.own.active = [null, null]
    context.own.bench = ["Gyarados"]
    expect(livePokemon(context, "own", "Gyarados").name).toBe("Gyarados-Mega")
  })
  it("retains the base usage spread and original moves when previewing a Mega", () => {
    const context = battle("Garchomp\n- Dragon Claw", "Gengar\n- Shadow Ball")
    context.usage["Gengar"] = {
      moves: [],
      items: [],
      abilities: [],
      format: "gen9champions",
      month: "2026-11",
      rating: "1630",
      spreads: [{ nature: "Timid", investment: { hp: 2, atk: 0, def: 0, spa: 32, spd: 0, spe: 32 }, system: "sp", percent: 25 }]
    }
    context.enemyState = setMegaForm(context.enemies, context.enemyState, "Gengar", "Gengar-Mega", defaultCombatState)
    const mega = livePokemon(context, "enemy", "Gengar")
    expect(mega.nature).toBe("Timid")
    expect(mega.sps.spa).toBe(32)
    expect(analyzeLiveBattle(context).incoming.every(row => row.move === "Shadow Ball")).toBe(true)
  })
  it("identifies Mega weather abilities for the live field controls", () => {
    expect(megaWeather(megaCalculationSet(parseTeam("Charizard")[0], { megaForm: "Charizard-Mega-Y" }).ability)).toBe("Sun")
    expect(megaWeather(megaCalculationSet(parseTeam("Abomasnow")[0], { megaForm: "Abomasnow-Mega" }).ability)).toBe("Snow")
    expect(megaWeather("Tough Claws")).toBe("")
  })
})
