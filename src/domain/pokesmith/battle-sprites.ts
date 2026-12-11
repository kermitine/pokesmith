import index from "./battle-sprite-index.json"

const id = (name: string) =>
  name
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "")
const front = new Map(index.ani.map(name => [id(name), name]))
const back = new Map(index["ani-back"].map(name => [id(name), name]))

export function battleSpriteSources(name: string, backView = false, animated = true): string[] {
  const still = `assets/sprites/pokemon-home/${encodeURIComponent(name === "Type: Null" ? "Type-Null" : name)}.webp`
  if (!animated) return [still]
  const key = id(name)
  const sources: string[] = []
  if (backView && back.has(key)) sources.push(`https://play.pokemonshowdown.com/sprites/ani-back/${back.get(key)}.gif`)
  if (front.has(key)) sources.push(`https://play.pokemonshowdown.com/sprites/ani/${front.get(key)}.gif`)
  return [...sources, still]
}
