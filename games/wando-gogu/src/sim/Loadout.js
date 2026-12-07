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
  MODULE_SLOT,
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
    // 3 specialized slots (one cannon/armor/engine each) + 3 utility
    // slots — see config.js's MODULE_CATALOG/MODULE_SLOT.
    this.modules = { cannon: null, armor: null, engine: null, utility: [null, null, null] }
  }

  // Every equipped module, in slot order.
  equippedList() {
    const { cannon, armor, engine, utility } = this.modules
    return [cannon, armor, engine, ...utility].filter(Boolean)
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

  // Pays for `def` (a MODULE_CATALOG entry) and equips it, replacing
  // whatever held that slot (no refunds); a full utility row replaces its
  // first slot. Consumables (Tome of Experience) are used on the spot.
  // Returns { ok, reason, levelsGained? }; the caller recomputes stats.
  buy(def) {
    if (!def) return { ok: false, reason: 'unknown module' }
    if (this.gold < def.cost) return { ok: false, reason: 'not enough gold' }
    if (def.slot === MODULE_SLOT.CONSUMABLE) {
      // XP is pointless at max level, so refuse rather than eat gold.
      if (def.xp && this.level >= MAX_LEVEL) return { ok: false, reason: 'max level' }
      this.gold -= def.cost
      return { ok: true, levelsGained: def.xp ? this.addXp(def.xp) : 0 }
    }
    if (def.slot === MODULE_SLOT.UTILITY) {
      const emptyIndex = this.modules.utility.findIndex((m) => !m)
      this.modules.utility[emptyIndex === -1 ? 0 : emptyIndex] = def
    } else {
      this.modules[def.slot] = def
    }
    this.gold -= def.cost
    return { ok: true }
  }
}
