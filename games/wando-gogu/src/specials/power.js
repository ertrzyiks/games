// Ability Power: how a hero's abilityPower stat (Hero.recomputeStats,
// from Reactor and Capacitor modules) strengthens its specials and role
// ability. 0.3 AP = +30% damage (and shield HP, absorb amounts...), +15%
// radius and +15% duration (config.js's ABILITY_POWER_*_SHARE).
import { ABILITY_POWER_RADIUS_SHARE, ABILITY_POWER_DURATION_SHARE } from '../config.js'

// Multiplier for damage and other amounts (shield HP, damage per second).
export function apDamage(unit) {
  return 1 + (unit?.abilityPower || 0)
}

// Multiplier for blast, taunt and hit radii.
export function apRadius(unit) {
  return 1 + (unit?.abilityPower || 0) * ABILITY_POWER_RADIUS_SHARE
}

// Multiplier for how long an effect lasts.
export function apDuration(unit) {
  return 1 + (unit?.abilityPower || 0) * ABILITY_POWER_DURATION_SHARE
}
