// Spatial queries over a list of living units. Pure functions, so the
// Simulation, the editor sandbox and tests all share one implementation.

// Nearest living enemy of `unit` within `radius`, with optional filters
// (used by blockLibrary.js's Move/Attack):
//   unitType      'hero' | 'mob' | 'tower' | 'base' | 'player' | 'any'.
//                 'player' matches the piloted hero specifically.
//   attackingKind only candidates whose own currentTarget is of this kind
//                 (e.g. heroes currently attacking one of our towers).
//   hpBelowPct    only candidates at or below this % of their max HP
//                 ('100' = no filter).
export function nearestEnemyInRadius(alive, unit, radius, unitType, attackingKind, hpBelowPct) {
  let nearest = null
  let nearestDist = radius
  for (const other of alive) {
    if (other.team === unit.team || other === unit) continue
    if (unitType && unitType !== 'any') {
      const matches = unitType === 'player' ? other.isPlayer : other.kind === unitType
      if (!matches) continue
    }
    if (attackingKind && attackingKind !== 'any' && other.currentTarget?.kind !== attackingKind) continue
    if (hpBelowPct && hpBelowPct !== '100' && (other.hp / other.maxHp) * 100 > Number(hpBelowPct)) continue
    const dist = unit.distanceTo(other)
    if (dist <= nearestDist) {
      nearest = other
      nearestDist = dist
    }
  }
  return nearest
}

export function unitsInRadius(alive, position, radius, team) {
  return alive.filter((u) => u.team === team && u.position.distanceTo(position) <= radius)
}
