// A hero's progression and gear: gold, XP and level, unspent ability
// points, each special ability's tier, and equipped modules. Every hero
// has one — the player and AI heroes earn gold and XP by the same rules
// (Simulation's rewards) and level the same way. Only spending differs:
// today only the player shops and spends ability points.
//
// `abilitiesMustBeUnlocked`: when true (the player), rocket/turbo/shield
// are unusable until an ability point raises them to tier 1. AI heroes
// don't spend points, so theirs are unrestricted and their tree's own
// cooldown param applies (see Simulation.specialCooldownMs).
import {
  MAX_LEVEL,
  xpForLevel,
  ABILITY_IDS,
  ABILITY_MAX_TIER,
  ABILITY_POINTS_PER_LEVEL,
  INVENTORY_SIZE,
  MODULE_SELL_SHARE,
  MODULE_MAX_OWNED,
  MODULE_CATALOG,
} from '../config.js'

export class Loadout {
  constructor({ abilitiesMustBeUnlocked = false } = {}) {
    this.abilitiesMustBeUnlocked = abilitiesMustBeUnlocked
    this.gold = 0
    this.xp = 0
    this.level = 1
    this.abilityPoints = 0
    // 0 = locked, up to ABILITY_MAX_TIER — see config.js's ABILITY_IDS.
    this.abilityTiers = Object.fromEntries(ABILITY_IDS.map((id) => [id, 0]))
    // A flat list of INVENTORY_SIZE slots, each null or { def, paid }:
    // def is the MODULE_CATALOG entry, paid what it cost (sell refunds
    // MODULE_SELL_SHARE of that).
    this.modules = new Array(INVENTORY_SIZE).fill(null)
  }

  // Plain data for a saved match. Modules are written down by id and looked
  // up in MODULE_CATALOG again on restore, so a module's stats always come
  // from the current config, not from the save.
  toSave() {
    return {
      gold: this.gold,
      xp: this.xp,
      level: this.level,
      abilityPoints: this.abilityPoints,
      abilityTiers: { ...this.abilityTiers },
      modules: this.modules.map((m) => (m ? { id: m.def.id, paid: m.paid } : null)),
    }
  }

  // Loads toSave()'s data into this (fresh) loadout. Lenient about a save
  // that no longer fits the config: a module that's gone from the catalog,
  // or doesn't fit the inventory any more, is refunded what was paid for
  // it; tiers for abilities that no longer exist are dropped, and level
  // and tiers are clamped to the current limits.
  restoreSave(data) {
    this.gold = data.gold
    this.xp = data.xp
    this.level = Math.max(1, Math.min(MAX_LEVEL, data.level))
    this.abilityPoints = data.abilityPoints
    for (const id of ABILITY_IDS) {
      this.abilityTiers[id] = Math.max(0, Math.min(ABILITY_MAX_TIER, data.abilityTiers?.[id] ?? 0))
    }
    this.modules.fill(null)
    let slot = 0
    for (const saved of data.modules ?? []) {
      if (!saved) {
        slot++
        continue
      }
      const def = MODULE_CATALOG.find((m) => m.id === saved.id)
      if (def && !def.consumable && slot < INVENTORY_SIZE) this.modules[slot++] = { def, paid: saved.paid }
      else this.gold += saved.paid
    }
  }

  // Every equipped module's catalog entry, in slot order.
  equippedList() {
    return this.modules.filter(Boolean).map((m) => m.def)
  }

  // How many copies of module `id` are equipped.
  ownedCount(id) {
    return this.modules.filter((m) => m?.def.id === id).length
  }

  isInventoryFull() {
    return this.modules.every(Boolean)
  }

  // What selling the module in slot `index` pays back.
  sellPrice(index) {
    const m = this.modules[index]
    return m ? Math.floor(m.paid * MODULE_SELL_SHARE) : 0
  }

  // Adds XP and applies any level-ups (one ability point each). Returns
  // the number of levels gained.
  addXp(amount) {
    const before = this.level
    this.xp += amount
    while (this.level < MAX_LEVEL && this.xp >= xpForLevel(this.level)) {
      this.xp -= xpForLevel(this.level)
      this.level += 1
      this.abilityPoints += ABILITY_POINTS_PER_LEVEL
    }
    return this.level - before
  }

  // Progress through the current level, 0..1 (1 at max level).
  levelProgress() {
    return this.level >= MAX_LEVEL ? 1 : this.xp / xpForLevel(this.level)
  }

  isUnlocked(abilityId) {
    return !this.abilitiesMustBeUnlocked || this.abilityTiers[abilityId] >= 1
  }

  // Spends one ability point to raise `abilityId` one tier.
  spendAbilityPoint(abilityId) {
    if (this.abilityPoints <= 0) return { ok: false, reason: 'no points' }
    if (!(abilityId in this.abilityTiers)) return { ok: false, reason: 'unknown ability' }
    if (this.abilityTiers[abilityId] >= ABILITY_MAX_TIER) return { ok: false, reason: 'maxed' }
    this.abilityTiers[abilityId] += 1
    this.abilityPoints -= 1
    return { ok: true }
  }

  // Pays for `def` (a MODULE_CATALOG entry) and puts it in the first empty
  // slot — refused when every slot is full or the ship already carries
  // maxOwned(def) copies. Consumables (Tome of
  // Experience) are used on the spot and need no slot.
  // Returns { ok, reason, levelsGained? }; the caller recomputes stats.
  buy(def) {
    if (!def) return { ok: false, reason: 'unknown module' }
    if (this.gold < def.cost) return { ok: false, reason: 'not enough gold' }
    if (def.consumable) {
      // XP is pointless at max level, so refuse rather than eat gold.
      if (def.xp && this.level >= MAX_LEVEL) return { ok: false, reason: 'max level' }
      this.gold -= def.cost
      return { ok: true, levelsGained: def.xp ? this.addXp(def.xp) : 0 }
    }
    if (this.ownedCount(def.id) >= maxOwned(def)) return { ok: false, reason: 'limit reached' }
    const emptyIndex = this.modules.findIndex((m) => !m)
    if (emptyIndex === -1) return { ok: false, reason: 'inventory full' }
    this.modules[emptyIndex] = { def, paid: def.cost }
    this.gold -= def.cost
    return { ok: true }
  }

  // Removes the module in slot `index` and refunds half its price.
  // Returns { ok, reason, gold? }; the caller recomputes stats.
  sell(index) {
    if (!this.modules[index]) return { ok: false, reason: 'empty slot' }
    const gold = this.sellPrice(index)
    this.modules[index] = null
    this.gold += gold
    return { ok: true, gold }
  }
}

// How many copies of `def` one ship may carry.
export function maxOwned(def) {
  return def.maxOwned ?? MODULE_MAX_OWNED
}
