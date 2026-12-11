import { analyzeTeamStrategy, hasRole } from "./team-strategy"
import { recommendBring } from "./bring-plan"
import { EXAMPLE_TEAM, normalizeUsage, parseOpponents, parseTeam } from "./team-analysis"
import { applyCommonSet, editOpponentSet } from "./opponent-scout"

describe("opponent strategy evidence", () => {
  it("recognizes Trick Room setters, slow payoffs, and their redirection partner", () => {
    const report = analyzeTeamStrategy(parseTeam("Hatterene\n- Trick Room\n- Psychic\n\nTorkoal\n- Eruption\n\nIndeedee-F\n- Follow Me"))
    expect(hasRole(report.members[0], "trick-room")).toBe(true)
    expect(hasRole(report.members[1], "slow-attacker")).toBe(true)
    expect(hasRole(report.members[2], "redirection")).toBe(true)
    expect(report.modes.find(m => m.id === "trick-room")?.plan).toContain("Torkoal")
    expect(report.modes[0].evidence.join(" ")).toContain("Trick Room · entered")
  })
  it("keeps Tailwind and Trick Room as separate possible modes", () => {
    const report = analyzeTeamStrategy(parseTeam("Whimsicott\n- Tailwind\n\nFarigiraf\n- Trick Room\n\nUrsaluna\n- Facade"))
    expect(report.modes.map(m => m.id)).toEqual(expect.arrayContaining(["trick-room", "tailwind"]))
  })
  it("surfaces a common Trick Room alternative outside the generated four without inventing a fifth move", () => {
    const usage = normalizeUsage({
      moves_list: [
        ["Psychic", 80],
        ["Dazzling Gleam", 60],
        ["Protect", 50],
        ["Helping Hand", 40],
        ["Trick Room", 32]
      ]
    })
    const enemy = applyCommonSet(parseOpponents("Indeedee-F")[0], usage)
    const report = analyzeTeamStrategy([enemy], { "Indeedee-F": usage })
    expect(enemy.moves).not.toContain("Trick Room")
    expect(report.modes[0].source).toBe("Common alternative")
    expect(report.modes[0].evidence.join(" ")).toContain("32.0%")
    expect(report.members[0].set.moves).toHaveLength(4)
  })
  it("does not introduce unentered alternatives into authoritative supplied moves", () => {
    const usage = normalizeUsage({ moves_list: [["Trick Room", 90]] })
    const report = analyzeTeamStrategy(parseTeam("Indeedee-F\n- Psychic"), { "Indeedee-F": usage })
    expect(hasRole(report.members[0], "trick-room")).toBe(false)
  })
  it("ignores rare or unsupported usage alternatives", () => {
    const report = analyzeTeamStrategy(parseOpponents("Indeedee-F"), {
      "Indeedee-F": normalizeUsage({
        moves_list: [
          ["Trick Room", 9.9],
          ["Invented Move", 90]
        ]
      })
    })
    expect(report.modes).toEqual([])
    expect(report.unknownMoves).toEqual(["Indeedee-F"])
  })
  it("keeps entered moves labeled entered when only other fields were estimated", () => {
    const summary = normalizeUsage({ abilities_list: [["Armor Tail", 90]] })
    const enemy = applyCommonSet(parseTeam("Farigiraf\n- Trick Room")[0], summary)
    const report = analyzeTeamStrategy([enemy])
    expect(report.modes[0].source).toBe("Set-supported idea")
    expect(report.members[0].roles.find(r => r.id === "priority-block")?.evidence[0].source).toBe("estimated")
  })
  it("finds weather abilities, terrain, spread pressure, pivots, and stat-drop punishment", () => {
    const report = analyzeTeamStrategy(
      parseTeam("Pelipper\nAbility: Drizzle\n- Hurricane\n- Tailwind\n\nKingdra\nAbility: Swift Swim\n- Muddy Water\n\nRillaboom\nAbility: Grassy Surge\n- Fake Out\n- U-turn\n\nMilotic\nAbility: Competitive\n- Icy Wind")
    )
    expect(report.modes.find(m => m.id === "rain")?.members).toEqual([0, 1])
    expect(hasRole(report.members[1], "spread")).toBe(true)
    expect(hasRole(report.members[2], "terrain")).toBe(true)
    expect(hasRole(report.members[2], "pivot")).toBe(true)
    expect(hasRole(report.members[3], "stat-punish")).toBe(true)
  })
  it("connects setup to a different redirection partner", () => {
    const report = analyzeTeamStrategy(parseTeam("Volcarona\n- Quiver Dance\n- Heat Wave\n\nAmoonguss\n- Rage Powder\n- Spore"))
    expect(report.modes.find(m => m.id === "setup-0")?.plan).toContain("Amoonguss")
    expect(report.modes.find(m => m.id === "setup-0")?.members).toEqual([0, 1])
  })
  it("requires Commander or an explicitly uncertain ability for the Dondozo pairing", () => {
    const team = parseTeam("Dondozo\n- Wave Crash\n\nTatsugiri\nAbility: Storm Drain\n- Draco Meteor")
    expect(analyzeTeamStrategy(team).modes.some(m => m.id === "commander")).toBe(false)
    team[1].ability = ""
    expect(analyzeTeamStrategy(team).modes.find(m => m.id === "commander")?.source).toBe("Species pairing only")
    team[1].ability = "Commander"
    expect(analyzeTeamStrategy(team).modes.find(m => m.id === "commander")?.source).toBe("Set-supported idea")
  })
  it("does not call a familiar species a setter without move evidence", () => {
    const report = analyzeTeamStrategy(parseOpponents("Cresselia, Tornadus, Amoonguss"))
    expect(report.modes).toEqual([])
    expect(report.members.every(m => m.roles.length === 0)).toBe(true)
  })
  it("updates strategy after a manual move edit and suppresses old usage alternatives", () => {
    const summary = normalizeUsage({
      moves_list: [
        ["Trick Room", 60],
        ["Psychic", 40]
      ]
    })
    const enemy = applyCommonSet(parseOpponents("Farigiraf")[0], summary)
    const edited = editOpponentSet(enemy, "moves", "Psychic, Protect")
    expect(analyzeTeamStrategy([edited], { Farigiraf: summary }).modes.some(m => m.id === "trick-room")).toBe(false)
  })
})

