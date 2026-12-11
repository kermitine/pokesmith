import { writeFile } from "node:fs/promises"

// Metadata only; images remain on Pokémon Showdown's sprite CDN.
const base = "https://play.pokemonshowdown.com/sprites/"
const index = {}
for (const folder of ["ani", "ani-back"]) {
  const response = await fetch(base + folder + "/")
  if (!response.ok) throw new Error(`Sprite index: HTTP ${response.status}`)
  const html = await response.text()
  const names = [...html.matchAll(/href="(?:[^"/]*\/)?([a-z0-9-]+)\.gif"/gi)].map(match => match[1])
  if (names.length < 500) throw new Error(`Unexpected ${folder} index: ${names.length} sprites`)
  index[folder] = [...new Set(names)].sort()
}
await writeFile(new URL("../src/domain/pokesmith/battle-sprite-index.json", import.meta.url), JSON.stringify(index) + "\n")
console.log(`Indexed ${index.ani.length} front and ${index["ani-back"].length} back animations.`)
