// The six tracked pilot stats and how they're labelled and formatted —
// shared by the pilot panel's stat rows and the shop's module badges, so a
// module's bonus always reads with the same icon as the stat it boosts.
// Shared between the player-stats panel (below the HP gauge) and the shop
// module rows, so a module's bonus always reads with the exact same icon
// as the stat it's boosting.
export const STAT_ICON = { attack: '⚔️', defense: '🛡️', fireRate: '🔥', speed: '💨', stamina: '❤️', abilityPower: '⚛️' }
// Which MODULE_CATALOG field feeds which stat icon, and how to format that
// field's raw value as a "+bonus" string — a fraction renders as a
// percentage (defense, fireRateReduction), everything else as a flat
// number. Order here is also the player-stats panel's row order.
export const STAT_FIELD = [
  { stat: 'attack', field: 'attack', format: (v) => `+${v}` },
  { stat: 'defense', field: 'defense', format: (v) => `+${Math.round(v * 100)}%` },
  { stat: 'fireRate', field: 'fireRateReduction', format: (v) => `+${Math.round(v * 100)}%` },
  { stat: 'speed', field: 'speed', format: (v) => `+${v}` },
  { stat: 'stamina', field: 'bonusMaxHp', format: (v) => `+${v}` },
  { stat: 'abilityPower', field: 'abilityPower', format: (v) => `+${Math.round(v * 100)}%` },
]
// How each player-stats panel value is rounded for display (to a number —
// base and bonus are both formatted this way, so "base + bonus" adds up
// exactly to what's shown) plus its unit suffix.
export const STAT_DISPLAY = {
  attack: { format: (v) => Math.round(v), unit: '' },
  defense: { format: (v) => Math.round(v * 100), unit: '%' },
  fireRate: { format: (v) => Math.round(v * 10) / 10, unit: '/s' },
  speed: { format: (v) => Math.round(v * 10) / 10, unit: '' },
  stamina: { format: (v) => Math.round(v), unit: '' },
  // Shown as the specials' total strength: 100% base, "100 + 30%" with modules.
  abilityPower: { format: (v) => Math.round(v * 100), unit: '%' },
}
// A module's own bonus badges — e.g. a Plated Hull (defense: 0.08) reads
// as "🛡️ +8%". Modules with no field in STAT_FIELD (Cooldown Coil, Salvage
// Scanner) get none, since cooldown/gold-gain aren't among the 5 tracked
// player stats.
export function moduleStatBadges(mod) {
  const badges = STAT_FIELD.filter((s) => mod[s.field]).map((s) => `${STAT_ICON[s.stat]} ${s.format(mod[s.field])}`)
  if (mod.xp) badges.push(`✨ +${mod.xp} XP`) // consumables like the Tome of Experience
  return badges.join('  ')
}
export const STAT_LABEL = {
  attack: 'Attack',
  defense: 'Defense',
  fireRate: 'Fire Rate',
  speed: 'Speed',
  stamina: 'Stamina',
  abilityPower: 'Ability Power',
}
