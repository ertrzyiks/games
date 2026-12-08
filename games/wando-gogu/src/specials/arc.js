// Skirmisher kit — Arc Conductor (design round 3, r3-19): fly fast, build
// static, discharge into crowds. The hull gathers charge (0–100) as it
// flies — faster through a crowd of enemies — and the abilities spend it.
//
//   1 Chain Arc       45 to the enemy under your crosshair, then up to 4
//                     jumps within 10 u, −15% per jump; 20 charge buys +1.
//                     Tier 3: up to 10 jumps within 16 u, only −6% each
//   2 Static Field    5 s aura: 20/s to enemies within 16 u, +5 charge per
//                     enemy shocked each second
//   3 Grounding Rod   all charge in one bolt: 30 + 2 × charge; a full 100
//                     stuns for 1.5 s
//
// Combos: Overload (an arc that starts inside your field jumps +2),
// Lightning Rod (grounding while the field is up extends it 3 s) and
// Conductor (grounding a unit an arc just hit arcs 50% to everything that
// arc hit).
import * as THREE from 'three'
import { aimedEnemy, enemiesInCylinder, planarDistance } from './common.js'
import { apDamage, apRadius, apDuration } from './power.js'
import { hitCenterOf } from '../projectiles.js'
import { saveTime, loadTime } from '../sim/saveData.js'

export const ARC = {
  maxCharge: 100,
  // Passive charge: per second of flight, plus per enemy within crowdRadius.
  charge: { perSecond: 2, perNearbyEnemy: 2, crowdRadius: 10, crowdCap: 5, height: 25 },
  chain: {
    cooldownMs: 6000, damage: 45, jumps: 4, jumpRange: 10, falloff: 0.15, range: 50, coneDeg: 10, chargeCost: 20, height: 30,
    // At tier 3 the chain becomes the kit's crowd-clearer: it can run the
    // length of a mob wave (spaced a few units apart) and keeps most of its
    // damage to the end (45 × 0.94^10 ≈ 24 on the last link).
    tier3: { jumps: 10, jumpRange: 16, falloff: 0.06 },
  },
  // Radius 16 = a lane's width either side: the ship can't stop, and at
  // ~19 u/s an 8 u field held a passed enemy for under 1 s (1–2 pulses);
  // 16 u gives ~1.7 s per straight pass and reaches the mobs shooting at you.
  field: { cooldownMs: 12000, durationMs: 5000, radius: 16, height: 30, pulseMs: 500, dps: 20, chargePerHitPerSecond: 5 },
  rod: { cooldownMs: 14000, base: 30, perCharge: 2, stunMs: 1500, range: 60, coneDeg: 10 },
  overloadJumps: 2,
  lightningRodMs: 3000,
  conductor: { windowMs: 3000, share: 0.5 },
  arcVisualMs: 450,
}

