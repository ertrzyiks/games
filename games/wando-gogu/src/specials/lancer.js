// Interceptor kit — Lancer (design round 2, r2-13): hit-and-run cavalry.
// Lance through the wave and hero, flip around, shotgun the chaser out of
// the engine bay as you leave.
//
//   1 Plasma Lance Pass  35 u dash that damages everything on the path for
//                        4 × your speed going in (84 at the
//                        Interceptor's base 21 u/s); frontal shots are
//                        blocked while dashing
//   2 Thruster Flip      instant 180° + kick, leaving a burning trail
//   3 Rearward Scatter   6-pellet shotgun out the back, +20% speed 1 s
//
// Combos: Return Pass (flip within 2 s of a lance resets the lance once)
// and Scorched Path (scatter within 1.5 s after a lance also hits
// everything that lance passed through).
import * as THREE from 'three'
import { enemiesNearSegment, fanDirection } from './common.js'
import { apDamage, apRadius, apDuration } from './power.js'
import { saveTime, loadTime } from '../sim/saveData.js'

export const LANCER = {
  // Damage = damagePerSpeed × the ship's cruise speed when the lance starts
  // (Hero.currentSpeed: archetype, levels, engine modules, turbo, boosts) —
  // the faster you go in, the harder it hits.
  lance: { cooldownMs: 8000, distance: 35, durationMs: 500, damagePerSpeed: 4, pathRadius: 3.5, pathHeight: 10 },
  flip: { cooldownMs: 10000, kickDistance: 15, kickMs: 250, trailMs: 3000, trailDps: 40 / 3, trailRadius: 3, trailHeight: 10 },
  scatter: { cooldownMs: 5000, pellets: 6, damage: 18, coneDeg: 35, range: 18, speed: 60, boostMult: 1.2, boostMs: 1000 },
  returnPassWindowMs: 2000,
  scorchedPath: { windowMs: 1500, damage: 30 },
}

// What a lance started at `now` would deal (before Ability Power).
export function lanceDamage(hero, now) {
  return LANCER.lance.damagePerSpeed * hero.currentSpeed(now)
}

