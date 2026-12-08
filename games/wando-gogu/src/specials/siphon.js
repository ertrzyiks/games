// Duelist kit — Siphon Reactor (design round 3, r3-14): health is stored
// ammunition. Spend your own HP to hit harder, steal it back from the
// enemy, and dump everything you moved as one burst.
//
//   1 Drain Beam      tether the enemy under your crosshair: 30 dps,
//                     healing you for 80% of what it takes
//   2 Overcharge      spend 20% max HP for +60% gun and special damage, 6 s
//   3 Capacitor Dump  everything drained or spent in the last 10 s bursts
//                     out as damage around you
//
// Combos: Feedback (drain heals double while overcharged), Critical Mass
// (dumping while overcharged ends it for extra damage per second left) and
// Lifeline (dumping while a drain is running finishes it instantly).
import { aimedEnemy, enemiesInCylinder } from './common.js'
import { apDamage, apRadius, apDuration } from './power.js'
import { hitCenterOf } from '../projectiles.js'
import * as THREE from 'three'

export const SIPHON = {
  drain: { cooldownMs: 8000, durationMs: 4000, dps: 30, healShare: 0.8, range: 30, coneDeg: 12, breakRange: 40 },
  overcharge: { cooldownMs: 10000, durationMs: 6000, hpShare: 0.2, damageMult: 1.6 },
  dump: { cooldownMs: 12000, radius: 14, height: 30 },
  storeWindowMs: 10000,
  feedbackHealMult: 2,
  criticalMassPerSecond: 20,
}

const _a = new THREE.Vector3()

