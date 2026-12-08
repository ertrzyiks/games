// Escort kit — Wingman Hornets: a wing of 4 small drones that always fly
// in formation beside you and take your orders. On their own they fire
// light covering shots at enemies near you; the specials tell them what
// to do. Lost hornets rebuild one at a time.
//
//   1 Mirror Fire   for 8 s every hornet copies each bolt you fire
//   2 Screen        for 3 s hornets throw themselves in front of hits
//                   (each absorbs up to 60 and is destroyed doing it)
//   3 Dive Strike   every hornet dives the target under your crosshair
//                   and explodes
//
// Combos: Formation Strike (dive within 2 s of a Mirror Fire order: +50%
// damage), Tight Formation (screen during Mirror Fire: hornets absorb
// twice as much) and Last Stand (dive while screening: the hornets blow
// up in a ring around you instead).
import * as THREE from 'three'
import { aimLine, aimedEnemy, enemiesInCylinder } from './common.js'
import { apDamage, apRadius, apDuration } from './power.js'
import { hitCenterOf } from '../projectiles.js'
import { saveTime, loadTime } from '../sim/saveData.js'

export const WINGMAN = {
  count: 4,
  rebuildMs: 3000,
  // Formation slots in the ship's frame: [right, up, back] in units —
  // a little ahead of and above the ship, so the chase camera sees them.
  slots: [
    [-3.5, 1.6, -8],
    [3.5, 1.6, -8],
    [-6.5, 1, -5],
    [6.5, 1, -5],
  ],
  followRate: 10, // how fast hornets close on their slot (1/s)
  cover: { range: 26, intervalMs: 1100, damage: 5, speed: 60 },
  mirror: { cooldownMs: 10000, durationMs: 8000, share: 0.5, aimDistance: 50 },
  screen: { cooldownMs: 8000, durationMs: 3000, absorb: 60, radius: 2.2 },
  dive: { cooldownMs: 12000, speed: 48, damage: 40, radius: 4, maxMs: 2500, coneDeg: 10, range: 90, lostDistance: 40 },
  formationStrike: { windowMs: 2000, mult: 1.5 },
  tightFormationMult: 2,
  lastStand: { radius: 7 },
}

const UP = new THREE.Vector3(0, 1, 0)
const _f = new THREE.Vector3()
const _r = new THREE.Vector3()
const _u = new THREE.Vector3()
const _p = new THREE.Vector3()