export function createArcKit(hero) {
  const state = {
    charge: 0,
    field: null, // { kind: 'aura', unit, radius, until, nextPulseAt }
    lastArc: null, // { hits: Set, at }
  }

  function addCharge(amount) {
    state.charge = Math.min(ARC.maxCharge, state.charge + amount)
  }

  function fieldUp(now) {
    return !!state.field && now < state.field.until
  }

  // The field is its own visual too (effects.trackVisual).
  function makeField({ radius, until, nextPulseAt }) {
    return { kind: 'aura', unit: hero, color: 0x5ad1ff, radius, until, nextPulseAt }
  }

  function bolt(world, points, now, width = 1) {
    world.effects.trackVisual?.({ kind: 'arc', points, width, startedAt: now, until: now + ARC.arcVisualMs })
  }

  const chain = {
    id: 'chain-arc',
    name: 'Chain Arc',
    icon: '⚡',
    color: '#8fe3ff',
    desc: 'Lightning hits the enemy under your crosshair for 45, then jumps to 4 more within 10 u (−15% each). With 20+ charge, spends 20 for one more jump. Tier 3: jumps to 10 more within 16 u, only −6% each.',
    cooldownMs: ARC.chain.cooldownMs,
    use({ world, now, aimRay, target, tier }) {
      const c = ARC.chain
      const first = aimedEnemy(world, hero, aimRay, target, c)
      if (!first) return false
      const t = tier >= 3 ? { ...c, ...c.tier3 } : c
      let jumps = t.jumps
      if (state.charge >= c.chargeCost) {
        state.charge -= c.chargeCost
        jumps += 1
      }
      // Overload: the arc starts inside your own field.
      if (fieldUp(now) && planarDistance(first.position, hero.position) <= state.field.radius) jumps += ARC.overloadJumps
      const hits = new Set()
      const points = [hero.position.clone()]
      const jumpRange = t.jumpRange * apRadius(hero)
      let damage = c.damage * apDamage(hero)
      let current = first
      for (let i = 0; i <= jumps && current; i++) {
        current.takeDamage(damage, hero, now)
        hits.add(current)
        points.push(hitCenterOf(current, new THREE.Vector3()))
        damage *= 1 - t.falloff
        let next = null
        let nextDist = jumpRange
        for (const u of enemiesInCylinder(world, current.position, jumpRange, hero.team, c.height)) {
          if (hits.has(u)) continue
          const d = planarDistance(u.position, current.position)
          if (d <= nextDist) {
            next = u
            nextDist = d
          }
        }
        current = next
      }
      state.lastArc = { hits, at: now }
      bolt(world, points, now)
      return true
    },
  }

  const field = {
    id: 'static-field',
    name: 'Static Field',
    icon: '🔋',
    color: '#5ad1ff',
    desc: 'For 5 s, shock every enemy within 16 u for 20/s. Each enemy shocked adds 5 charge per second.',
    cooldownMs: ARC.field.cooldownMs,
    use({ world, now }) {
      if (state.field) state.field.until = now
      state.field = makeField({
        radius: ARC.field.radius * apRadius(hero),
        until: now + ARC.field.durationMs * apDuration(hero),
        nextPulseAt: now,
      })
      world.effects.trackVisual?.(state.field)
      return true
    },
  }

  const rod = {
    id: 'grounding-rod',
    name: 'Grounding Rod',
    icon: '🌩',
    color: '#c9a2ff',
    desc: 'Spend all charge on one bolt at the enemy under your crosshair: 30 + 2 × charge. At 100 charge it stuns for 1.5 s.',
    cooldownMs: ARC.rod.cooldownMs,
    use({ world, now, aimRay, target }) {
      const r = ARC.rod
      const victim = aimedEnemy(world, hero, aimRay, target, r)
      if (!victim) return false
      const damage = (r.base + r.perCharge * state.charge) * apDamage(hero)
      victim.takeDamage(damage, hero, now)
      if (state.charge >= ARC.maxCharge) victim.stunnedUntil = Math.max(victim.stunnedUntil, now + r.stunMs * apDuration(hero))
      bolt(world, [hero.position.clone(), hitCenterOf(victim, new THREE.Vector3())], now, 2.2)
      // Conductor: the bolt follows the arc that just hit this unit.
      const last = state.lastArc
      if (last && now - last.at <= ARC.conductor.windowMs && last.hits.has(victim)) {
        const from = hitCenterOf(victim, new THREE.Vector3())
        for (const u of last.hits) {
          if (u === victim || !u.alive) continue
          u.takeDamage(damage * ARC.conductor.share, hero, now)
          bolt(world, [from, hitCenterOf(u, new THREE.Vector3())], now)
        }
        state.lastArc = null
      }
      // Lightning Rod.
      if (fieldUp(now)) state.field.until += ARC.lightningRodMs * apDuration(hero)
      state.charge = 0
      return true
    },
  }

  return {
    id: 'arc',
    name: 'Arc Conductor',
    abilities: [chain, field, rod],
    state,

    update(world, dt, now) {
      if (!hero.alive) {
        if (state.field) state.field.until = now
        state.field = null
        return
      }
      const ch = ARC.charge
      const crowd = Math.min(ch.crowdCap, enemiesInCylinder(world, hero.position, ch.crowdRadius, hero.team, ch.height).length)
      addCharge((ch.perSecond + ch.perNearbyEnemy * crowd) * dt)

      const f = state.field
      if (f) {
        if (now >= f.until) {
          state.field = null
        } else {
          while (now >= f.nextPulseAt && f.nextPulseAt < f.until) {
            const pulse = ARC.field.pulseMs / 1000
            const shocked = enemiesInCylinder(world, hero.position, f.radius, hero.team, ARC.field.height)
            for (const u of shocked) u.takeDamage(ARC.field.dps * pulse * apDamage(hero), hero, now)
            addCharge(shocked.length * ARC.field.chargePerHitPerSecond * pulse)
            f.nextPulseAt += ARC.field.pulseMs
          }
        }
      }
    },

    badges(now) {
      return [
        null,
        fieldUp(now) ? `${Math.ceil((state.field.until - now) / 1000)}s` : null,
        state.charge >= 1 ? `${Math.floor(state.charge)}` : null,
      ]
    },

    onRespawn() {
      state.charge = 0
    },

    // (A bolt's visual is a 450 ms flash — not worth carrying over.)
    toSave(ref) {
      const { field: f, lastArc } = state
      return {
        charge: state.charge,
        field: f && { radius: f.radius, until: f.until, nextPulseAt: f.nextPulseAt },
        lastArc: lastArc && { hits: [...lastArc.hits].map(ref).filter((id) => id !== null), at: saveTime(lastArc.at) },
      }
    },

    restoreSave(data, { unitById, world }) {
      state.charge = data.charge
      if (data.field) {
        state.field = makeField(data.field)
        world.effects.trackVisual?.(state.field)
      }
      if (data.lastArc) state.lastArc = { hits: new Set(data.lastArc.hits.map(unitById).filter(Boolean)), at: loadTime(data.lastArc.at) }
    },

    dispose() {
      if (state.field) state.field.until = 0
      state.field = null
    },
  }
}