describe("lead and bring-four recommendations", () => {
  const team = parseTeam(EXAMPLE_TEAM)
  const foes = parseTeam("Garchomp\n- Earthquake\n- Rock Slide\n\nMilotic\nAbility: Competitive\n- Scald\n- Ice Beam\n\nFarigiraf\nAbility: Armor Tail\n- Trick Room\n- Psychic\n\nUrsaluna\n- Facade\n- Headlong Rush")
  it("evaluates every legal lead pair and back pair from six and returns three distinct openings", () => {
    const report = recommendBring(team, foes)
    expect(report.evaluated).toBe(90)
    expect(report.plans).toHaveLength(3)
    expect(new Set(report.plans.map(p => p.leads.join(","))).size).toBe(3)
    for (const plan of report.plans) {
      expect(plan.leads).toHaveLength(2)
      expect(plan.back).toHaveLength(2)
      expect(new Set([...plan.leads, ...plan.back]).size).toBe(4)
      expect(plan.omitted).toHaveLength(2)
      expect(Number.isFinite(plan.score)).toBe(true)
      expect(plan.reasons.length).toBeGreaterThan(1)
      expect(plan.opening.length).toBeGreaterThan(0)
      expect(plan.contributions.map(c => c.index).sort()).toEqual([...plan.leads, ...plan.back].sort())
    }
  })
  it("keeps excluded members out and evaluates six openings for exactly four available slots", () => {
    const report = recommendBring(team, foes, { excluded: [0, 4] })
    expect(report.evaluated).toBe(6)
    expect(report.plans.every(p => [...p.leads, ...p.back].every(i => i !== 0 && i !== 4))).toBe(true)
  })
  it("does not present an incomplete roster or nonattacking team as a legal recommendation", () => {
    expect(recommendBring(team.slice(0, 3), foes).plans).toEqual([])
    expect(recommendBring(team, []).plans).toEqual([])
    expect(recommendBring(parseOpponents("Incineroar, Rillaboom, Garchomp, Milotic"), foes).plans).toEqual([])
    expect(recommendBring(parseTeam("Incineroar\n- Protect\n\nRillaboom\n- Protect\n\nGarchomp\n- Protect\n\nMilotic\n- Protect"), foes).plans).toEqual([])
  })
  it("keeps unknown incoming moves unknown and explains the limitation", () => {
    const report = recommendBring(team, parseOpponents("Garchomp, Milotic"))
    expect(report.plans).toHaveLength(3)
    expect(report.warnings.join(" ")).toMatch(/Unknown attacks receive no defensive safety credit/)
    expect(report.plans[0].cautions.join(" ")).toMatch(/unknown does not mean safe/)
  })
  it("flags their live Trick Room, priority protection, and Intimidate punishers", () => {
    const plan = recommendBring(team, foes, { excluded: [1, 3] }).plans[0]
    expect(plan.cautions.join(" ")).toMatch(/Trick Room mode remains live/)
    expect(plan.cautions.join(" ")).toMatch(/priority protection/)
    expect(plan.cautions.join(" ")).toMatch(/Milotic/)
  })
  it("rewards and explains Imprison plus Trick Room on one lead, not split across two members", () => {
    const ours = parseTeam("Farigiraf\n- Imprison\n- Trick Room\n- Psychic\n\nRillaboom\n- Wood Hammer\n\nFlutter Mane\n- Moonblast\n\nUrshifu-Rapid-Strike\n- Surging Strikes")
    const report = recommendBring(ours, foes)
    expect(report.plans[0].leads).toContain(0)
    expect(report.plans[0].opening.join(" ")).toMatch(/Imprison \+ Trick Room/)
    const split = parseTeam("Farigiraf\n- Imprison\n- Psychic\n\nCresselia\n- Trick Room\n- Psychic\n\nFlutter Mane\n- Moonblast\n\nUrshifu-Rapid-Strike\n- Surging Strikes")
    expect(recommendBring(split, foes).plans.every(p => !p.opening.some(s => s.startsWith("Imprison +")))).toBe(true)
  })
  it("warns about setup without anti-setup tools and preserves an answer when present", () => {
    const setup = parseTeam("Dondozo\n- Wave Crash\n\nTatsugiri\nAbility: Commander\n- Draco Meteor")
    expect(recommendBring(team, setup).plans[0].cautions.join(" ")).toMatch(/no identified stat-reset/)
    const ours = parseTeam("Milotic\n- Haze\n- Scald\n\nRillaboom\n- Wood Hammer\n\nFlutter Mane\n- Moonblast\n\nUrshifu-Rapid-Strike\n- Surging Strikes")
    expect(recommendBring(ours, setup).plans[0].reasons.join(" ")).toMatch(/anti-setup tool/)
  })
  it("does not suggest Fake Out as an opening tool into a fully Ghost roster", () => {
    const ghosts = parseTeam("Gengar\n- Shadow Ball\n\nFlutter Mane\n- Shadow Ball")
    const report = recommendBring(team.slice(0, 4), ghosts)
    expect(report.plans.every(p => !p.opening.some(s => s.includes("offers conditional Fake Out")))).toBe(true)
  })
  it("checks its own Psychic Terrain setter before recommending Fake Out", () => {
    const ours = parseTeam("Incineroar\n- Fake Out\n- Flare Blitz\n\nIndeedee-F\nAbility: Psychic Surge\n- Follow Me\n- Psychic\n\nExeggutor\n- Protect\n\nMalamar\n- Protect")
    const report = recommendBring(ours, parseTeam("Amoonguss\n- Spore\n- Pollen Puff"))
    expect(report.plans[0].leads).toEqual([0, 1])
    expect(report.plans[0].opening.join(" ")).not.toContain("offers conditional Fake Out")
  })
  it("reflects Tera and weather options in coverage and reports the assumption", () => {
    const ours = parseTeam("Garchomp\nTera Type: Fire\n- Tera Blast\n\nIncineroar\n- Knock Off\n\nRillaboom\n- Wood Hammer\n\nUrshifu-Rapid-Strike\n- Close Combat")
    const enemies = parseOpponents("Scizor")
    expect(recommendBring(ours, enemies).plans[0].covered).toBe(0)
    const preview = recommendBring(ours, enemies, { teraIndex: 0 })
    expect(preview.plans[0].covered).toBe(1)
    expect(preview.warnings.join(" ")).toContain("Garchomp")
    const weather = parseTeam("Pelipper\n- Weather Ball\n\nIncineroar\n- Knock Off\n\nRillaboom\n- Wood Hammer\n\nUrshifu-Rapid-Strike\n- Close Combat")
    expect(recommendBring(weather, parseOpponents("Heatran"), { weather: "Rain" }).plans[0].covered).toBe(1)
  })
  it("is deterministic and does not mutate imported teams", () => {
    const before = JSON.stringify([team, foes])
    expect(recommendBring(team, foes)).toEqual(recommendBring(team, foes))
    expect(JSON.stringify([team, foes])).toBe(before)
  })
})
