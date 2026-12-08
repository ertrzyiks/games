// Siege kit — Strato Bomber (design round 3, r3-17): everything below you
// is a target. Bombs fall straight down and only hit the ground — mobs,
// towers, bases — never a flying hero.
//
//   1 Carpet Bombs   2.5 s of bombs dropped under you, 30 each in 5 u
//   2 Bunker Buster  one heavy bomb: lands, 1 s fuse, 250 in 8 u, ×2 vs
//                    structures, ignores a guarded tower's protection
//
// Both bombs are aimed: holding the key shows a bomb sight (the camera
// looks down, a marker shows where they'll fall — `aim.preview`) and
// releasing it drops them. A bomb keeps the ship's ground speed as it
// falls, so it lands ahead of the ship, not under it.
//   3 Climb Out      5 s at top altitude where mobs and towers can't pick
//                    you; your bombs deal +25%
//
// Combos: High Altitude Carpet (carpet during a climb drops two rows),
// Dive Bomb (a buster dropped during a climb skips the fuse) and Softened
// Up (a structure hit by 3+ carpet bombs takes +50% from the buster).
import * as THREE from 'three'
import { groundEnemiesNear, isStructure } from './common.js'
import { apDamage, apRadius, apDuration } from './power.js'
import { ALTITUDE_MAX } from '../config.js'
import { terrainHeightAt } from '../terrain.js'

export const BOMBER = {
  carpet: { cooldownMs: 14000, durationMs: 2500, bombs: 14, damage: 30, radius: 5, wideOffset: 3.5 },
  buster: { cooldownMs: 22000, damage: 250, radius: 8, structureMult: 2, fuseMs: 1000 },
  climb: { cooldownMs: 12000, durationMs: 5000, rate: 18, bombMult: 1.25 },
  fallSpeed: 30,
  softenedUp: { hits: 3, windowMs: 8000, mult: 1.5 },
}

const _side = new THREE.Vector3()
const _fwd = new THREE.Vector3()

