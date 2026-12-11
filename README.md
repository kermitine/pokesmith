# Pokesmith

A local Pokémon VGC workbench built from [VGC Multi Calc](https://github.com/robsonbittencourt/vgc-multicalc).

Paste a Showdown export to see each Pokémon's resistances, weaknesses, immunities, and super-effective coverage from its actual moves. Explore a team-wide defensive matrix, search covered species and forms, preview one member's Tera typing, and adjust weather for moves such as Weather Ball. The workbench uses a dark purple theme.

## Docker: build directly from GitHub

The [Compose file](compose.yaml) follows Rocket-Pod's setup: Docker builds the latest `main` branch of `https://github.com/kermitine/pokesmith.git` directly, then runs the app and usage API in one container. You only need the Compose file on your Docker host; a local checkout or Node installation is unnecessary.

```sh
curl -fsSLO https://raw.githubusercontent.com/kermitine/pokesmith/main/compose.yaml
docker compose up -d --build
```

Open **http://YOUR_DOCKER_HOST:8090** (or **http://localhost:8090** on the Docker host). Port 8090 avoids Rocket-Pod's default ports. For Portainer on Docker Standalone, use the contents of `compose.yaml` as the stack definition, or choose this GitHub repository and `compose.yaml` as the Compose path.

To change the host port, put `POKESMITH_PORT=8091` in a `.env` file next to `compose.yaml`. To build a particular branch or tag, set `POKESMITH_BUILD_CONTEXT=https://github.com/kermitine/pokesmith.git#YOUR_REF`. For an unpublished local checkout, set `POKESMITH_BUILD_CONTEXT=.` instead.

To rebuild from GitHub after an update:

```sh
docker compose up -d --build
docker compose logs -f pokesmith
```

Stop it with `docker compose down`. Teams remain in the browser's local storage, so no container data volume is required. Accessing the app through a different hostname or port uses a different browser storage origin.

If Windows Docker Compose reports `failed to evaluate path "https://github.com/..."`, its Bake builder is treating the Git URL as a local Windows path. Build from the GitHub URL directly, then let Compose start the resulting image:

```sh
docker build -t pokesmith:latest https://github.com/kermitine/pokesmith.git#main
docker compose up -d --no-build --pull never
```

This workaround still builds the application from GitHub and uses the same Compose runtime settings.

The multi-stage image runs the tests and production build with Node 24, then includes only the built frontend, the dependency-free Node server, and license notices. The runtime uses the `node` user and exposes port 3000 internally. `/healthz` checks the app without depending on MunchStats availability. The source repository must contain the application and Docker files for a remote build to work.

For a direct build without Compose:

```sh
docker build -t pokesmith:latest https://github.com/kermitine/pokesmith.git#main
docker run -d --name pokesmith --restart unless-stopped -p 8090:3000 pokesmith:latest
```

## Run locally

Use Node.js 24.15 or newer:

```sh
npm ci
npm start
```

Open **http://127.0.0.1:5173**. The development command starts Angular and a local usage adapter on port 5180. This workspace also has an ignored, project-local Node 24 runtime; the launcher uses it automatically when the system Node is older.

```sh
npm run test:team
npm run build
node scripts/pokesmith-cli.mjs preview
```

The preview command serves the production build and usage API together on port 5173. Set `PORT` to use another preview port. Team analysis works without external API requests. Imported team text is saved in this browser's local storage; Clear removes it.

## Opponent scouting

Open **Live matchup**, then **Teams** to enter the opposing roster. Add species using autocomplete and Enter, or paste names separated by commas, newlines, slashes, or semicolons. A full Showdown export works too. Common moves, abilities, items, and stat spreads load from MunchStats, with up to three parallel lookups. **Load common movesets for all** refreshes the whole roster in one action. **Team matchup** retains the two full-team coverage grids, with a link back to Live matchup for opponent entry.

Two grids show every team member against every entered opponent at once:

- **Your coverage** compares all your imported damaging moves, including the opposing ability and item. Each cell highlights the strongest type matchup and the moves that provide it.
- **Their coverage against your team** shows the strongest type matchup from each opponent's common or supplied attacks into each of your Pokémon. Unknown opposing moves are marked as unknown, rather than neutral or safe.

Use **Show every damaging move** for the full per-cell breakdown. A single Tera preview applies to both grids. On small screens, the grids scroll horizontally and keep your team labels pinned on the left. Both grids include all team members even when the separate defensive-fit ranking excludes unavailable switch candidates.

Expand **Review & edit opposing movesets** to enter known moves, abilities, and items. Known fields always override usage guesses; changing the usage format or rating removes only the generated fields. Choose the usage format and rating explicitly. The adapter caches requests for 15 minutes, revalidates with ETags, and keeps queries restricted to MunchStats' documented endpoints.

Usage percentages describe move inclusion, not a prediction of the next action. Suggested components are assembled from separate frequencies and are labeled as estimates. Supplied moves are preserved when fetching usage. No fallback silently substitutes another game or regulation. The versioned source currently advertises the months and formats available from its metadata. A failed lookup leaves that opponent's missing moves unknown and available for manual entry.

Defensive fits compare all entered opponents' damaging moves against eligible team members. Uncheck members that are active, fainted, or not brought. This is a **type-based screen**, not a safe-switch survival calculator: it does not model HP, investment, damage rolls, speed, targeting, status pressure, or the full sequence of switch-in effects. Use the retained Damage calculator for detailed calculations.

## Team strategy and bring-four suggestions

The **Preview** tool in **Live matchup** includes **Their game plan** and **Suggested leads & backline**. Both update automatically as you add opponents, load usage, edit known sets, or change your team. The separate **Team matchup** tab contains the coverage grids.

- Strategy cards identify possible Trick Room, Tailwind, weather, Psychic Terrain, setup, Dondozo/Commander, and fast-pressure modes. Individual opponent cards show speed control, redirection, Fake Out, priority, spread attacks, disruption, screens, sustain, pivots, stat-drop punishment, and other support roles. Expand a card to see its evidence.
- Evidence distinguishes entered fields, estimated fields, common move alternatives, and base-stat profiles. A supported move with at least 10% inclusion can flag an alternative role outside an estimated four-move set, without adding a fifth move to the coverage calculations. Supplied move lists suppress these alternatives. Familiar species names alone do not establish a setter or moveset; the Dondozo/Tatsugiri pairing is explicitly conditional on Commander.
- The planner compares every group of four and every lead pair within each group: 90 plans for six available members. It presents a top suggestion and alternatives, each with **two leads**, **two in back**, members to leave out, coverage explanations, opening tools, and remaining concerns. Use **Choose available team members** to exclude a member from this team-preview calculation. This is independent of defensive-fit availability.
- Rankings favor team-wide offensive coverage and defensive typing, then adjust for complementary coverage, backline options, support combinations, and responses to possible opposing modes. The screen flags problems such as a live Trick Room plan, missing anti-setup tools, priority protection, shared lead weaknesses, and Intimidate activating a stat-drop ability. Common alternatives influence strategic warnings, not the actual move grid.

These are deterministic, explainable heuristics, **not win probabilities or a battle search**. Speed roles use base Speed (60 or less for slow attackers, 100 or more for fast attackers), without calculating EVs, IVs, nature, or effective Speed. The ranking does not simulate turn order, damage, HP, opponent lead selection, switching sequences, or every move interaction. Missing attacks receive no defensive safety credit. Tera and weather previews affect coverage; strategy modes describe potential setups rather than assuming those field conditions are already active. Check important damage and survival questions in the retained calculator.

The design follows the team-preview principles in [Aaron Zheng's VGC Guide](https://www.vgcguide.com/team-preview): identify possible opposing combinations, select a coherent group of four, and give the lead and backline a purpose. Mechanics and species profiles use the pinned upstream data; usage comes from the selected MunchStats format and rating.

## Live battle companion

Opening **Live matchup** enters a full-screen battle workspace with clean charcoal panels, restrained purple accents, and spacious active slots. The active Pokémon appear on a perspective battle platform with animated front/back Showdown sprites; a matching bundled Pokémon HOME still image is used when an animation is unavailable. The pause control and the system reduced-motion preference switch to still images. The animations come from [Pokémon Showdown's sprite library](https://github.com/smogon/sprites) and load from its public sprite host.

On desktop, both battle boards stay beside a fixed tool panel with **Advice**, **Order**, **Damage**, **Field**, **Teams**, and **Preview** views. On phones, bottom navigation switches between the board and these tools. The page itself stays fixed; longer analysis and tables scroll inside their own panel. **Back to analyzer** returns to the previous analyzer view and retains the battle state.

In **Teams**, enter the opposing preview roster, then drag your members and revealed opponents into two active slots and two bench slots. **Use suggested four** places the preview planner's lead and backline choices. Unrevealed opponents stay in reserve and do not enter active damage calculations. Dragging between occupied active slots swaps them; dragging a bench member onto an active slot exchanges them. Dropping an active member onto a full bench swaps with the backline card under the pointer (or the first bench member when using the position menu). The card's **…** menu opens a focused drawer for position, status, boosts, item state, and stat overrides. Active cards also have a position dropdown on desktop.

Drag the **HP slider** on any active or benched card to update its HP percentage and recalculate damage and action suggestions immediately. Sliders also support arrow keys for 1% adjustments and Home/End for 0%/100%. At zero HP the member is marked fainted. The displayed percentage remains visible beside the bar, without requiring numeric entry.

The companion calculates both sides' listed damaging moves with the vendored damage engine. It preserves imported **level, nature, EVs, and IVs**, including zero IVs. `SPs:`/`SP:` imports and Champions usage spreads use Champions investment rules; other usage formats use EVs. Entered fields take precedence over a common spread. Missing spread data uses a labeled zero-EV, neutral-nature, level-50, 31-IV baseline, with any entered fields retained. Unknown abilities remain unknown. **Edit stats & investment** in the card drawer allows live overrides of investment, IVs, nature, level, and Tera type without changing the saved import.

Eligible cards on either side have a **Mega evolution** switch. Multiple-form species get a form picker; a matching held stone selects its variant, otherwise choose one explicitly. Activating a preview uses that form's base stats, typing, weight, ability, and matching Mega Stone throughout live damage, effective Speed, partner effects, trapping, and action suggestions. If the source estimated another item, the card shows the replacement assumption. Turning the preview off restores the previous set and item state. Moves, investment, HP, status, and boosts are retained, and the form persists through bench moves and tab changes. Selecting another Mega on the same side clears the previous preview, consistent with [Champions' one-Mega-per-battle rule](https://champions-news.pokemon-home.com/en/page/878.html).

Mega weather setters update the field when toggled on in an active slot. Undoing the preview restores its prior weather unless weather was subsequently edited; switching a Mega to the bench leaves established weather in place. Other entry effects, such as Intimidate, still use the explicit entry-effect controls. Mega and Tera cannot be active on the same card. Imported Mega species start in their Mega form; reversing them leaves the base ability unknown unless it was supplied as a valid base ability. Available forms come from the bundled Mega Stone mappings, without validating the selected regulation. Mega previews retain the existing entered or estimated spread rather than claiming a newly confirmed opposing set.

Update HP, status, stat stages, Tera, move locks, trapping, consumed items, and conditional ability state from the game. For an already consumed Booster Energy whose boost remains active, mark the item consumed and the conditional ability active; switching out clears the retained activation. Record weather, terrain, Trick Room/Tailwind turns, Reflect, Light Screen, Wide Guard, and active redirection in **Current field**. **Apply active weather / terrain setters** fills unambiguous setter effects; competing setters require the actual observed result. **Apply Intimidate once** applies a recorded entry to the current opposing active slots, including supported immunities and stat-drop punishment. Entry effects are explicit to avoid replaying Intimidate on every recalculation. **Next turn** decrements the recorded speed-control counters and clears entry-turn, protection, Wide Guard, and redirection flags. It does not apply damage or replay a turn.

**Order** ranks all non-fainted active Pokémon by projected effective Speed using imported or common spreads, level, nature, IVs, boosts, paralysis, held items, supported Speed abilities, weather, terrain, Mega form, and each side's Tailwind. Quick controls toggle Tailwind and Trick Room using the same field state as damage and advice. Trick Room reverses Speed order within a priority bracket. Choose a move per Pokémon to compare its priority, including Prankster, full-HP Gale Wings, Triage healing moves, and grounded Grassy Glide. Speed ties share a rank and are labeled random; unknown spreads and common sets remain estimates. Expand **Stats & assumptions** for the source and recorded modifiers. Stall, Lagging Tail, and Full Incense act later within their bracket; conditional early-action items and Quick Draw are flagged without assuming activation. These rules follow [Pokémon Showdown's move data](https://github.com/smogon/pokemon-showdown/blob/master/data/moves.ts) and [ability data](https://github.com/smogon/pokemon-showdown/blob/master/data/abilities.ts).

The order view describes the current field and selected move scenario. It does not predict the opponent's move or simulate pending Tailwind/Trick Room, switches, mid-turn Speed changes, ability suppression, or other action-reordering effects. Update recorded state after effects happen. **Next turn** and **Reset** clear move scenarios; **Clear move choices** returns to priority-0 Speed comparison. Choosing a move does not execute it, and moving first does not guarantee success.

**Suggested actions** ranks complete pairs of actions for the active members, including attacks, protection, supported speed control/disruption, eligible sleep and redirection moves, Haze against recorded boosts, and switches into eligible bench members. It accounts for effective Speed and move priority, incoming damage pressure, move accuracy, friendly fire, priority protection, known trapping, and selected field effects. **Active matchup calculations** shows the underlying HP and percentage ranges for both sides. Percentages use maximum HP; threshold notes compare current HP. Spread reduction uses the actual number of active targets while retaining doubles screen rules.

Action ranking is a heuristic rather than an exhaustive battle solver. It does not predict the opponent's chosen action, simulate an entire turn, or calculate a joint KO probability. Damage ranges assume a move connects; uncertain sets, entry effects, item consumption, consecutive Protect, conditional moves, unmodeled volatiles, critical hits, and later effects can change the outcome. Manual state updates are necessary. Live board state and overrides last for the open session; the imported own team remains saved in browser storage.

## Matchup assumptions

- Coverage uses the imported moves, not every move a species could learn. Status and fixed-damage moves do not count as super-effective coverage.
- Named species coverage uses natural typing without unknown defensive abilities or items. Enter an opposing set to include known ability and item effects.
- Defensive summaries include supported ability immunities and damage modifiers, and assume held items such as Air Balloon are intact. Opposing ability bypasses and field effects may change the result.
- A Tera preview changes one team member at a time. Stellar coverage assumes the target is not Terastallized unless specifically modeled; the scouting screen currently treats opposing sets as not Terastallized.
- Data is the pinned upstream snapshot, primarily maintained for Champions/National Dex. The analyzer does not validate move learnability or regulation legality. EVs/IVs feed live damage calculations and have no effect on the separate typing grids. Unhandled move-specific or conditional ability mechanics may require the detailed calculator.

## Upstream and attribution

Imported VGC Multi Calc **2.7.15**, commit [`9865a07be54fe3a24a88f4d6aa3855030f42d7ad`](https://github.com/robsonbittencourt/vgc-multicalc/commit/9865a07be54fe3a24a88f4d6aa3855030f42d7ad). See [provenance](docs/upstream/vgc-multicalc.json) and the [upstream README](docs/upstream/VGC-Multi-Calc-README.md).

Pokesmith retains its existing [AGPL-3.0 license](LICENSE). Imported VGC Multi Calc code is attributed to Robson Bittencourt and retains its [MIT notice](LICENSES/vgc-multicalc-MIT.txt). Pokémon names, data, and artwork belong to their respective owners. MunchStats supplies usage data over its API; its application code is not copied.

The imported source retains the advanced calculators. Original cloud deployment workflows were not imported; community submissions and source synchronization have not been configured for Pokesmith. Docker/Compose deployment is configured above. The npm build command only creates production files.

See the earlier [data-source research](docs/research/vgc-data-and-forks.md) for the API and fork comparison.
