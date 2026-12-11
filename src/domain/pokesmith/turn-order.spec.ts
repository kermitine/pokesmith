import { defaultCombatState, defaultLiveField, LiveContext, calculateLiveDamage } from "./live-battle"
import { parseTeam } from "./team-analysis"
import { estimateTurnOrder } from "./turn-order"

function battle(own = "Garchomp\nEVs: 252 Spe\nJolly Nature\n- Earthquake\n- Protect", enemy = "Torkoal\nEVs: 252 HP\nIVs: 0 Spe\nQuiet Nature\n- Eruption\n- Trick Room\n- Protect"): LiveContext {
  const team = parseTeam(own),
    enemies = parseTeam(enemy)
  return {
    team,
    enemies,
    own: { active: [team[0].species, team[1]?.species ?? null], bench: [], reserve: [] },
    enemy: { active: [enemies[0].species, enemies[1]?.species ?? null], bench: [], reserve: [] },
    ownState: {},
    enemyState: {},
    field: defaultLiveField(),
    usage: {}
  }
}
const names = (context: LiveContext, choices = {}) => estimateTurnOrder(context, choices).map(entry => entry.species)

describe("estimated live turn order", () => {
  it("orders all four active slots by calculated Speed and excludes the bench", () => {
    const context = battle("Garchomp\nEVs: 252 Spe\nJolly Nature\n\nPikachu\n\nSnorlax", "Torkoal\n\nDragapult")
    expect(names(context)).toEqual(["Garchomp", "Dragapult", "Pikachu", "Torkoal"])
    expect(estimateTurnOrder(context)[0].speed).toBe(169)
  })
  it("doubles the correct side's Speed for Tailwind, including simultaneous Tailwinds", () => {
    const context = battle("Pikachu", "Garchomp")
    expect(names(context)).toEqual(["Garchomp", "Pikachu"])
    context.field.ownTailwind = true
    expect(names(context)).toEqual(["Pikachu", "Garchomp"])
    expect(estimateTurnOrder(context)[0].speed).toBe(220)
    context.field.enemyTailwind = true
    expect(names(context)).toEqual(["Garchomp", "Pikachu"])
  })
  it("reverses Speed within a bracket under Trick Room, while preserving priority", () => {
    const context = battle()
    context.field.room = true
    expect(names(context)).toEqual(["Torkoal", "Garchomp"])
    expect(names(context, { "own:Garchomp": "Protect" })).toEqual(["Garchomp", "Torkoal"])
    expect(names(context, { "enemy:Torkoal": "Trick Room" })).toEqual(["Garchomp", "Torkoal"])
  })
  it("does not activate pending Trick Room or Tailwind moves", () => {
    const context = battle("Tornadus\nAbility: Prankster\n- Tailwind", "Torkoal\n- Trick Room")
    const entries = estimateTurnOrder(context, { "own:Tornadus": "Tailwind", "enemy:Torkoal": "Trick Room" })
    expect(entries.map(p => p.priority)).toEqual([1, -7])
    expect(entries[0].speed).toBe(131)
    expect(context.field.room).toBe(false)
    expect(context.field.ownTailwind).toBe(false)
  })
  it("groups Speed ties with the same rank in normal and reversed order", () => {
    const context = battle("Pikachu", "Pikachu")
    for (const room of [false, true]) {
      context.field.room = room
      expect(estimateTurnOrder(context).map(p => [p.rank, p.tied])).toEqual([
        [1, true],
        [1, true]
      ])
    }
  })
  it("keeps priority brackets separate even at identical Speed", () => {
    const context = battle("Pikachu\n- Quick Attack", "Pikachu\n- Thunderbolt")
    expect(estimateTurnOrder(context, { "own:Pikachu": "Quick Attack" }).map(p => [p.rank, p.tied])).toEqual([
      [1, false],
      [2, false]
    ])
  })
  it("combines stat stages, paralysis, and Tailwind", () => {
    const context = battle()
    context.ownState.Garchomp = { ...defaultCombatState(), status: "par", boosts: { spe: 1 } }
    expect(estimateTurnOrder(context)[0].speed).toBe(126)
    context.field.ownTailwind = true
    expect(estimateTurnOrder(context)[0].speed).toBe(253)
  })
  it("uses Choice Scarf until the item is marked gone", () => {
    const context = battle("Garchomp @ Choice Scarf", "Torkoal")
    expect(estimateTurnOrder(context)[0].speed).toBe(183)
    context.ownState.Garchomp = { ...defaultCombatState(), itemGone: true }
    expect(estimateTurnOrder(context)[0].speed).toBe(122)
  })
  it("uses weather abilities and suppresses weather under active Air Lock", () => {
    const context = battle("Venusaur\nAbility: Chlorophyll", "Rayquaza\nAbility: Air Lock")
    context.field.weather = "Sun"
    expect(estimateTurnOrder(context).find(p => p.species === "Venusaur")!.speed).toBe(100)
    context.enemy.active = [null, null]
    expect(estimateTurnOrder(context)[0].speed).toBe(200)
  })
  it("uses a Mega form's Speed without losing the stable card identity", () => {
    const context = battle("Lopunny @ Lopunnite", "Garchomp")
    expect(estimateTurnOrder(context).find(p => p.species === "Lopunny")!.speed).toBe(125)
    context.ownState.Lopunny = { ...defaultCombatState(), megaForm: "Lopunny-Mega" }
    expect(estimateTurnOrder(context)[0]).toMatchObject({ species: "Lopunny", displayName: "Lopunny-Mega", speed: 155 })
  })
  it("applies Prankster only to status moves, including negative base priority", () => {
    const context = battle("Whimsicott\nAbility: Prankster\n- Tailwind\n- Moonblast\n- Trick Room", "Torkoal")
    for (const [move, priority] of [
      ["Tailwind", 1],
      ["Moonblast", 0],
      ["Trick Room", -6]
    ] as const) {
      expect(estimateTurnOrder(context, { "own:Whimsicott": move }).find(p => p.side === "own")!.priority).toBe(priority)
    }
  })
  it("uses Gale Wings only for Flying moves at full HP, consistently with damage rows", () => {
    const context = battle("Talonflame\nAbility: Gale Wings\n- Brave Bird\n- Flare Blitz", "Torkoal")
    const choices = { "own:Talonflame": "Brave Bird" }
    expect(estimateTurnOrder(context, choices)[0].priority).toBe(1)
    expect(calculateLiveDamage(context, "own", "Talonflame", "Torkoal", "Brave Bird").priority).toBe(1)
    context.ownState.Talonflame = { ...defaultCombatState(), hp: 99 }
    expect(estimateTurnOrder(context, choices)[0].priority).toBe(0)
    expect(estimateTurnOrder(context, { "own:Talonflame": "Flare Blitz" })[0].priority).toBe(0)
  })
  it("uses Triage's heal flag, including Wish but excluding Pollen Puff", () => {
    const context = battle("Comfey\nAbility: Triage\n- Draining Kiss\n- Floral Healing\n- Wish\n- Pollen Puff", "Torkoal")
    for (const move of ["Draining Kiss", "Floral Healing", "Wish"]) expect(estimateTurnOrder(context, { "own:Comfey": move })[0].priority).toBe(3)
    expect(estimateTurnOrder(context, { "own:Comfey": "Pollen Puff" })[0].priority).toBe(0)
  })
  it("requires Grassy Terrain and groundedness for Grassy Glide priority", () => {
    const context = battle("Rillaboom @ Air Balloon\n- Grassy Glide", "Torkoal")
    const priority = () => estimateTurnOrder(context, { "own:Rillaboom": "Grassy Glide" }).find(p => p.side === "own")!.priority
    expect(priority()).toBe(0)
    context.field.terrain = "Grassy"
    expect(priority()).toBe(0)
    context.ownState.Rillaboom = { ...defaultCombatState(), itemGone: true }
    expect(priority()).toBe(1)
  })
  it("places Lagging Tail after regular moves within the same bracket under either field", () => {
    const context = battle("Garchomp @ Lagging Tail\n- Protect", "Torkoal")
    for (const room of [false, true]) {
      context.field.room = room
      expect(names(context)).toEqual(["Torkoal", "Garchomp"])
      expect(names(context, { "own:Garchomp": "Protect" })).toEqual(["Garchomp", "Torkoal"])
    }
  })
  it("uses common SP spreads, then manual stats in preference to guesses", () => {
    const context = battle("Torkoal", "Garchomp")
    context.usage.Garchomp = { moves: [], abilities: [], items: [], month: "2026-11", format: "champions", rating: "1500", spreads: [{ nature: "Jolly", investment: { hp: 0, atk: 0, def: 0, spa: 0, spd: 0, spe: 32 }, percent: 60, system: "sp" }] }
    expect(estimateTurnOrder(context)[0]).toMatchObject({ speed: 169, estimated: true, source: expect.stringContaining("Common SP spread") })
    context.enemyState.Garchomp = { ...defaultCombatState(), stats: { evs: {}, ivs: { spe: 0 }, nature: "Brave" } }
    expect(estimateTurnOrder(context)[0]).toMatchObject({ speed: 96, estimated: false, source: expect.stringContaining("Entered EV spread") })
  })
  it("labels baseline estimates, ignores stale/unknown move choices, and removes fainted members", () => {
    const context = battle("Pikachu", "Torkoal")
    expect(estimateTurnOrder(context, { "own:Pikachu": "Fake Out" })[0]).toMatchObject({ estimated: true, move: "", priority: 0 })
    context.ownState.Pikachu = { ...defaultCombatState(), hp: 0 }
    expect(names(context)).toEqual(["Torkoal"])
  })
  it("flags conditional early actions rather than assuming random activation", () => {
    const context = battle("Pikachu @ Quick Claw", "Torkoal")
    expect(estimateTurnOrder(context)[0].notes).toContain("Conditional early-action effect may change this order; activation is not assumed.")
  })
})