export function createBomberKit(hero) {
  const state = {
    carpet: null, // { until, nextAt, interval }
    climb: null, // { until }
    bombs: [], // { kind: 'bomb', position, heavy, damage, radius, landedAt, fuseMs, done }
    softened: new Map(), // structure -> { count, at }
    // The ship's ground velocity, measured from how far it actually moved
    // last tick (turbo, dashes and being frozen all count). Bombs inherit it.
    velocity: new THREE.Vector3(),
    lastPosition: null,
  }

  // Where a bomb dropped from `from` right now lands (x, z, ground y), and
  // how long it falls.
  function impactOf(from, out = new THREE.Vector3()) {
    let ground = terrainHeightAt(from.x, from.z)
    // Two passes: the landing spot's own ground height sets the fall time.
    let t = 0
    for (let i = 0; i < 2; i++) {
      t = Math.max(0, from.y - 1 - ground) / BOMBER.fallSpeed
      out.set(from.x + state.velocity.x * t, 0, from.z + state.velocity.z * t)
      ground = terrainHeightAt(out.x, out.z)
    }
    out.y = ground
    return out
  }

  function climbing(now) {
    return !!state.climb && now < state.climb.until
  }

  function bombMult(now) {
    return apDamage(hero) * (climbing(now) ? BOMBER.climb.bombMult : 1)
  }

  // Adds a falling (or landed) bomb; it's its own visual too
  // (effects.trackVisual).
  function addBomb(world, { position, velocity, heavy, damage, radius, fuseMs, landedAt = null }) {
    const b = { kind: 'bomb', position, velocity, heavy, damage, radius, fuseMs, landedAt, done: false }
    state.bombs.push(b)
    world.effects.trackVisual?.(b)
  }

  function drop(world, position, bomb) {
    const start = position.clone()
    start.y -= 1
    addBomb(world, { ...bomb, position: start, velocity: state.velocity.clone() })
  }

  function endClimb() {
    state.climb = null
    hero.outOfReach = false
  }

  function explode(world, b, now) {
    for (const u of groundEnemiesNear(world, b.position, b.radius, hero.team)) {
      if (b.heavy) {
        let damage = b.damage * (isStructure(u) ? BOMBER.buster.structureMult : 1)
        const soft = state.softened.get(u)
        if (soft && soft.count >= BOMBER.softenedUp.hits && now - soft.at <= BOMBER.softenedUp.windowMs) {
          damage *= BOMBER.softenedUp.mult
        }
        u.takeDamage(damage, hero, now, { ignoreGuard: true })
      } else {
        u.takeDamage(b.damage, hero, now)
        if (isStructure(u)) {
          const soft = state.softened.get(u)
          const fresh = soft && now - soft.at <= BOMBER.softenedUp.windowMs
          state.softened.set(u, { count: fresh ? soft.count + 1 : 1, at: now })
        }
      }
    }
    world.effects.spawnBlast?.(b.position, b.radius, b.heavy ? 0xffd24a : 0xff8a3c)
    b.done = true
  }

  const carpet = {
    id: 'carpet-bombs',
    name: 'Carpet Bombs',
    icon: '💣',
    color: '#ff8a3c',
    desc: 'Hold to aim, release to start a 2.5 s bombing run: a bomb every few metres, 30 damage in 5 u to mobs and structures. Never hits flying heroes.',
    cooldownMs: BOMBER.carpet.cooldownMs,
    // The run's footprint: from where the first bomb lands to where the
    // last one will if you keep flying straight.
    aim: {
      kind: 'bomb',
      preview(now) {
        const start = impactOf(hero.position)
        const end = start.clone().addScaledVector(state.velocity, (BOMBER.carpet.durationMs * apDuration(hero)) / 1000)
        end.y = terrainHeightAt(end.x, end.z)
        return { start, end, radius: BOMBER.carpet.radius * apRadius(hero), wide: climbing(now) ? BOMBER.carpet.wideOffset : 0 }
      },
    },
    use({ now }) {
      const c = BOMBER.carpet
      const durationMs = c.durationMs * apDuration(hero)
      state.carpet = { until: now + durationMs, nextAt: now, interval: c.durationMs / c.bombs }
      return true
    },
  }

  const buster = {
    id: 'bunker-buster',
    name: 'Bunker Buster',
    icon: '🏚',
    color: '#ffd24a',
    desc: 'Hold to aim, release to drop a heavy bomb: after it lands, a 1 s fuse, then 250 in 8 u — double against towers and bases, ignoring tower protection.',
    cooldownMs: BOMBER.buster.cooldownMs,
    aim: {
      kind: 'bomb',
      preview() {
        return { start: impactOf(hero.position), end: null, radius: BOMBER.buster.radius * apRadius(hero), wide: 0 }
      },
    },
    use({ world, now }) {
      const b = BOMBER.buster
      drop(world, hero.position, {
        heavy: true,
        damage: b.damage * bombMult(now),
        radius: b.radius * apRadius(hero),
        // Dive Bomb: dropped from a climb, it goes off on impact.
        fuseMs: climbing(now) ? 0 : b.fuseMs,
      })
      return true
    },
  }

  const climb = {
    id: 'climb-out',
    name: 'Climb Out',
    icon: '🛫',
    color: '#7cc8ff',
    desc: 'Climb to top altitude for 5 s: mobs and towers can’t target you and your bombs deal +25%.',
    cooldownMs: BOMBER.climb.cooldownMs,
    use({ now }) {
      state.climb = { until: now + BOMBER.climb.durationMs * apDuration(hero) }
      hero.outOfReach = true
      return true
    },
  }

  return {
    id: 'bomber',
    name: 'Strato Bomber',
    abilities: [carpet, buster, climb],
    state,

    update(world, dt, now) {
      if (state.lastPosition && dt > 0) {
        state.velocity.subVectors(hero.position, state.lastPosition).divideScalar(dt)
        state.velocity.y = 0
        // A respawn teleport isn't a velocity.
        if (state.velocity.length() > 100) state.velocity.set(0, 0, 0)
      }
      state.lastPosition = (state.lastPosition ?? new THREE.Vector3()).copy(hero.position)

      if (state.climb) {
        if (now >= state.climb.until || !hero.alive) endClimb()
        else hero.position.y = Math.min(ALTITUDE_MAX, hero.position.y + BOMBER.climb.rate * dt)
      }

      const c = state.carpet
      if (c) {
        if (!hero.alive || now >= c.until) {
          state.carpet = null
        } else {
          while (now >= c.nextAt) {
            c.nextAt += c.interval
            const bomb = { heavy: false, damage: BOMBER.carpet.damage * bombMult(now), radius: BOMBER.carpet.radius * apRadius(hero), fuseMs: 0 }
            if (climbing(now)) {
              // High Altitude Carpet: two rows, one under each wing.
              const fwd = hero.getForwardVector(_fwd)
              _side.set(-fwd.z, 0, fwd.x).normalize().multiplyScalar(BOMBER.carpet.wideOffset)
              drop(world, hero.position.clone().add(_side), bomb)
              drop(world, hero.position.clone().sub(_side), { ...bomb })
            } else {
              drop(world, hero.position, bomb)
            }
          }
        }
      }

      for (let i = state.bombs.length - 1; i >= 0; i--) {
        const b = state.bombs[i]
        if (b.landedAt === null) {
          const ground = terrainHeightAt(b.position.x, b.position.z)
          b.position.addScaledVector(b.velocity, dt)
          b.position.y -= BOMBER.fallSpeed * dt
          if (b.position.y <= ground) {
            b.position.y = ground
            b.landedAt = now
          }
        }
        if (b.landedAt !== null && now - b.landedAt >= b.fuseMs) {
          explode(world, b, now)
          state.bombs.splice(i, 1)
        }
      }
    },

    badges(now) {
      return [
        state.carpet ? `${Math.ceil((state.carpet.until - now) / 1000)}s` : null,
        null,
        climbing(now) ? `${Math.ceil((state.climb.until - now) / 1000)}s` : null,
      ]
    },

    onRespawn() {
      endClimb()
    },

    // (Climb Out's untargetable flag is the hero's own outOfReach, saved
    // with it.)
    toSave(ref) {
      const softened = []
      for (const [unit, s] of state.softened) {
        const id = ref(unit)
        if (id !== null) softened.push({ unit: id, count: s.count, at: s.at })
      }
      return {
        carpet: state.carpet && { ...state.carpet },
        climb: state.climb && { ...state.climb },
        bombs: state.bombs.map((b) => ({
          position: b.position.toArray(),
          velocity: b.velocity.toArray(),
          heavy: b.heavy,
          damage: b.damage,
          radius: b.radius,
          fuseMs: b.fuseMs,
          landedAt: b.landedAt,
        })),
        softened,
        velocity: state.velocity.toArray(),
        lastPosition: state.lastPosition && state.lastPosition.toArray(),
      }
    },

    restoreSave(data, { unitById, world }) {
      state.carpet = data.carpet && { ...data.carpet }
      state.climb = data.climb && { ...data.climb }
      for (const b of data.bombs) {
        addBomb(world, { ...b, position: new THREE.Vector3().fromArray(b.position), velocity: new THREE.Vector3().fromArray(b.velocity) })
      }
      for (const s of data.softened) {
        const unit = unitById(s.unit)
        if (unit) state.softened.set(unit, { count: s.count, at: s.at })
      }
      state.velocity.fromArray(data.velocity)
      state.lastPosition = data.lastPosition && new THREE.Vector3().fromArray(data.lastPosition)
    },

    dispose() {
      endClimb()
      for (const b of state.bombs) b.done = true
      state.bombs.length = 0
    },
  }
}
