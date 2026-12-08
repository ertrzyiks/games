// DOM-overlay HUD, composed from one module per screen area. Each widget
// builds its own DOM and exposes setters; render(model) applies a whole
// frame's view model (viewModel.js's buildHudModel plus the camera/aim
// state main.js owns) to all of them, remembering just enough of the last
// frame to fire one-shot effects (gold popups, damage flash, match over).
import { ABILITY_MAX_TIER, MODULE_SELL_SHARE } from '../config.js'
import { createReticle } from './reticle.js'
import { createBattleStrip } from './battleStrip.js'
import { createPilotPanel } from './pilotPanel.js'
import { createDevTools } from './devTools.js'
import { createActionBar } from './actionBar.js'
import { createShop } from './shop.js'
import { createGyro } from './gyro.js'
import { createEventLog } from './eventLog.js'
import { createOverlays } from './overlays.js'

export { buildHudModel } from './viewModel.js'

export function createHud(container) {
  const root = document.createElement('div')
  root.style.cssText =
    'position:absolute;inset:0;pointer-events:none;font-family:sans-serif;color:#fff;user-select:none'
  container.appendChild(root)

  // Creation order is DOM order, which is stacking order for the layers
  // without a z-index — the overlays come last so they cover the rest.
  const reticle = createReticle(root)
  const strip = createBattleStrip(root)
  const pilot = createPilotPanel(root)
  const dev = createDevTools(root)
  const actions = createActionBar(root)
  const shop = createShop(root)
  const gyro = createGyro(root)
  const log = createEventLog(root)
  const overlays = createOverlays(root)

  let last = null

  function render(m) {
    if (last && m.hp < last.hp && m.damageBearingDeg != null) reticle.setDamageDirection(m.damageBearingDeg)
    pilot.setWandoHp(m.hp, m.maxHp, m.baseMaxHp)
    pilot.setPlayerStats(m.stats.base, m.stats.total)
    pilot.setShieldActive(m.shieldActive)
    pilot.setGold(m.gold)
    if (last && m.gold > last.gold) pilot.spawnGoldGain(m.gold - last.gold)
    pilot.setLevel(m.level, m.xpFrac)

    strip.setAllyBaseHp(m.baseHp.ally)
    strip.setEnemyBaseHp(m.baseHp.enemy)
    strip.setTowerStates(m.towers.ally, m.towers.enemy)

    actions.setAbilityCooldown(m.cooldowns.ability)
    actions.setFireCooldown(m.cooldowns.fire)
    if (m.kit.id !== last?.kitId) {
      actions.setKit(m.kit)
      shop.setAbilityInfo(m.kit)
    }
    actions.setSpecialCooldowns(m.cooldowns.specials)
    actions.setSpecialLocked(m.locked)
    actions.setAbilityTiers(m.abilityTiers, ABILITY_MAX_TIER)
    actions.setSpecialBadges(m.kit.badges)

    gyro.setGyro(m.gyro.yaw, m.gyro.pitchFrac)

    shop.setShopAvailable(m.shopAvailable)
    if (m.shopAvailable) {
      shop.updateShop(m.gold, m.modules, MODULE_SELL_SHARE)
      shop.updateAbilities(m.abilityPoints, m.abilityTiers)
    }

    // Only touch the log DOM when something changed — see World.js's _pushLog.
    if (!last || m.eventLogVersion !== last.eventLogVersion) log.syncLog(m.eventLog)

    reticle.setCrosshairVisible(m.crosshairVisible ?? true)
    reticle.setTargetedWarning(m.targeted)
    reticle.setScannerMarks(m.scannerMarks ?? [])
    reticle.setLeadIndicator(m.lead ?? null)
    overlays.setRespawnCountdown(m.respawnSeconds ?? null)
    if (m.matchOver && !last?.matchOver) overlays.showMatchOver(m.matchOver.won)

    last = { hp: m.hp, gold: m.gold, eventLogVersion: m.eventLogVersion, matchOver: m.matchOver, kitId: m.kit.id }
  }

  return { ...reticle, ...strip, ...pilot, ...dev, ...actions, ...shop, ...gyro, ...log, ...overlays, render }
}
