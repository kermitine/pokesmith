import index from "./battle-sprite-index.json"

const id = (name: string) =>
  name
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "")
const front = new Map(index.ani.map(name => [id(name), name]))
const back = new Map(index["ani-back"].map(name => [id(name), name]))
const spriteHost = "https://play.pokemonshowdown.com/sprites"

export function homeSpriteSource(name: string): string {
  const filename = name === "Type: Null" ? "Type-Null" : name.normalize("NFC")
  return `assets/sprites/pokemon-home/${encodeURIComponent(filename)}.webp`
}

export function battleSpriteSources(name: string, backView = false, animated = true, shiny = false): string[] {
  const still = homeSpriteSource(name)
  if (!animated && !shiny) return [still]
  const key = id(name)
  const frontName = front.get(key)
  const backName = back.get(key)
  const sources: string[] = []
  if (shiny) {
    const [species, ...form] = name.split("-")
    const shinyName = frontName ?? backName ?? (form.length ? `${id(species)}-${id(form.join(""))}` : key)
    if (animated && backView && backName) sources.push(`${spriteHost}/ani-back-shiny/${backName}.gif`)
    if (animated && frontName) sources.push(`${spriteHost}/ani-shiny/${frontName}.gif`)
    sources.push(`${spriteHost}/home-shiny/${shinyName}.png`, `${spriteHost}/dex-shiny/${shinyName}.png`, `${spriteHost}/gen5-shiny/${shinyName}.png`)
  }
  if (animated && backView && backName) sources.push(`${spriteHost}/ani-back/${backName}.gif`)
  if (animated && frontName) sources.push(`${spriteHost}/ani/${frontName}.gif`)
  return [...sources, still]
}
