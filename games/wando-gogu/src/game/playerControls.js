// Player controller: HUD buttons and keys become Simulation commands, which
// enforce every rule (cooldowns, unlocks, collision lockout, shop range).
// The only thing checked here is UI state — `isFrozen()` (shop panel or AI
// debug view open).
import * as THREE from 'three'
import { MODULE_CATALOG, SPECIAL_SLOTS } from '../config.js'

export function createPlayerControls({ world, hero, hud, camera, isFrozen }) {
  // The camera's own view ray — see ai.js's manualAttack for why the
  // player's shots are raycast from here instead of the ship's nose.
  function getAimRay() {
    const direction = new THREE.Vector3()
    camera.getWorldDirection(direction)
    return { origin: camera.position.clone(), direction }
  }

  hud.abilityButton.addEventListener('pointerdown', () => {
    world.useRoleAbility(hero, performance.now())
  })

  // The fire button is an auto-shoot TOGGLE: tap once and the gun fires
  // continuously (gated by the hero's fire-rate cooldown) until tapped
  // again. F toggles it too. Space/Enter work as a hold-to-fire trigger
  // for desktop dev/testing.
  let autoFire = false
  let keyFiring = false
  function setAutoFire(on) {
    autoFire = on
    hud.setAutoFire(on)
  }
  setAutoFire(true) // on by default
  hud.fireButton.addEventListener('pointerdown', () => setAutoFire(!autoFire))

  // Special slots 1-3: whatever the hero's kit puts there (src/specials/).
  // Every special gets the crosshair line; ones that don't aim ignore it.
  function trySpecial(slot) {
    if (isFrozen()) return
    world.useSpecial(hero, slot, performance.now(), { aimRay: getAimRay() })
  }

  // A special whose ability has `aim` (Strato Bomber's bombs) is held, not
  // tapped: pressing shows its sight (bomb view + ground marker), releasing
  // uses it, Escape cancels. Only starts when the special could fire now.
  let aiming = null // { slot, ability } while a key/button is held
  function abilityIn(slot) {
    return hero.kit?.abilities[SPECIAL_SLOTS.indexOf(slot)]
  }
  function pressSpecial(slot) {
    const ability = abilityIn(slot)
    if (!ability?.aim) return trySpecial(slot)
    if (isFrozen() || aiming || !hero.alive || !hero.loadout.isUnlocked(slot)) return
    if (!world.specialReady(hero, slot, performance.now())) return
    aiming = { slot, ability }
  }
  function releaseSpecial(slot) {
    if (aiming?.slot !== slot) return
    aiming = null
    trySpecial(slot)
  }
  hud.specialButtons.forEach((button, i) => {
    const slot = SPECIAL_SLOTS[i]
    button.addEventListener('pointerdown', (e) => {
      button.setPointerCapture?.(e.pointerId)
      pressSpecial(slot)
    })
    button.addEventListener('pointerup', () => releaseSpecial(slot))
    button.addEventListener('pointercancel', () => {
      if (aiming?.slot === slot) aiming = null
    })
  })
  const SLOT_KEYS = { 1: 'slot1', 2: 'slot2', t: 'slot2', 3: 'slot3' }

  window.addEventListener('keydown', (e) => {
    if (e.key === ' ' || e.key === 'Enter') {
      e.preventDefault() // space otherwise scrolls the page
      keyFiring = true
    }
    const key = e.key.toLowerCase()
    if (key === 'f' && !e.repeat) setAutoFire(!autoFire)
    // 1, 2/T, 3. Just '3', no letter mirror like slot 2's 't' — 's' is
    // already WASD pitch-down (see input.js's keyboardSteer).
    if (SLOT_KEYS[key] && !e.repeat) pressSpecial(SLOT_KEYS[key])
    if (key === 'escape') aiming = null
    if (key === 'b') hud.toggleShop()
  })
  window.addEventListener('keyup', (e) => {
    if (e.key === ' ' || e.key === 'Enter') keyFiring = false
    const key = e.key.toLowerCase()
    if (SLOT_KEYS[key]) releaseSpecial(SLOT_KEYS[key])
  })
  // Losing focus mid-aim would otherwise leave the sight stuck on.
  window.addEventListener('blur', () => {
    aiming = null
  })

  // Shop — buying equips immediately; Simulation.buyModule checks gold and
  // that she's at her base (or dead).
  for (const mod of MODULE_CATALOG) {
    hud.moduleBuyButtons[mod.id].addEventListener('pointerdown', () => world.buyModule(hero, mod.id))
  }
  // Equipment — selling refunds half what was paid (Simulation.sellModule).
  hud.inventorySellButtons.forEach((btn, i) => {
    btn.addEventListener('pointerdown', () => world.sellModule(hero, i))
  })
  // Abilities header — spends a level-up point to raise one special's tier.
  for (const id of Object.keys(hud.abilityUpgradeButtons)) {
    hud.abilityUpgradeButtons[id].addEventListener('pointerdown', () => world.spendAbilityPoint(hero, id))
  }

  return {
    // Fires the gun if the trigger is held or auto-fire is on. Bolts
    // travel (projectiles.js), so `onHit` fires when one actually lands.
    // The gun holds fire while a bomb sight is up (the camera's looking at
    // the ground).
    update(now, onHit) {
      if (aiming && (!hero.alive || isFrozen())) aiming = null
      if ((autoFire || keyFiring) && !isFrozen() && !aiming) world.fireGun(hero, now, getAimRay(), onHit)
    },
    // The held special's sight — its aim.preview(now) — or null.
    aimPreview(now) {
      return aiming ? aiming.ability.aim.preview(now) : null
    },
  }
}
