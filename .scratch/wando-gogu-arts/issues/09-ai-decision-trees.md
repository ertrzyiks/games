# Data-driven AI: decision trees + an editor

Type: feature
Status: resolved

## Request (verbatim)

"enemy ace tries to ram the player all the time; make it smarter objective based; the AI login
should be a decision tree and create an editor of enemies decision trees based on the building
blocks and conditions; I will edit the game AI blocks and then it should be possible to assign
them to mob types, towers, enemies etc"

Three scoping questions were asked before building the editor (editor location, UI style,
persistence model); answers below.

## Decisions

- **Editor location**: a separate standalone page (`editor.html`, a second Vite entry served
  automatically by the same dev server — Vite serves any `.html` file in the project root without
  needing a build-config change) rather than a panel inside the game itself.
- **Editor UI style**: a drag-and-drop node graph (not a simpler nested outline), despite the
  touch-screen caveat raised — this tool is for the repo's maintainer authoring AI, not something
  players touch, so the small-screen/touch requirement (which still fully applies to the game
  itself) doesn't apply here.
- **Persistence**: server-backed, "CMS-like" — not localStorage, not manual file upload/download.
  A small dev-only Vite plugin (`vite.config.js`'s `aiTreesApiPlugin`) adds REST endpoints
  (`/api/ai-trees`, `/api/ai-trees/:id`, `/api/ai-assignments`) that read/write the actual JSON
  files under `src/aiTrees/` on disk. Saving from the editor immediately changes the committed
  source — `git diff` shows exactly what changed, same as any other edit. This only exists in
  `vite dev`; the production build has no server, since editor.html is a dev tool, not something
  shipped to players.

## What was built

- **`src/aiTrees/blockLibrary.js`**: the building blocks — `CONDITIONS` and `ACTIONS` registries
  (plain functions of a per-tick blackboard `ctx = { unit, world, now, dt, target }`), plus
  `BLOCK_CATALOG`, editor-facing metadata (label, category, param schema) for the same ids, so the
  runtime registry and the editor's palette can never drift apart. Conditions: has-target,
  target-in-attack-range, distance-to-target-below/above, hp-below, off-cooldown, chance. Actions:
  acquire-nearest-enemy, acquire-player, seek-target, flee-target, seek-objective, fly-forward
  (picks the right locomotion — piloted steer-then-fly vs. ground moveToward — so one block works
  for any unit type), basic-attack, fire-rocket, activate-turbo, collision-death (the "ramming
  destroys you" rule, now just another block instead of a hardcoded special case), and
  tower-telegraph-attack (the tower's aim-line wind-up, which manages its own state across ticks).
- **`src/aiTrees/interpreter.js`**: `runNode`/`runTree`, standard behavior-tree semantics for
  `sequence` (stop at first failure) and `selector` (stop at first success), plus a third
  composite `all` (run every child regardless of outcome — needed because "try to attack, AND
  independently try the rocket, AND independently try turbo" isn't expressible with only
  sequence/selector, which would make each gate the next).
- **Three starter trees** (`src/aiTrees/trees/*.json`) converting the previous hand-coded
  `aceStep`/`aiStep` (creep path)/`towerStep` logic one-to-one, assigned via
  `src/aiTrees/assignments.json` (`{ creep, tower, ace }` → tree id). `World.js`'s update loop now
  calls `runTree` for creeps/towers/the ace instead of those hard-coded functions (both now
  deleted from `ai.js`, fully superseded). **Ally bot heroes are unaffected** — still the original
  `aiStep`, per the literal scope ("mob types, towers, enemies").
- **The ace no longer beelines into a collision as its default approach** (the actual "stop
  ramming" fix): the ace-default tree's movement selector only picks `seek-target` when beyond
  `ENEMY_ACE_BREAK_OFF_RADIUS` (6, well outside the 2.2-unit collision radius) — inside it, `flee-
  target` peels away for another pass instead, while still attacking during the break-off (attacks
  are a distance check, not a forward-cone one).
- **`editor.html` + `editorMain.js`**: palette (click a block to drop it on the canvas) → drag a
  node's top "in" port onto another node to make that its parent (appends to that node's children
  array, rejecting drops that would create a cycle) → "Set As Root" marks the tree's entry point →
  Save writes the tree (with node ids and canvas positions, so layout survives reloads) via the
  API. An assignments panel at the bottom maps each unit type to a tree via a dropdown, saved
  immediately on change.

Verified via headless-browser tests throughout: tower/creep/ace tree-driven behavior all produced
identical results to the original hard-coded functions (telegraphed tower damage, creep chase-and-
attack, ace hunting/rocket/turbo-firing); the ace's break-off was confirmed via 30 simulated ticks
starting inside the break-off radius showing distance growing monotonically outward, never
collapsing to a collision; ally bot heroes confirmed unaffected (still dealing damage via the
original aiStep). The editor was verified end-to-end: loading each starter tree showed the correct
node count; adding a palette block increased the node count by one; dragging a node's port onto
another correctly appended it as a child (rejected cycles); Save round-tripped correctly (full
page reload after save showed the identical tree structure, confirming persistence); the
assignments panel's dropdown both read and wrote the live assignments file correctly. One real bug
was caught and fixed in the process: writing a tree/assignments JSON file (both statically
imported by the game) made Vite's own watcher issue a full-reload to every connected client
including the editor's own tab, wiping its in-memory state right after every save — fixed by
excluding `src/aiTrees/trees/**` and `assignments.json` from Vite's `server.watch`.

## 2026-11-28 — a dev-only link from the game to the editor

A small "✎ AI Editor" link now appears in the HUD (under the gold counter), opening editor.html
in a new tab — `import.meta.env.DEV` gates it, which Vite replaces with a literal `false` in the
production build, so the branch is dead code there (confirmed: the built JS contains zero
references to it, and editor.html was never part of the build in the first place). No separate
command was needed to "start them both" — `pnpm run dev` already serves both pages from the one
Vite dev server (editor.html, like any `.html` file in the project root, is served automatically);
the link just makes that discoverable instead of requiring the URL to be typed by hand.

## 2026-11-28 — descriptions for every block, as a hover tooltip not inline text

Every entry in `BLOCK_CATALOG` got a `description` explaining what it does. First tried showing a
truncated 2-line caption directly on each node, but the user asked for a small "ⓘ" icon with a
tooltip instead — not shown immediately, so the graph stays compact. Both the palette buttons and
placed nodes now show the icon (next to the label); hovering it reveals the full description via
the browser's native `title` tooltip. Needed two small follow-on fixes so the icon doesn't
interfere with existing interactions: clicking a palette block's icon no longer also adds a node
(`stopPropagation` on the icon's own click), and starting a drag from a node's icon no longer
drags the node (added to `startNodeDrag`'s exclusion list alongside ports/buttons/inputs/selects).

The added description text never reaches the production game bundle: nothing in the game's own
runtime imports `BLOCK_CATALOG` (only `editorMain.js` does), so Rollup's tree-shaking drops the
whole array from the build — confirmed by the build output staying byte-for-byte identical in size
before and after adding the descriptions.

The icon first used the native `title` attribute, but the browser's default hover delay (1s+) was
too slow — replaced with a small custom tooltip (`attachTooltip` in `editorMain.js`): one shared
tooltip element reused for every icon, shown ~120ms after hover starts (clamped to stay on-screen),
hidden immediately on mouseleave.
