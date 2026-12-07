// The player's camera and death sequence. A third-person chase camera
// follows the player's ship; when she dies she falls to the ground, the
// camera cuts to an external crash-site view, counts down and respawns
// her. Driven here rather than through Hero's generic respawn timer
// because it needs the camera — see
// .scratch/wando-gogu-arts/issues/06-controls-camera.md.
import * as THREE from 'three'
import { CRASH_FALL_MS, RESPAWN_MS } from '../config.js'

// Behind and above the ship so the whole of it stays in view.
const CHASE_DISTANCE = 7
const CHASE_HEIGHT = 3
const CRASH_VIEW_OFFSET = new THREE.Vector3(6, 9, 9)

export function createPilotCamera(camera, hero) {
  let crash = null // null outside the death sequence
  let wasAlive = true
  const _camPos = new THREE.Vector3()
  const _lookAt = new THREE.Vector3()
  const _forward = new THREE.Vector3()

  function startCrash(now) {
    hero.mesh.visible = true
    // Same nose-along-heading convention as Hero.faceForward, level; YXZ so
    // the nose-dive below pitches about the ship's own wing axis.
    hero.mesh.rotation.set(0, -hero.yaw, 0, 'YXZ')
    crash = { phase: 'falling', fallStart: now, startY: hero.position.y }
  }

  function updateCrash(now, dt) {
    if (crash.phase === 'falling') {
      const t = Math.min(1, (now - crash.fallStart) / CRASH_FALL_MS)
      const eased = t * t
      const forward = hero.getForwardVector(_forward)
      hero.position.x += forward.x * hero.speed * (1 - t) * dt
      hero.position.z += forward.z * hero.speed * (1 - t) * dt
      hero.position.y = crash.startY * (1 - eased)
      hero.mesh.rotation.x = -eased * 1.1
      if (t >= 1) {
        hero.position.y = 0.3
        crash.phase = 'grounded'
        crash.crashPoint = hero.position.clone()
        crash.countdownStart = now
      }
      // She's dead, so World.syncMeshes skips her — the fall is synced here.
      hero.syncMesh()
    } else if (now - crash.countdownStart >= RESPAWN_MS) {
      hero.respawn(now)
      hero.mesh.rotation.set(0, 0, 0)
      crash = null
    }
  }

  return {
    get crashed() {
      return crash !== null
    },
    // Seconds left on the grounded countdown, or null.
    respawnSeconds(now) {
      return crash?.phase === 'grounded' ? Math.ceil((RESPAWN_MS - (now - crash.countdownStart)) / 1000) : null
    },
    update(now, dt) {
      if (wasAlive && !hero.alive) startCrash(now)
      wasAlive = hero.alive
      if (crash) updateCrash(now, dt)

      // Visible third-person ship: nose along its flight direction, so it
      // reads as flying rather than sliding.
      if (hero.alive) hero.faceForward()

      if (hero.alive || crash?.phase === 'falling') {
        // Looking past the ship rather than at it puts it low in frame.
        // Shot accuracy doesn't depend on this: shots raycast from the
        // camera's own view ray (see ai.js's manualAttack).
        const forward = hero.getForwardVector(_forward)
        _camPos.copy(hero.position).addScaledVector(forward, -CHASE_DISTANCE)
        _camPos.y += CHASE_HEIGHT
        camera.position.copy(_camPos)
        camera.lookAt(_lookAt.copy(_camPos).add(forward))
      } else if (crash?.phase === 'grounded') {
        camera.position.copy(crash.crashPoint).add(CRASH_VIEW_OFFSET)
        camera.lookAt(crash.crashPoint)
      }
    },
  }
}