export function createWingmanKit(hero) {
  const state = {
    hornets: [], // { slot, position, heading, mode: 'wing'|'screen'|'dive', absorb, lastCoverAt, dive, visual }
    lastRebuildAt: -Infinity,
    mirrorUntil: 0,
    mirrorStartedAt: -Infinity,
    screenUntil: 0,
    world: null,
    refill: true, // spawn the full wing on the next tick (pick, respawn)
  }

  // The world point a formation slot sits at right now.
  function slotPoint(slot, out) {
    hero.getForwardVector(_f)
    _r.crossVectors(_f, UP)
    if (_r.lengthSq() < 1e-6) _r.set(1, 0, 0)
    _r.normalize()
    _u.crossVectors(_r, _f).normalize()
    const [x, y, back] = WINGMAN.slots[slot]
    return out.copy(hero.position).addScaledVector(_r, x).addScaledVector(_u, y).addScaledVector(_f, -back)
  }

  // A screening hornet sits just ahead of the ship instead.
  function screenPoint(slot, now, out) {
    hero.getForwardVector(_f)
    const angle = (slot / WINGMAN.count) * Math.PI * 2 + now / 260
    _r.crossVectors(_f, UP).normalize()
    _u.crossVectors(_r, _f).normalize()
    const rad = WINGMAN.screen.radius
    return out
      .copy(hero.position)
      .addScaledVector(_f, 2.2)
      .addScaledVector(_r, Math.cos(angle) * rad)
      .addScaledVector(_u, Math.sin(angle) * rad)
  }

  function freeSlot() {
    for (let i = 0; i < WINGMAN.count; i++) if (!state.hornets.some((h) => h.slot === i)) return i
    return -1
  }

  // Adds a hornet to the wing; it's its own visual too (effects.trackVisual).
  function addHornet(world, { slot, position, heading, mode = 'wing', absorb = 0, lastCoverAt = -Infinity, dive = null }) {
    const h = { kind: 'hornet', slot, position, heading, team: hero.team, mode, absorb, lastCoverAt, dive, done: false }
    state.hornets.push(h)
    world.effects.trackVisual?.(h)
    return h
  }

  function spawnHornet(world, slot) {
    return addHornet(world, { slot, position: slotPoint(slot, new THREE.Vector3()), heading: hero.getForwardVector() })
  }

  function removeHornet(h) {
    h.done = true
    const i = state.hornets.indexOf(h)
    if (i !== -1) state.hornets.splice(i, 1)
  }

  function wingCount() {
    return state.hornets.filter((h) => h.mode !== 'dive').length
  }

  function blast(world, point, damage, radius, now) {
    world.effects.spawnBlast?.(point, radius, 0xffc23d)
    world.effects.spawnExplosion?.(point.clone())
    for (const u of enemiesInCylinder(world, point, radius, hero.team, radius + 2)) u.takeDamage(damage, hero, now)
  }

  // The enemy nearest the crosshair line, for Dive Strike.
  function diveTarget(world, aimRay, target) {
    return aimedEnemy(world, hero, aimRay, target, WINGMAN.dive)
  }

  const mirror = {
    id: 'mirror-fire',
    name: 'Mirror Fire',
    icon: '🛩',
    color: '#ffc23d',
    desc: 'Order the wing to copy your gun: for 8 s every hornet fires along with you at 50% damage.',
    cooldownMs: WINGMAN.mirror.cooldownMs,
    use({ now }) {
      if (!wingCount()) return false
      state.mirrorUntil = now + WINGMAN.mirror.durationMs * apDuration(hero)
      state.mirrorStartedAt = now
      return true
    },
  }

  const screen = {
    id: 'screen',
    name: 'Screen',
    icon: '🧱',
    color: '#6fd3ff',
    desc: 'For 3 s the hornets throw themselves in front of every hit: each soaks up to 60 damage and is lost doing it.',
    cooldownMs: WINGMAN.screen.cooldownMs,
    use({ now }) {
      const wing = state.hornets.filter((h) => h.mode === 'wing')
      if (!wing.length) return false
      // Tight Formation: screening while mirroring doubles what each soaks.
      const tight = now < state.mirrorUntil ? WINGMAN.tightFormationMult : 1
      for (const h of wing) {
        h.mode = 'screen'
        h.absorb = WINGMAN.screen.absorb * apDamage(hero) * tight
      }
      state.screenUntil = now + WINGMAN.screen.durationMs * apDuration(hero)
      return true
    },
  }

  const dive = {
    id: 'dive-strike',
    name: 'Dive Strike',
    icon: '🎯',
    color: '#ff6a3d',
    desc: 'Every hornet dives the enemy under your crosshair and explodes for 40 (4 u). They rebuild one per 3 s.',
    cooldownMs: WINGMAN.dive.cooldownMs,
    use({ world, now, aimRay, target }) {
      const wing = state.hornets.filter((h) => h.mode !== 'dive')
      if (!wing.length) return false
      const d = WINGMAN.dive
      const formation = now - state.mirrorStartedAt <= WINGMAN.formationStrike.windowMs ? WINGMAN.formationStrike.mult : 1
      const damage = d.damage * apDamage(hero) * formation
      const radius = d.radius * apRadius(hero)
      // Last Stand: diving while screening detonates the wing around you.
      if (now < state.screenUntil) {
        for (const h of wing) {
          blast(world, h.position, damage, WINGMAN.lastStand.radius * apRadius(hero), now)
          removeHornet(h)
        }
        state.screenUntil = 0
        state.lastRebuildAt = now
        return true
      }
      const victim = diveTarget(world, aimRay, target)
      const { origin, forward } = aimLine(hero, aimRay)
      const point = origin.clone().addScaledVector(forward, d.lostDistance)
      for (const h of wing) {
        h.mode = 'dive'
        h.dive = { target: victim, point: point.clone(), until: now + d.maxMs, damage, radius }
      }
      state.lastRebuildAt = now
      return true
    },
  }

  function step(h, goal, rate, dt) {
    const k = 1 - Math.exp(-rate * dt)
    _p.subVectors(goal, h.position)
    if (_p.lengthSq() > 1e-6) h.heading.lerp(_p.clone().normalize(), Math.min(1, k * 1.5)).normalize()
    h.position.addScaledVector(_p, k)
  }

  return {
    id: 'wingman',
    name: 'Wingman Hornets',
    abilities: [mirror, screen, dive],
    state,

    update(world, dt, now) {
      state.world = world
      if (!hero.alive) {
        for (const h of [...state.hornets]) if (h.mode !== 'dive') removeHornet(h)
        state.lastRebuildAt = now
        return
      }
      if (state.refill) {
        state.refill = false
        for (let slot = freeSlot(); slot !== -1; slot = freeSlot()) spawnHornet(world, slot)
        state.lastRebuildAt = now
      }
      // Rebuild one hornet at a time while the wing is short.
      if (state.hornets.length < WINGMAN.count && now - state.lastRebuildAt >= WINGMAN.rebuildMs) {
        const slot = freeSlot()
        if (slot !== -1) spawnHornet(world, slot)
        state.lastRebuildAt = now
      }
      if (state.screenUntil && now >= state.screenUntil) {
        state.screenUntil = 0
        for (const h of state.hornets) if (h.mode === 'screen') h.mode = 'wing'
      }
      const cover = WINGMAN.cover
      for (const h of [...state.hornets]) {
        if (h.mode === 'wing') {
          step(h, slotPoint(h.slot, _p.clone()), WINGMAN.followRate, dt)
          // Covering fire: a light shot at the nearest enemy near you.
          if (now - h.lastCoverAt >= cover.intervalMs) {
            const foe = world.nearestEnemyInRadius(hero, cover.range)
            if (foe) {
              h.lastCoverAt = now
              const dir = hitCenterOf(foe, new THREE.Vector3()).sub(h.position).normalize()
              world.projectiles.fire({
                owner: hero,
                origin: h.position.clone(),
                direction: dir,
                speed: cover.speed,
                radius: 0.15,
                maxRange: cover.range + 8,
                damage: cover.damage * apDamage(hero),
              })
            }
          }
        } else if (h.mode === 'screen') {
          step(h, screenPoint(h.slot, now, _p.clone()), WINGMAN.followRate * 2, dt)
        } else if (h.mode === 'dive') {
          const dv = h.dive
          const goal = dv.target?.alive ? hitCenterOf(dv.target, new THREE.Vector3()) : dv.point
          const toGoal = goal.clone().sub(h.position)
          const dist = toGoal.length()
          const move = WINGMAN.dive.speed * dt
          if (dist <= Math.max(1.2, move) || now >= dv.until) {
            h.position.copy(dist <= move ? goal : h.position)
            blast(world, h.position, dv.damage, dv.radius, now)
            removeHornet(h)
            continue
          }
          h.heading.copy(toGoal.normalize())
          h.position.addScaledVector(h.heading, move)
        }
      }
    },

    // Mirror Fire: each wing hornet copies the bolt toward the crosshair.
    onGunFire(aimRay, now, world) {
      if (now >= state.mirrorUntil) return
      const { origin, forward } = aimLine(hero, aimRay)
      const aimPoint = origin.addScaledVector(forward, WINGMAN.mirror.aimDistance)
      for (const h of state.hornets) {
        if (h.mode !== 'wing') continue
        world.projectiles.fire({
          owner: hero,
          origin: h.position.clone(),
          direction: aimPoint.clone().sub(h.position).normalize(),
          speed: 70,
          radius: 0.15,
          maxRange: hero.attackRange,
          damage: hero.damage * WINGMAN.mirror.share,
        })
      }
    },

    // Screen: screening hornets soak damage before the hull does.
    modifyIncomingDamage(amount, attacker, now) {
      if (now >= state.screenUntil) return amount
      for (const h of state.hornets) {
        if (amount <= 0) break
        if (h.mode !== 'screen') continue
        const soaked = Math.min(h.absorb, amount)
        h.absorb -= soaked
        amount -= soaked
        if (h.absorb <= 0) {
          state.world?.effects.spawnExplosion?.(h.position.clone())
          removeHornet(h)
          state.lastRebuildAt = now
        }
      }
      return amount
    },

    badges(now) {
      const wing = wingCount()
      return [
        now < state.mirrorUntil ? `${Math.ceil((state.mirrorUntil - now) / 1000)}s` : `${wing}`,
        null,
        null,
      ]
    },

    onRespawn() {
      state.refill = true
    },

    // A diving hornet whose target has left the match keeps its fallback
    // point, as it would have once the target died.
    toSave(ref) {
      return {
        hornets: state.hornets.map((h) => ({
          slot: h.slot,
          position: h.position.toArray(),
          heading: h.heading.toArray(),
          mode: h.mode,
          absorb: h.absorb,
          lastCoverAt: saveTime(h.lastCoverAt),
          dive: h.dive && { target: ref(h.dive.target), point: h.dive.point.toArray(), until: h.dive.until, damage: h.dive.damage, radius: h.dive.radius },
        })),
        lastRebuildAt: saveTime(state.lastRebuildAt),
        mirrorUntil: state.mirrorUntil,
        mirrorStartedAt: saveTime(state.mirrorStartedAt),
        screenUntil: state.screenUntil,
        refill: state.refill,
      }
    },

    restoreSave(data, { unitById, world }) {
      state.world = world
      for (const h of data.hornets) {
        addHornet(world, {
          ...h,
          position: new THREE.Vector3().fromArray(h.position),
          heading: new THREE.Vector3().fromArray(h.heading),
          lastCoverAt: loadTime(h.lastCoverAt),
          dive: h.dive && { ...h.dive, target: unitById(h.dive.target), point: new THREE.Vector3().fromArray(h.dive.point) },
        })
      }
      state.lastRebuildAt = loadTime(data.lastRebuildAt)
      state.mirrorUntil = data.mirrorUntil
      state.mirrorStartedAt = loadTime(data.mirrorStartedAt)
      state.screenUntil = data.screenUntil
      state.refill = data.refill
    },

    dispose() {
      for (const h of [...state.hornets]) removeHornet(h)
    },
  }
}