export function createSiphonKit(hero) {
  const state = {
    drain: null, // { kind: 'beam', from: hero, to: target, until, dps, done }
    overcharge: null, // { until }
    stored: [], // { amount, at } — energy moved in the last storeWindowMs
  }

  function store(amount, now) {
    if (amount > 0) state.stored.push({ amount, at: now })
  }

  function storedTotal(now) {
    state.stored = state.stored.filter((e) => now - e.at <= SIPHON.storeWindowMs)
    return state.stored.reduce((sum, e) => sum + e.amount, 0)
  }

  function overcharged(now) {
    return !!state.overcharge && now < state.overcharge.until
  }

  // Siphon's own specials hit harder while overcharged, like its gun.
  function damageMult(now) {
    return overcharged(now) ? SIPHON.overcharge.damageMult : 1
  }

  // The beam and the overcharge glow are their own visuals too
  // (effects.trackVisual).
  function makeDrain({ to, until, dps }) {
    return { kind: 'beam', from: hero, to, color: 0xff4d6d, until, dps, done: false }
  }

  function makeOvercharge({ until }) {
    return { kind: 'aura', unit: hero, radius: 2.4, color: 0xffb020, until }
  }

  function endDrain() {
    if (state.drain) state.drain.done = true
    state.drain = null
  }

  // Drains `amount` from the target: the HP it actually lost is stored and
  // heals the hero (double while overcharged).
  function drainTick(amount, now) {
    const d = state.drain
    const before = d.to.hp
    d.to.takeDamage(amount, hero, now)
    const dealt = Math.max(0, before - d.to.hp)
    store(dealt, now)
    const heal = dealt * SIPHON.drain.healShare * (overcharged(now) ? SIPHON.feedbackHealMult : 1)
    hero.hp = Math.min(hero.maxHp, hero.hp + heal)
  }

  const drain = {
    id: 'drain-beam',
    name: 'Drain Beam',
    icon: '🩸',
    color: '#ff4d6d',
    desc: 'Tether the enemy under your crosshair (30 u) for 4 s: 30 damage/s, healing you for 80% of it. Breaks past 40 u.',
    cooldownMs: SIPHON.drain.cooldownMs,
    use({ world, now, aimRay, target }) {
      const victim = aimedEnemy(world, hero, aimRay, target, SIPHON.drain)
      if (!victim) return false
      endDrain()
      state.drain = makeDrain({
        to: victim,
        until: now + SIPHON.drain.durationMs * apDuration(hero),
        dps: SIPHON.drain.dps * apDamage(hero),
      })
      world.effects.trackVisual?.(state.drain)
      return true
    },
  }

  const overcharge = {
    id: 'overcharge',
    name: 'Overcharge',
    icon: '⚡',
    color: '#ffb020',
    desc: 'Burn 20% of your max HP (never below 1) for +60% gun and special damage for 6 s. The HP you burn is stored for Capacitor Dump.',
    cooldownMs: SIPHON.overcharge.cooldownMs,
    use({ world, now }) {
      const spend = Math.min(hero.maxHp * SIPHON.overcharge.hpShare, hero.hp - 1)
      if (spend <= 0) return false
      hero.hp -= spend
      store(spend, now)
      state.overcharge = makeOvercharge({ until: now + SIPHON.overcharge.durationMs * apDuration(hero) })
      world.effects.trackVisual?.(state.overcharge)
      return true
    },
  }

  const dump = {
    id: 'capacitor-dump',
    name: 'Capacitor Dump',
    icon: '💥',
    color: '#ff7a59',
    desc: 'Burst everything you drained or burned in the last 10 s as damage to all enemies within 14 u. Overcharged: ends it for +20 damage per second left.',
    cooldownMs: SIPHON.dump.cooldownMs,
    use({ world, now }) {
      // Lifeline: a running drain finishes on the spot.
      const d = state.drain
      if (d && d.to.alive) drainTick((d.dps * Math.max(0, d.until - now)) / 1000, now)
      endDrain()
      const mult = damageMult(now)
      let damage = storedTotal(now) * mult
      // Critical Mass: the rest of the overcharge goes into the burst.
      if (overcharged(now)) {
        damage += (SIPHON.criticalMassPerSecond * (state.overcharge.until - now)) / 1000
        state.overcharge.until = now
        state.overcharge = null
      }
      if (damage <= 0) return false
      damage *= apDamage(hero)
      const radius = SIPHON.dump.radius * apRadius(hero)
      for (const u of enemiesInCylinder(world, hero.position, radius, hero.team, SIPHON.dump.height)) {
        u.takeDamage(damage, hero, now)
      }
      world.effects.spawnBlast?.(hero.position, radius, 0xff4d6d)
      state.stored.length = 0
      return true
    },
  }

  return {
    id: 'siphon',
    name: 'Siphon Reactor',
    abilities: [drain, overcharge, dump],
    state,

    update(world, dt, now) {
      const d = state.drain
      if (d) {
        const broken =
          !hero.alive || !d.to.alive || now >= d.until || hero.position.distanceTo(hitCenterOf(d.to, _a)) > SIPHON.drain.breakRange
        if (broken) endDrain()
        else drainTick(d.dps * damageMult(now) * dt, now)
      }
      if (state.overcharge && (now >= state.overcharge.until || !hero.alive)) {
        state.overcharge.until = now
        state.overcharge = null
      }
    },

    gunDamageMult(now) {
      return damageMult(now)
    },

    badges(now) {
      const stored = storedTotal(now)
      return [
        state.drain ? `${Math.ceil((state.drain.until - now) / 1000)}s` : null,
        overcharged(now) ? `${Math.ceil((state.overcharge.until - now) / 1000)}s` : null,
        stored > 0 ? `${Math.round(stored * damageMult(now))}` : null,
      ]
    },

    onRespawn() {
      state.stored.length = 0
    },

    // A drain whose target has left the match is simply over.
    toSave(ref) {
      const d = state.drain
      const to = d ? ref(d.to) : null
      return {
        drain: d && to !== null ? { to, until: d.until, dps: d.dps } : null,
        overcharge: state.overcharge && { until: state.overcharge.until },
        stored: state.stored.map((e) => ({ ...e })),
      }
    },

    restoreSave(data, { unitById, world }) {
      const to = data.drain && unitById(data.drain.to)
      if (to) {
        state.drain = makeDrain({ ...data.drain, to })
        world.effects.trackVisual?.(state.drain)
      }
      if (data.overcharge) {
        state.overcharge = makeOvercharge(data.overcharge)
        world.effects.trackVisual?.(state.overcharge)
      }
      state.stored = data.stored.map((e) => ({ ...e }))
    },

    dispose() {
      endDrain()
      if (state.overcharge) state.overcharge.until = 0
      state.overcharge = null
    },
  }
}
