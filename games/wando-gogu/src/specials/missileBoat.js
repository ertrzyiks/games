// Striker kit — Missile Boat Mk II (design round 2, r2-08): a missile
// platform fed by accuracy. Every one of your gun's bolts that lands
// paints a lock on what it hit; the salvo sends one homing missile per
// lock. Flares pull bot fire off you and kick you clear; the cluster
// warhead splits over the target.
//
//   1 Painted Salvo     one homing missile per painted lock (max 6)
//   2 Flare Break       2 s of decoy flares + a backward kick
//   3 Cluster Warhead   heavy missile that bursts into 8 bomblets
//
// Combos: Hot Exit (salvo while your flares are up fires 3 extra
// missiles) and Smart Cluster (with locks painted, the bomblets home onto
// the painted targets).
import * as THREE from 'three'
import { random } from '../rng.js'
import { aimLine, fanDirection, enemiesInCylinder } from './common.js'
import { apDamage, apRadius, apDuration } from './power.js'

export const MISSILE_BOAT = {
  salvo: {
    cooldownMs: 10000,
    maxLocks: 6,
    lockTtlMs: 6000,
    damage: 30,
    speed: 42,
    turnRate: 3.5, // rad/s
    range: 120,
    dumbFire: 2, // missiles fired straight ahead with no locks
  },
  flare: { cooldownMs: 12000, decoyMs: 2000, behind: 5, kickDistance: 12, kickMs: 250, burnDamage: 20, burnRadius: 5 },
  hotExitMissiles: 3,
  cluster: {
    cooldownMs: 14000,
    speed: 36,
    range: 80,
    proximity: 1.5,
    bomblets: 8,
    spread: 12,
    bombletSpeed: 24,
    bombletDamage: 25,
    bombletRadius: 3.5,
    structureMult: 1.5,
  },
}

