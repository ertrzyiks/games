// A uniform grid over the ground plane (x/z) for "who is near this point"
// lookups, so a query touches only the cells around it instead of every
// unit in the match. Rebuilt from scratch whenever the indexed units may
// have moved (Simulation does this a few times per tick — O(n) each), and
// queries widen their radius by the caller's slack to cover movement
// since the last rebuild. Cell arrays are reused between rebuilds, so a
// steady-state tick allocates nothing.
//
// It only gathers candidates; callers still check exact distances.

const OFFSET = 1 << 11 // cell coordinates are shifted into 0..4095
const SPAN = 1 << 12

export class SpatialGrid {
  constructor(cellSize) {
    this.cellSize = cellSize
    this._cells = new Map() // numeric key -> array of units
    this._used = [] // cells holding at least one unit since the last clear
  }

  _key(cx, cz) {
    return (cx + OFFSET) * SPAN + (cz + OFFSET)
  }

  clear() {
    for (const cell of this._used) cell.length = 0
    this._used.length = 0
  }

  insert(unit) {
    const key = this._key(Math.floor(unit.position.x / this.cellSize), Math.floor(unit.position.z / this.cellSize))
    let cell = this._cells.get(key)
    if (!cell) {
      cell = []
      this._cells.set(key, cell)
    }
    if (cell.length === 0) this._used.push(cell)
    cell.push(unit)
  }

  // Re-indexes `units`, skipping dead ones.
  rebuild(units) {
    this.clear()
    for (const unit of units) if (unit.alive) this.insert(unit)
  }

  // Appends to `out` every indexed unit in a cell overlapping the square
  // around (x, z) with half-size `radius`. Returns `out`.
  query(x, z, radius, out) {
    const cs = this.cellSize
    const x0 = Math.floor((x - radius) / cs)
    const x1 = Math.floor((x + radius) / cs)
    const z0 = Math.floor((z - radius) / cs)
    const z1 = Math.floor((z + radius) / cs)
    // A huge (or Infinity — 'unlimited' radius) query covers more cells
    // than are occupied: just return everything.
    if (!((x1 - x0 + 1) * (z1 - z0 + 1) <= this._used.length)) {
      for (const cell of this._used) for (let i = 0; i < cell.length; i++) out.push(cell[i])
      return out
    }
    for (let cx = x0; cx <= x1; cx++) {
      for (let cz = z0; cz <= z1; cz++) {
        const cell = this._cells.get(this._key(cx, cz))
        if (cell) for (let i = 0; i < cell.length; i++) out.push(cell[i])
      }
    }
    return out
  }
}
