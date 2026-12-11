import { getItemData, ITEM_DETAILS, ItemData } from "@data/item-data"
import { getPokemonData } from "@data/pokemon-data"
import { getBaseName, isMega } from "@multicalc/model/mega-stone"
import { TeamSet } from "./team-analysis"
import type { PokemonType } from "@multicalc/types"

export interface MegaOption {
  species: string
  stone: string
}
export interface MegaState {
  megaForm?: string
  megaChoice?: string
  itemGone?: boolean
  tera?: boolean
}

const optionsByBase = new Map<string, MegaOption[]>()
for (const item of Object.values(ITEM_DETAILS) as ItemData[]) {
  for (const [base, species] of Object.entries(item.megaStone ?? {})) {
    if (!getPokemonData(base) || !getPokemonData(species)) continue
    const options = optionsByBase.get(base) ?? []
    if (!options.some(option => option.species === species)) options.push({ species, stone: item.name })
    optionsByBase.set(base, options)
  }
}

/** Options come from explicit stone mappings; regional and special forms stay distinct. */
export function megaOptions(set: TeamSet): MegaOption[] {
  return optionsByBase.get(isMega(set.species) ? getBaseName(set.species) : set.species) ?? []
}

export function currentMegaForm(set: TeamSet, state: MegaState): string {
  const form = state.megaForm ?? (isMega(set.species) ? set.species : "")
  return megaOptions(set).some(option => option.species === form) ? form : ""
}

export function selectedMegaForm(set: TeamSet, state: MegaState): string {
  const options = megaOptions(set)
  if (options.some(option => option.species === state.megaChoice)) return state.megaChoice!
  const active = currentMegaForm(set, state)
  if (active) return active
  const matching = options.find(option => option.stone === set.item)
  return matching?.species ?? (options.length === 1 ? options[0].species : "")
}

/** Return a calculation set without changing the roster's stable species key. */
export function megaCalculationSet(set: TeamSet, state: MegaState): TeamSet {
  const form = currentMegaForm(set, state)
  if (form) {
    const data = getPokemonData(form)!
    const option = megaOptions(set).find(option => option.species === form)!
    return { ...set, species: form, types: [...data.types] as PokemonType[], ability: data.abilities?.[0] ?? "", item: option.stone }
  }
  if (isMega(set.species) && megaOptions(set).length) {
    const species = getBaseName(set.species)
    const data = getPokemonData(species)!
    // An imported Mega ability does not establish its unknown pre-Mega ability.
    const ability = data.abilities?.some(name => name === set.ability) ? set.ability : ""
    return { ...set, species, types: [...data.types] as PokemonType[], ability, item: state.itemGone ? "" : set.item }
  }
  return state.itemGone ? { ...set, item: "" } : set
}

/** One preview per side; switching a card's position does not revert its form. */
export function setMegaForm<T extends MegaState>(team: TeamSet[], states: Record<string, T>, name: string, form: string, createState: () => T): Record<string, T> {
  const set = team.find(set => set.species === name)
  if (!set || (form && !megaOptions(set).some(option => option.species === form))) return states
  const next: Record<string, T> = { ...states, [name]: { ...createState(), ...states[name], megaForm: form, ...(form ? { megaChoice: form, tera: false } : {}) } }
  if (form)
    for (const other of team) {
      if (other.species !== name && currentMegaForm(other, states[other.species] ?? {})) next[other.species] = { ...createState(), ...states[other.species], megaForm: "" }
    }
  return next
}

const weatherAbilities: Record<string, string> = { Drought: "Sun", Drizzle: "Rain", "Snow Warning": "Snow", "Sand Stream": "Sand", "Delta Stream": "Strong Winds" }
export const megaWeather = (ability: string): string => weatherAbilities[ability] ?? ""

export function megaAssumption(set: TeamSet, state: MegaState): string {
  const form = currentMegaForm(set, state)
  const option = megaOptions(set).find(option => option.species === form)
  if (!option || option.stone === set.item) return ""
  return `Mega preview assumes ${getItemData(option.stone)?.name ?? option.stone} instead of ${set.item || "an unknown item"}; turning it off restores the previous item state.`
}
