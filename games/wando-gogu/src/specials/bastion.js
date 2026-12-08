// Gunship kit — Hardlight Bastion Mk II (design round 2, r2-01): a lane
// anchor that forces fights on its own terms. Damage you take, and every
// point your shield soaks, charges a reactor meter; the pylon makes
// enemies keep hitting you; the nova spends the meter.
//
//   1 Hardlight Shield  a bubble around the ship that soaks all incoming
//                       damage until its HP runs out or it expires
//   2 Challenge Pylon   nearby mobs and bot heroes must target you
//   3 Discharge Nova    60 + stored charge to everything around you
//
// Combos: Shrapnel Collapse (a nova while your shield is up shatters it
// outward for extra damage) and Feedback Loop (nova inside your own
// pylon's radius extends the taunt).
import { enemiesInCylinder } from './common.js'
import { apDamage, apRadius, apDuration } from './power.js'
import { saveTime, loadTime } from '../sim/saveData.js'
import * as THREE from 'three'

export const BASTION = {
  shield: { cooldownMs: 12000, durationMs: 6000, hp: 400, radius: 2.6 },
  pylon: { cooldownMs: 14000, radius: 20, durationMs: 4000, protectRadius: 10, damageReduction: 0.3 },
  nova: { cooldownMs: 10000, baseDamage: 60, radius: 16, height: 30 },
  // Passive reactor meter: a share of damage taken plus everything the
  // shield soaks, capped; it empties if nothing feeds it for decayMs.
  meter: { max: 250, takenShare: 0.4, decayMs: 8000 },
  shrapnel: { damage: 40, radius: 12 },
  feedbackExtendMs: 2000,
}

