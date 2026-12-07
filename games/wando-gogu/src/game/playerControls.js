// Player controller: HUD buttons and keys become Simulation commands, which
// enforce every rule (cooldowns, unlocks, collision lockout, shop range).
// The only thing checked here is UI state — `isFrozen()` (shop panel or AI
// debug view open).
import * as THREE from 'three'
import { MODULE_CATALOG } from '../config.js'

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

  function trySpecial(id) {
    if (isFrozen()) return
    world.useSpecial(hero, id, performance.now(), { aimRay: id === 'rocket' ? getAimRay() : undefined })
  }
  hud.rocketButton.addEventListener('pointerdown', () => trySpecial('rocket'))
  hud.turboButton.addEventListener('pointerdown', () => trySpecial('turbo'))
  hud.shieldButton.addEventListener('pointerdown', () => trySpecial('shield'))

  window.addEventListener('keydown', (e) => {
    if (e.key === ' ' || e.key === 'Enter') {
      e.preventDefault() // space otherwise scrolls the page
      keyFiring = true
    }
    const key = e.key.toLowerCase()
    if (key === 'f' && !e.repeat) setAutoFire(!autoFire)
    if (e.key === '1') trySpecial('rocket')
    if (e.key === '2' || key === 't') trySpecial('turbo')
    // Just '3', not an 's' mirror like turbo's 't' — 's' is already WASD
    // pitch-down (see input.js's keyboardSteer).
    if (e.key === '3') trySpecial('shield')
    if (key === 'b') hud.toggleShop()
  })
  window.addEventListener('keyup', (e) => {
    if (e.key === ' ' || e.key === 'Enter') keyFiring = false
  })

  // Shop — buying equips immediately; Simulation.buyModule checks gold and
  // that she's at her base (or dead).
  for (const mod of MODULE_CATALOG) {
    hud.moduleBuyButtons[mod.id].addEventListener('pointerdown', () => world.buyModule(hero, mod.id))
  }
  // Abilities header — spends a level-up point to raise one special's tier.
  for (const id of Object.keys(hud.abilityUpgradeButtons)) {
    hud.abilityUpgradeButtons[id].addEventListener('pointerdown', () => world.spendAbilityPoint(hero, id))
  }

  return {
    // Fires the gun if the trigger is held or auto-fire is on. Bolts
    // travel (projectiles.js), so `onHit` fires when one actually lands.
    update(now, onHit) {
      if ((autoFire || keyFiring) && !isFrozen()) world.fireGun(hero, now, getAimRay(), onHit)
    },
  }
}
