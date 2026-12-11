import { battleSpriteSources } from "./battle-sprites"

describe("battle sprite asset selection", () => {
  it("uses front renders for the opponent and back renders for your side", () => {
    expect(battleSpriteSources("Garchomp")[0]).toBe("https://play.pokemonshowdown.com/sprites/ani/garchomp.gif")
    expect(battleSpriteSources("Garchomp", true).slice(0, 2)).toEqual(["https://play.pokemonshowdown.com/sprites/ani-back/garchomp.gif", "https://play.pokemonshowdown.com/sprites/ani/garchomp.gif"])
  })
  it("resolves Mega and multi-word forms using the real asset index", () => {
    expect(battleSpriteSources("Charizard-Mega-Y")[0]).toContain("/charizard-megay.gif")
    expect(battleSpriteSources("Urshifu-Rapid-Strike")[0]).toContain("/urshifu-rapidstrike.gif")
    expect(battleSpriteSources("Ho-Oh")[0]).toContain("/hooh.gif")
    expect(battleSpriteSources("Ting-Lu")[0]).toContain("/tinglu.gif")
  })
  it("keeps a matching local form image after the network fallbacks", () => {
    expect(battleSpriteSources("Charizard-Mega-Y", true).at(-1)).toBe("assets/sprites/pokemon-home/Charizard-Mega-Y.webp")
    expect(battleSpriteSources("Type: Null", false, false)).toEqual(["assets/sprites/pokemon-home/Type-Null.webp"])
  })
  it("does not request unavailable animations or animations when motion is disabled", () => {
    expect(battleSpriteSources("Unknown Form")).toEqual(["assets/sprites/pokemon-home/Unknown%20Form.webp"])
    expect(battleSpriteSources("Garchomp", true, false)).toEqual(["assets/sprites/pokemon-home/Garchomp.webp"])
  })
})
