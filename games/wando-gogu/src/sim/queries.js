// Spatial queries over a list of candidate units. Pure functions, so the
// Simulation (which narrows the candidates with its spatial grid first)
// and tests share one implementation. Dead candidates are skipped.

// Nearest living enemy of `unit` within `radius`, with optional filters
// (used by blockLibrary.js's Move/Attack):
//   unitType      'hero' | 'mob' | 'tower' | 'base' | 'player' | 'any'.
//                 'player' matches the piloted hero specifically.
//   attackingKind only candidates whose own currentTarget is of this kind
//                 (e.g. heroes currently attacking one of our towers).
//   hpBelowPct    only candidates at or below this % of their max HP
//                 ('100' = no filter).
// Ties go to the candidate seen last.
//
// A unit flagged `outOfReach` (Strato Bomber's Climb Out) can only be
// picked by heroes.
//
// A taunted unit (`unit.tauntedBy`, set by Hardlight Bastion's Challenge
// Pylon — specials/bastion.js) gets its taunter whenever it's in range,
// whatever the filters ask for.
export function nearestEnemyInRadius(candidates, unit, radius, unitType, attackingKind, hpBelowPct) {
  const taunter = unit.tauntedBy
  if (taunter && taunter.alive && taunter.team !== unit.team && unit.distanceTo(taunter) <= radius) return taunter
  let nearest = null
  let nearestDist = radius
  const hpLimit = hpBelowPct && hpBelowPct !== '100' ? Number(hpBelowPct) : null
  for (let i = 0; i < candidates.length; i++) {
    const other = candidates[i]
    if (!other.alive || other.team === unit.team || other === unit) continue
    // Climbed out of reach (Strato Bomber): only heroes can still pick it.
    if (other.outOfReach && unit.kind !== 'hero') continue
    if (unitType && unitType !== 'any') {
      const matches = unitType === 'player' ? other.isPlayer : other.kind === unitType
      if (!matches) continue
    }
    if (attackingKind && attackingKind !== 'any' && other.currentTarget?.kind !== attackingKind) continue
    if (hpLimit !== null && (other.hp / other.maxHp) * 100 > hpLimit) continue
    const dist = unit.distanceTo(other)
    if (dist <= nearestDist) {
      nearest = other
      nearestDist = dist
    }
  }
  return nearest
}

export function unitsInRadius(candidates, position, radius, team) {
  return candidates.filter((u) => u.alive && u.team === team && u.position.distanceTo(position) <= radius)
}
