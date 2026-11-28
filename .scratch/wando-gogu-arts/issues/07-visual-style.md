# Define the 3D visual style

Type: grilling
Status: resolved

## Question

No art pipeline, no textures/models (repo precedent) — what do heroes, creeps, towers, and the
lane actually look like in 3D?

## Answer

Procedural primitive meshes only (boxes, spheres, cones, cylinders, combined per unit — the 3D
equivalent of the shooter's `Graphics`-drawn sprites), flat bright team colors (blue = ally, red =
enemy), simple/rounded silhouettes, no textures, no loaded models. The 5 hero roles are
distinguished by a distinct simple shape/size combination each (e.g. Vanguard a stocky box,
Marksman a slim tall shape, Sentinel the largest/bulkiest), not by detailed modeling — same
"readable silhouette over detail" bar the shooter used. The lane is a flat ground plane (plus
simple tower/base geometry at the ends); no terrain decoration needed for v1.

## 2026-11-28 — Wando's own ship, and blaster-bolt projectiles

- **Wando no longer shares the generic Vanguard box** — `visuals.js`'s `createPlayerShipMesh`
  builds a dedicated sci-fi starfighter silhouette (X-wing-like) out of the same procedural
  primitives: a cylinder+cone fuselage, a small cockpit sphere, four box "S-foil" wings mounted in
  an X configuration (rotated 45/135/225/315° around the roll axis), and two wingtip cannons. It
  reads clearly from the third-person chase camera, which looks nearly straight down the ship's
  own forward axis — exactly the angle that shows an X-wing's silhouette best. Bot Vanguards
  (ally and enemy) are unaffected, still the plain box.
- **Projectiles now look like blaster bolts**, not bullets: the shared geometry changed from a
  small sphere to a short glowing rod (a thin `CylinderGeometry`), oriented along its actual travel
  direction each shot (same `setFromUnitVectors` trick the rocket already used). `MeshBasicMaterial`
  is unlit, which already gives it a flat, glowing-against-the-scene look typical of a blaster
  shot; colors brightened slightly from the original pale tones to read more vividly.
- The ally/enemy projectile split was later used again for a further tweak: the player's own
  (ally-team) bolts are longer (0.38 → 0.55) and green (was pale blue), distinct from the enemy's
  unchanged red.

## 2026-11-28 — the whole enemy squadron becomes starfighters too

Previously only Wando used `createPlayerShipMesh`; every other hero (both ally bots and all 5
enemy heroes) used the generic per-role primitive shapes. Enemy heroes now use the same
X-wing-like ship (in the enemy's red team color) instead — they're the ones the player actually
fights and chases down, so giving them a proper fighter-craft silhouette reads much better than a
plain box/sphere/cone. Ally bots are unaffected, still the per-role shapes (that distinction stays
meaningful since the player only ever sees them as teammates, never targets).

This exposed a latent assumption: units never rotated their own mesh before (`ai.js`'s
`moveToward` only ever updated position), which was invisible on the old symmetric bot shapes but
would have left the new directional enemy ships always facing whatever way they spawned,
regardless of actual travel direction. `moveToward` now also sets `mesh.rotation.y` to face the
move direction — harmless for creeps/ally bots, necessary for the new enemy ships. This in turn
broke the health-bar billboard math (`healthbar.js`), which assumed a non-rotating parent and
copied the camera's world quaternion directly onto the bar; it now counter-rotates against the
parent's own quaternion first so the bar still billboards correctly regardless of which way its
unit is facing.

No AI/targeting changes were needed — `World.nearestEnemyInRadius`'s candidate pool already
included heroes, towers, creeps, and strongholds together, so enemy heroes already attacked
towers, creeps, and the player hero whenever any came in range. Verified directly: an enemy hero
placed next to an ally tower dealt damage over time (700 → 652 hp); next to a force-spawned ally
creep (39 → 23 hp before the hero died to return fire); and next to the player, killed Wando
outright within 2 seconds in an isolated test.