export function createBastionKit(hero) {
  const state = {
    charge: 0,
    lastChargeAt: -Infinity,
    shield: null, // { kind: 'bubble', unit, hp, maxHp, until, hitAt, done } — also the visual
    pylon: null, // { position, until, taunted: Set }
  }

  function addCharge(amount, now) {
    if (amount <= 0) return
    state.charge = Math.min(BASTION.meter.max, state.charge + amount)
    state.lastChargeAt = now
  }

  // For the shield-break blast (modifyIncomingDamage gets no world).
  let shieldWorld = null

  // The shield and pylon are their own visuals too (effects.trackVisual).
  function makeShield({ hp, maxHp, until, hitAt }) {
    // AP makes it stronger, not bigger.
    return { kind: 'bubble', unit: hero, radius: BASTION.shield.radius, hp, maxHp, until, hitAt, done: false }
  }

  function makePylon({ position, radius, protectRadius, until, taunted }) {
    return { kind: 'pylon', team: hero.team, position, radius, protectRadius, until, taunted, done: false }
  }

  function endShield() {
    if (state.shield) state.shield.done = true
    state.shield = null
  }

  function endPylon() {
    if (!state.pylon) return
    for (const u of state.pylon.taunted) if (u.tauntedBy === hero) u.tauntedBy = null
    state.pylon.done = true
    state.pylon = null
  }

  const shield = {
    id: 'hardlight-shield',
    name: 'Hardlight Shield',
    icon: '🛡️',
    color: '#6fd3ff',
    desc: 'Wrap your ship in a 400 HP bubble for 6 s that soaks all incoming damage. Everything it soaks charges your reactor.',
    cooldownMs: BASTION.shield.cooldownMs,
    use({ world, now }) {
      endShield()
      const hp = BASTION.shield.hp * apDamage(hero)
      state.shield = makeShield({ hp, maxHp: hp, until: now + BASTION.shield.durationMs * apDuration(hero), hitAt: -Infinity })
      world.effects.trackVisual?.(state.shield)
      shieldWorld = world
      return true
    },
  }

  const pylon = {
    id: 'challenge-pylon',
    name: 'Challenge Pylon',
    icon: '📡',
    color: '#ffcc33',
    desc: 'For 4 s, mobs and enemy heroes within 20 u must target you. You take 30% less damage near it.',
    cooldownMs: BASTION.pylon.cooldownMs,
    use({ world, now }) {
      endPylon()
      state.pylon = makePylon({
        position: hero.position.clone(),
        radius: BASTION.pylon.radius * apRadius(hero),
        protectRadius: BASTION.pylon.protectRadius * apRadius(hero),
        until: now + BASTION.pylon.durationMs * apDuration(hero),
        taunted: new Set(),
      })
      world.effects.trackVisual?.(state.pylon)
      return true
    },
  }

  const nova = {
    id: 'discharge-nova',
    name: 'Discharge Nova',
    icon: '💥',
    color: '#ff7a59',
    desc: 'Pulse 60 + stored charge damage to everything within 16 u. Taking hits and shielding them charges it (max 250).',
    cooldownMs: BASTION.nova.cooldownMs,
    use({ world, now }) {
      const power = apDamage(hero)
      const radius = BASTION.nova.radius * apRadius(hero)
      const damage = (BASTION.nova.baseDamage + state.charge) * power
      for (const u of enemiesInCylinder(world, hero.position, radius, hero.team, BASTION.nova.height)) {
        u.takeDamage(damage, hero, now)
      }
      world.effects.spawnBlast?.(hero.position, radius, 0xff7a59)
      state.charge = 0

      // Shrapnel Collapse: a shield that's up shatters outward with the nova.
      if (state.shield) {
        const shrapnelRadius = BASTION.shrapnel.radius * apRadius(hero)
        for (const u of enemiesInCylinder(world, hero.position, shrapnelRadius, hero.team, BASTION.nova.height)) {
          u.takeDamage(BASTION.shrapnel.damage * power, hero, now)
        }
        world.effects.spawnBlast?.(hero.position, shrapnelRadius, 0x6fd3ff)
        endShield()
      }
      // Feedback Loop: firing inside your own pylon keeps the taunt going.
      const p = state.pylon
      if (p && planarDistance(p.position, hero.position) <= p.radius) p.until += BASTION.feedbackExtendMs * apDuration(hero)
      return true
    },
  }

  return {
    id: 'armor',
    name: 'Hardlight Bastion',
    abilities: [shield, pylon, nova],
    state,

    update(world, dt, now) {
      if (state.charge > 0 && now - state.lastChargeAt > BASTION.meter.decayMs) state.charge = 0
      if (state.shield && (now >= state.shield.until || !hero.alive)) endShield()
      const p = state.pylon
      if (p) {
        if (now >= p.until || !hero.alive) {
          endPylon()
        } else {
          const inside = new Set(
            enemiesInCylinder(world, p.position, p.radius, hero.team).filter((u) => u.kind === 'mob' || u.kind === 'hero')
          )
          for (const u of p.taunted) if (!inside.has(u) && u.tauntedBy === hero) u.tauntedBy = null
          for (const u of inside) u.tauntedBy = hero
          p.taunted = inside
        }
      }
    },

    modifyIncomingDamage(amount, attacker, now) {
      const p = state.pylon
      if (p && planarDistance(p.position, hero.position) <= p.protectRadius) {
        amount *= 1 - BASTION.pylon.damageReduction
      }
      const s = state.shield
      if (s && amount > 0) {
        const soaked = Math.min(s.hp, amount)
        s.hp -= soaked
        s.hitAt = now
        addCharge(soaked, now)
        amount -= soaked
        if (s.hp <= 0) {
          shieldWorld?.effects.spawnBlast?.(hero.position, 4, 0x6fd3ff)
          endShield()
        }
      }
      addCharge(amount * BASTION.meter.takenShare, now)
      return amount
    },

    badges() {
      return [
        state.shield ? `${Math.max(0, Math.round(state.shield.hp))}` : null,
        null,
        state.charge > 0 ? `+${Math.round(state.charge)}` : null,
      ]
    },

    onRespawn() {
      state.charge = 0
    },

    toSave(ref) {
      const { shield: s, pylon: p } = state
      return {
        charge: state.charge,
        lastChargeAt: saveTime(state.lastChargeAt),
        shield: s && { hp: s.hp, maxHp: s.maxHp, until: s.until, hitAt: saveTime(s.hitAt) },
        pylon: p && {
          position: p.position.toArray(),
          radius: p.radius,
          protectRadius: p.protectRadius,
          until: p.until,
          taunted: [...p.taunted].map(ref).filter((id) => id !== null),
        },
      }
    },

    restoreSave(data, { unitById, world }) {
      state.charge = data.charge
      state.lastChargeAt = loadTime(data.lastChargeAt)
      if (data.shield) {
        state.shield = makeShield({ ...data.shield, hitAt: loadTime(data.shield.hitAt) })
        world.effects.trackVisual?.(state.shield)
        shieldWorld = world
      }
      if (data.pylon) {
        state.pylon = makePylon({
          ...data.pylon,
          position: new THREE.Vector3().fromArray(data.pylon.position),
          taunted: new Set(data.pylon.taunted.map(unitById).filter(Boolean)),
        })
        world.effects.trackVisual?.(state.pylon)
      }
    },

    dispose() {
      endShield()
      endPylon()
    },
  }
}

function planarDistance(a, b) {
  return Math.hypot(a.x - b.x, a.z - b.z)
}
