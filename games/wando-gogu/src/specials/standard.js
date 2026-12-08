// The standard kit: rocket / turbo / shield. Every bot hero flies it (bot
// trees name these ids — see blockLibrary.js's fire-rocket/activate-turbo),
// and so does the player until a ship is picked.
import { fireRocket, activateTurbo, activateShield } from '../ai.js'
import { ROCKET_COOLDOWN_MS, TURBO_COOLDOWN_MS, SHIELD_COOLDOWN_MS } from '../config.js'

export function createStandardKit() {
  return {
    id: 'standard',
    name: 'Standard kit',
    abilities: [
      {
        id: 'rocket',
        name: 'Rocket',
        icon: '🚀',
        color: '#ffa03c',
        desc: 'A heavy single shot that explodes in a radius.',
        cooldownMs: ROCKET_COOLDOWN_MS,
        blockedByCollisionLockout: true,
        use: ({ hero, world, now, aimRay, target }) => fireRocket(hero, world, now, aimRay, target),
      },
      {
        id: 'turbo',
        name: 'Turbo',
        icon: '⚡',
        color: '#7cffb2',
        desc: 'Temporary speed boost.',
        cooldownMs: TURBO_COOLDOWN_MS,
        use: ({ hero, now }) => activateTurbo(hero, now),
      },
      {
        id: 'shield',
        name: 'Shield',
        icon: '🛡',
        color: '#cfd8ff',
        desc: 'Halves incoming damage for a few seconds.',
        cooldownMs: SHIELD_COOLDOWN_MS,
        use: ({ hero, now }) => activateShield(hero, now),
      },
    ],
  }
}