export function createLancerKit(hero) {
  const state = {
    lance: null, // { prev, hitSet, endsAt, startedAt, refunded }
    lastLance: null, // the most recent lance (for the combos)
    trails: [], // { a, b, until, visual }
  }

  // A flame trail is its own visual too (effects.trackVisual).
  function makeTrail({ a, b, until, dps, radius }) {
    return { kind: 'trail', a, b, until, dps, radius }
  }

  const lance = {
    id: 'plasma-lance',
    name: 'Plasma Lance Pass',
    icon: '🗡',
    color: '#c58bff',
    desc: 'Dash 35 u, piercing everything on your path for 4 × your current speed (≈85 at base speed; turbo, boosts and engines hit harder). Frontal shots are blocked during the dash.',
    cooldownMs: LANCER.lance.cooldownMs,
    use({ now }) {
      const l = LANCER.lance
      const dir = hero.getForwardVector()
      hero.dash = { dir, speed: l.distance / (l.durationMs / 1000), until: now + l.durationMs }
      state.lance = {
        prev: hero.position.clone(),
        hitSet: new Set(),
        startedAt: now,
        endsAt: now + l.durationMs,
        refunded: false,
        damage: lanceDamage(hero, now) * apDamage(hero),
        radius: l.pathRadius * apRadius(hero),
      }
      state.lastLance = state.lance
      return true
    },
  }

  const flip = {
    id: 'thruster-flip',
    name: 'Thruster Flip',
    icon: '🔥',
    color: '#ff8a3c',
    desc: 'Flip 180° and kick 15 u, leaving a flame trail that burns for 3 s. Within 2 s of a lance, resets the lance.',
    cooldownMs: LANCER.flip.cooldownMs,
    use({ world, now }) {
      const f = LANCER.flip
      hero.yaw += Math.PI
      hero.pitch = -hero.pitch
      hero.bounceStart = -Infinity // a flip overrides any collision correction
      const dir = hero.getForwardVector()
      const from = hero.position.clone()
      const to = from.clone().addScaledVector(dir, f.kickDistance)
      hero.dash = { dir, speed: f.kickDistance / (f.kickMs / 1000), until: now + f.kickMs }
      hero.faceForward()
      const trail = makeTrail({
        a: from,
        b: to,
        until: now + f.trailMs * apDuration(hero),
        dps: f.trailDps * apDamage(hero),
        radius: f.trailRadius * apRadius(hero),
      })
      state.trails.push(trail)
      world.effects.trackVisual?.(trail)
      // Return Pass.
      const last = state.lastLance
      if (last && !last.refunded && now - last.startedAt <= LANCER.returnPassWindowMs) {
        last.refunded = true
        world.resetSpecial(hero, 'plasma-lance')
      }
      return true
    },
  }

  const scatter = {
    id: 'rearward-scatter',
    name: 'Rearward Scatter',
    icon: '🔫',
    color: '#7cffb2',
    desc: '6 pellets × 18 out of the engine bay behind you (18 u) and +20% speed for 1 s. Right after a lance, also hits everything it pierced.',
    cooldownMs: LANCER.scatter.cooldownMs,
    use({ world, now }) {
      const s = LANCER.scatter
      const back = hero.getForwardVector().negate()
      const origin = hero.position.clone().addScaledVector(back, 1.2)
      for (let i = 0; i < s.pellets; i++) {
        const yaw = (i / (s.pellets - 1) - 0.5) * s.coneDeg
        const pitch = (i % 2 ? 1 : -1) * s.coneDeg * 0.15
        world.projectiles.fire({
          owner: hero,
          kind: 'pellet',
          origin: origin.clone(),
          direction: fanDirection(back, yaw, pitch),
          speed: s.speed,
          radius: 0.3,
          maxRange: s.range * apRadius(hero),
          damage: s.damage * apDamage(hero),
        })
      }
      hero.speedBoost = { mult: s.boostMult, until: now + s.boostMs * apDuration(hero) }
      // Scorched Path.
      const last = state.lastLance
      if (last && now >= last.endsAt && now - last.endsAt <= LANCER.scorchedPath.windowMs) {
        for (const u of last.hitSet) {
          if (!u.alive) continue
          u.takeDamage(LANCER.scorchedPath.damage * apDamage(hero), hero, now)
          world.effects.spawnExplosion(u.position.clone())
        }
        state.lastLance = null // once per lance
      }
      return true
    },
  }

  return {
    id: 'sleek',
    name: 'Lancer',
    abilities: [lance, flip, scatter],
    state,

    update(world, dt, now) {
      const l = state.lance
      if (l) {
        // Everything between last tick's position and this one is "on the
        // path" — swept, so the dash can't skip past anyone at speed.
        for (const u of enemiesNearSegment(world, l.prev, hero.position, l.radius, hero.team, LANCER.lance.pathHeight)) {
          if (l.hitSet.has(u)) continue
          l.hitSet.add(u)
          u.takeDamage(l.damage, hero, now)
          world.effects.spawnExplosion(u.position.clone())
        }
        l.prev.copy(hero.position)
        if (now >= l.endsAt || !hero.alive) state.lance = null
      }
      const f = LANCER.flip
      for (let i = state.trails.length - 1; i >= 0; i--) {
        const t = state.trails[i]
        if (now >= t.until) {
          state.trails.splice(i, 1)
          continue
        }
        for (const u of enemiesNearSegment(world, t.a, t.b, t.radius, hero.team, f.trailHeight)) {
          u.takeDamage(t.dps * dt, hero, now)
        }
      }
    },

    // Frontal shots can't touch you mid-lance.
    modifyIncomingDamage(amount, attacker, now) {
      if (!hero.isDashing(now) || !state.lance || !attacker) return amount
      const toAttacker = new THREE.Vector3().subVectors(attacker.position, hero.position)
      return toAttacker.dot(hero.dash.dir) > 0 ? 0 : amount
    },

    // Slot 1 shows what a lance would deal right now.
    badges(now) {
      return [`${Math.round(lanceDamage(hero, now) * apDamage(hero))}`, null, null]
    },

    // The running lance and the last one (for the combos) are usually the
    // same object; `sameLance` keeps them that way across a reload.
    toSave(ref) {
      const saveLance = (l) =>
        l && {
          prev: l.prev.toArray(),
          hitSet: [...l.hitSet].map(ref).filter((id) => id !== null),
          startedAt: saveTime(l.startedAt),
          endsAt: l.endsAt,
          refunded: l.refunded,
          damage: l.damage,
          radius: l.radius,
        }
      const same = !!state.lance && state.lance === state.lastLance
      return {
        lance: saveLance(state.lance),
        lastLance: same ? null : saveLance(state.lastLance),
        sameLance: same,
        trails: state.trails.map((t) => ({ a: t.a.toArray(), b: t.b.toArray(), until: t.until, dps: t.dps, radius: t.radius })),
      }
    },

    restoreSave(data, { unitById, world }) {
      const loadLance = (l) =>
        l && {
          ...l,
          prev: new THREE.Vector3().fromArray(l.prev),
          hitSet: new Set(l.hitSet.map(unitById).filter(Boolean)),
          startedAt: loadTime(l.startedAt),
        }
      state.lance = loadLance(data.lance)
      state.lastLance = data.sameLance ? state.lance : loadLance(data.lastLance)
      for (const t of data.trails) {
        const trail = makeTrail({ ...t, a: new THREE.Vector3().fromArray(t.a), b: new THREE.Vector3().fromArray(t.b) })
        state.trails.push(trail)
        world.effects.trackVisual?.(trail)
      }
    },

    dispose() {
      state.trails.length = 0
    },
  }
}
