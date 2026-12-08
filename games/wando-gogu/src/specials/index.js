// Special-attack kits: what a hero's 3 special slots (keys 1/2/3) do.
//
// Every hero starts on the standard kit (rocket / turbo / shield — the one
// bot trees use). Picking a ship gives the player that ship's own kit,
// chosen in design round 2 (design/special-attacks/sets.json):
//
//   armor  Gunship      Hardlight Bastion Mk II  (bastion.js)
//   drone  Striker      Missile Boat Mk II       (missileBoat.js)
//   sleek  Interceptor  Lancer                   (lancer.js)
//   wingman  Escort     Wingman Hornets          (wingman.js)
//
// ...and the round-3 picks:
//
//   siphon   Duelist     Siphon Reactor           (siphon.js)
//   bomber   Bomber      Strato Bomber            (bomber.js)
//   arc      Skirmisher  Arc Conductor            (arc.js)
//
// A kit is { id, name, abilities: [3 × ability], ...optional hooks }.
// An ability is { id, name, icon, color, desc, cooldownMs,
// blockedByCollisionLockout?, use(ctx) → bool }, where ctx is { hero,
// world, now, aimRay, target, tier }. Simulation.useSpecial owns unlocks
// and cooldowns; `use` returns false to decline without spending one.
//
// Optional kit hooks (all called by the Simulation / Hero / Unit):
//   update(world, dt, now)                    every tick, even while dead
//   modifyIncomingDamage(amount, attacker, now) → amount
//   onGunHit(target, now, world)              one of the hero's bolts landed
//   onGunFire(aimRay, now, world)             the hero's gun just fired
//   gunDamageMult(now) → multiplier           on the hero's gun bolts
//   badges(now) → [text|null × 3]             small HUD readouts per slot
//   onRespawn(now), dispose()
//   toSave(ref) → plain JSON data          the kit's own state, for a saved
//                                          match; ref(unit) → its id or null
//   restoreSave(data, { unitById, world }) loads toSave's data into a fresh
//                                          kit, re-tracking its visuals
// A kit with state must have both (test/kitSave.test.js checks each one
// replays exactly across a save); the standard kit has none.
import { createStandardKit } from './standard.js'
import { createBastionKit } from './bastion.js'
import { createMissileBoatKit } from './missileBoat.js'
import { createLancerKit } from './lancer.js'
import { createWingmanKit } from './wingman.js'
import { createSiphonKit } from './siphon.js'
import { createBomberKit } from './bomber.js'
import { createArcKit } from './arc.js'

const FACTORIES = {
  standard: createStandardKit,
  armor: createBastionKit,
  drone: createMissileBoatKit,
  sleek: createLancerKit,
  wingman: createWingmanKit,
  siphon: createSiphonKit,
  bomber: createBomberKit,
  arc: createArcKit,
}

export const KIT_IDS = Object.keys(FACTORIES)

// The kit for a ship family id (visuals.js's SHIP_CHOICES), or the
// standard one for anything else.
export function createKit(id, hero) {
  return (FACTORIES[id] ?? FACTORIES.standard)(hero)
}