export function createMissileBoatKit(hero) {
  // Painted locks: target -> { count, until, visual }.
  const paints = new Map()

  function lockCount() {
    let n = 0
    for (const p of paints.values()) n += p.count
    return n
  }

  // A new lock on `target`, with its marker (effects.trackVisual).
  function addPaint(world, target, count, until) {
    const visual = { kind: 'lock', unit: target, count, done: false }
    paints.set(target, { count, until, visual })
    world.effects.trackVisual?.(visual)
  }

  function clearPaint(target) {
    const p = paints.get(target)
    if (!p) return
    p.visual.done = true
    paints.delete(target)
  }

  function clearAllPaints() {
    for (const target of [...paints.keys()]) clearPaint(target)
  }

  function fireMissile(world, now, origin, direction, target) {
    const s = MISSILE_BOAT.salvo
    world.projectiles.fire({
      owner: hero,
      kind: 'missile',
      origin,
      direction,
      speed: s.speed,
      radius: 0.35,
      maxRange: s.range,
      damage: s.damage * apDamage(hero),
      homing: target ? { target, turnRate: s.turnRate } : null,
      onImpact: (point) => world.effects.spawnExplosion(point),
    })
  }

  const salvo = {
    id: 'painted-salvo',
    name: 'Painted Salvo',
    icon: '🎯',
    color: '#ff5a7a',
    desc: 'Every bolt that lands paints a lock (max 6). Fire one homing missile per lock; with none, 2 fire straight ahead.',
    cooldownMs: MISSILE_BOAT.salvo.cooldownMs,
    use({ world, now, aimRay, target }) {
      const { origin, forward } = aimLine(hero, aimRay)
      const launch = hero.position.clone()
      const targets = []
      for (const [t, p] of paints) for (let i = 0; i < p.count; i++) if (t.alive) targets.push(t)
      // A bot passes its current target instead of painting.
      if (!targets.length && target?.alive) targets.push(target, target)
      // Hot Exit: launching through your own flares adds missiles.
      const hotExit = hero.decoy && now < hero.decoy.until
      if (hotExit) {
        const extra = targets.length ? targets : [null]
        for (let i = 0; i < MISSILE_BOAT.hotExitMissiles; i++) targets.push(extra[i % extra.length])
      }
      if (!targets.length) {
        for (let i = 0; i < MISSILE_BOAT.salvo.dumbFire; i++) {
          fireMissile(world, now, origin.clone(), fanDirection(forward, i === 0 ? -3 : 3), null)
        }
      } else {
        // Fan the launch so the volley visibly spreads before it homes in.
        targets.forEach((t, i) => {
          const spreadYaw = (i - (targets.length - 1) / 2) * 9
          fireMissile(world, now, launch.clone(), fanDirection(forward, spreadYaw, 8), t)
        })
      }
      clearAllPaints()
      return true
    },
  }

  const flare = {
    id: 'flare-break',
    name: 'Flare Break',
    icon: '🎆',
    color: '#ffd35a',
    desc: 'Drop decoy flares: for 2 s enemy shots aim at them, not you. Kicks you 12 u backward; flares burn what they touch.',
    cooldownMs: MISSILE_BOAT.flare.cooldownMs,
    use({ world, now }) {
      const f = MISSILE_BOAT.flare
      const forward = hero.getForwardVector()
      const point = hero.position.clone().addScaledVector(forward, -f.behind)
      const decoyMs = f.decoyMs * apDuration(hero)
      hero.decoy = { point, until: now + decoyMs }
      hero.dash = { dir: forward.clone().negate(), speed: f.kickDistance / (f.kickMs / 1000), until: now + f.kickMs }
      const burnRadius = f.burnRadius * apRadius(hero)
      for (const u of enemiesInCylinder(world, point, burnRadius, hero.team, burnRadius)) {
        u.takeDamage(f.burnDamage * apDamage(hero), hero, now)
      }
      world.effects.trackVisual?.({ kind: 'flares', position: point, until: now + decoyMs })
      return true
    },
  }

  const cluster = {
    id: 'cluster-warhead',
    name: 'Cluster Warhead',
    icon: '💣',
    color: '#ff9b3c',
    desc: 'A heavy missile along your aim that bursts into 8 bomblets over 12 u (×1.5 vs structures). Bomblets home on painted targets.',
    cooldownMs: MISSILE_BOAT.cluster.cooldownMs,
    use({ world, now, aimRay, target }) {
      const c = MISSILE_BOAT.cluster
      const { origin, forward } = aimLine(hero, aimRay)
      let direction = forward
      if (!aimRay && target?.alive) direction = target.position.clone().sub(hero.position).normalize()
      world.projectiles.fire({
        owner: hero,
        kind: 'rocket',
        origin,
        direction,
        speed: c.speed,
        radius: c.proximity,
        maxRange: c.range,
        damage: 0,
        visualOrigin: aimRay ? hero.position.clone() : undefined,
        onImpact: (point, _hit, at) => burst(world, point, at),
      })
      return true
    },
  }

  // The warhead's split: bomblets toward random points around the burst —
  // or, with locks painted (Smart Cluster), homing onto those targets.
  function burst(world, point, now) {
    const c = MISSILE_BOAT.cluster
    const spread = c.spread * apRadius(hero)
    const bombletRadius = c.bombletRadius * apRadius(hero)
    const bombletDamage = c.bombletDamage * apDamage(hero)
    world.effects.spawnBlast?.(point, 3, 0xff9b3c)
    const painted = [...paints.keys()].filter((t) => t.alive)
    for (let i = 0; i < c.bomblets; i++) {
      const homingTarget = painted.length ? painted[i % painted.length] : null
      const angle = random() * Math.PI * 2
      const dist = Math.sqrt(random()) * spread
      const aimAt = homingTarget
        ? homingTarget.position.clone()
        : point.clone().add(new THREE.Vector3(Math.cos(angle) * dist, 0, Math.sin(angle) * dist))
      const toAim = aimAt.clone().sub(point)
      const range = Math.max(2, toAim.length())
      world.projectiles.fire({
        owner: hero,
        kind: 'bomblet',
        origin: point.clone(),
        direction: toAim.lengthSq() > 1e-6 ? toAim.normalize() : new THREE.Vector3(0, -1, 0),
        speed: c.bombletSpeed,
        radius: 0.6,
        maxRange: homingTarget ? range * 2 + 10 : range,
        damage: 0,
        homing: homingTarget ? { target: homingTarget, turnRate: 6 } : null,
        onImpact: (at, _hit, impactAt) => {
          world.effects.spawnExplosion(at)
          for (const u of enemiesInCylinder(world, at, bombletRadius, hero.team, bombletRadius + 2)) {
            const structure = u.kind === 'tower' || u.kind === 'base'
            u.takeDamage(bombletDamage * (structure ? c.structureMult : 1), hero, impactAt)
          }
        },
      })
    }
  }

  return {
    id: 'drone',
    name: 'Missile Boat',
    abilities: [salvo, flare, cluster],
    paints,

    onGunHit(target, now, world) {
      if (!target?.alive || target.team === hero.team) return
      const existing = paints.get(target)
      if (existing) existing.until = now + MISSILE_BOAT.salvo.lockTtlMs
      if (lockCount() >= MISSILE_BOAT.salvo.maxLocks) return
      if (existing) existing.count += 1
      else addPaint(world, target, 1, now + MISSILE_BOAT.salvo.lockTtlMs)
      const p = paints.get(target)
      p.visual.count = p.count
    },

    update(world, dt, now) {
      for (const [t, p] of paints) if (!t.alive || now >= p.until || !hero.alive) clearPaint(t)
    },

    badges() {
      const n = lockCount()
      return [n ? `${n}` : null, null, null]
    },

    // Only the locks: the flares are a visual (the decoy itself is the
    // hero's, saved with it) and missiles in flight aren't carried over.
    toSave(ref) {
      const locks = []
      for (const [target, p] of paints) {
        const id = ref(target)
        if (id !== null) locks.push({ target: id, count: p.count, until: p.until })
      }
      return { locks }
    },

    restoreSave(data, { unitById, world }) {
      for (const lock of data.locks) {
        const target = unitById(lock.target)
        if (target) addPaint(world, target, lock.count, lock.until)
      }
    },

    dispose: clearAllPaints,
  }
}
