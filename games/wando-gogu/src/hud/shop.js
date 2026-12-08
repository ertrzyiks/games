// The shop: a button shown near the player's base and the fullscreen
// panel with ability upgrades, the module catalog (tabbed by stat) and the
// ship inventory.
import { MODULE_CATALOG, ABILITY_IDS, ABILITY_MAX_TIER, INVENTORY_SIZE } from '../config.js'
import { maxOwned } from '../sim/Loadout.js'
import { STAT_FIELD, STAT_ICON, STAT_LABEL, moduleStatBadges } from './stats.js'

// Shop tabs: "All" plus one per tracked stat, plus "Other" for modules
// that boost something outside those 5 (Cooldown Coil's cooldownReduction,
// Salvage Scanner's goldGainBonus, the Tome of Experience's xp). Abilities
// get their own always-visible header instead of a tab — see
// abilitiesHeader.
const SHOP_TABS = [
  { id: 'all', icon: '\u{1F6D2}', label: 'All' },
  ...STAT_FIELD.map(({ stat }) => ({ id: stat, icon: STAT_ICON[stat], label: STAT_LABEL[stat] })),
  { id: 'other', icon: '✨', label: 'Other' },
]
// The 3 special slots (config.js's ABILITY_IDS) show whatever the hero's
// kit puts in them — setAbilityInfo fills in icon/name/colour/description
// from the HUD view model, matching the action buttons.
const PLACEHOLDER_ABILITY = { icon: '', color: '#5ad1ff', name: '', desc: '' }
// Which tab(s) (besides "all", added separately) a module belongs to —
// every stat it boosts, or "other" if it boosts none of the 5 tracked
// ones. A module can land in more than one stat tab if it ever boosts
// several at once (none currently do).
function moduleCategories(mod) {
  const stats = STAT_FIELD.filter((s) => mod[s.field]).map((s) => s.stat)
  return stats.length ? stats : ['other']
}
// Ship Inventory background art — a top-down blueprint silhouette (nose up,
// tail down) the 6 slot cells sit over, so the grid reads as an actual
// loadout diagram instead of a plain list. Generic across ship families
// (visuals.js's SHIP_CHOICES) rather than matched per-skin — it's a cosmetic
// schematic, not a literal render of the chosen hull.
const SHIP_BLUEPRINT_SVG = `<svg viewBox="0 0 200 260" preserveAspectRatio="xMidYMid meet"
  style="position:absolute;inset:0;width:100%;height:100%;display:block">
  <defs>
    <pattern id="bpGrid" width="20" height="20" patternUnits="userSpaceOnUse">
      <path d="M20 0 L0 0 0 20" fill="none" stroke="#1a3c54" stroke-width="1"/>
    </pattern>
  </defs>
  <rect width="200" height="260" fill="url(#bpGrid)"/>
  <g fill="none" stroke="#4fd8ff" stroke-width="2" stroke-linejoin="round" opacity="0.8">
    <path d="M100 8 L112 60 L112 160 L104 230 L100 250 L96 230 L88 160 L88 60 Z"/>
    <path d="M88 130 L18 175 L30 190 L88 162 Z"/>
    <path d="M112 130 L182 175 L170 190 L112 162 Z"/>
    <path d="M90 205 L62 230 L72 236 L92 222 Z"/>
    <path d="M110 205 L138 230 L128 236 L108 222 Z"/>
    <ellipse cx="100" cy="68" rx="7" ry="16"/>
    <circle cx="100" cy="245" r="6"/>
  </g>
</svg>`

export function createShop(root) {
  // Shop — only shown when near the player's own base (Simulation.canShop),
  // sitting just above the special-action row.
  const shopButton = document.createElement('button')
  shopButton.textContent = '\u{1F6D2} Shop (B)'
  shopButton.style.cssText =
    'position:absolute;left:50%;bottom:98px;transform:translateX(-50%);display:none;' +
    'padding:8px 18px;border-radius:20px;background:#ffcc33;border:none;color:#1a2230;' +
    'font-size:14px;font-weight:bold;pointer-events:auto;cursor:pointer;box-shadow:0 0 6px #000'
  root.appendChild(shopButton)

  const shopPanel = document.createElement('div')
  // z-index above every other HUD layer —
  // several elements (hitMarker, gyroWrap, logWrap, the match-over
  // overlay, …) are appended to `root` *after* this one, which in default
  // DOM-order stacking would otherwise render them on top of the
  // fullscreen shop modal instead of being hidden underneath it.
  shopPanel.style.cssText =
    'position:absolute;inset:0;z-index:2000;display:none;align-items:center;justify-content:center;' +
    'background:rgba(0,0,0,0.75);pointer-events:auto;padding:0'
  root.appendChild(shopPanel)

  // Fullscreen modal, not a small centered card — a fixed-height (not just
  // max-height) flex column, so the close button below can be pinned
  // outside the scrollable columns instead of scrolling away with a long
  // module list. shopHeader/abilitiesHeader stay flex:none up top; the
  // shopBody row below splits into the catalog (left) and loadout (right),
  // each scrolling independently.
  const shopCard = document.createElement('div')
  shopCard.style.cssText =
    'background:#1a2230;width:100vw;height:100vh;padding:16px;box-sizing:border-box;' +
    'display:flex;flex-direction:column'
  shopPanel.appendChild(shopCard)

  const shopHeader = document.createElement('div')
  shopHeader.style.cssText =
    'flex:none;display:flex;justify-content:space-between;align-items:center;margin-bottom:10px;font-size:18px'
  const shopTitle = document.createElement('span')
  shopTitle.textContent = 'Shop'
  shopTitle.style.fontWeight = 'bold'
  const shopGoldText = document.createElement('span')
  shopGoldText.style.cssText = 'color:#ffcc33;font-weight:bold;font-size:15px'
  shopHeader.appendChild(shopTitle)
  shopHeader.appendChild(shopGoldText)
  shopCard.appendChild(shopHeader)

  // Abilities header — always visible (not a tab you have to click into)
  // since there are only 3 of them; shows the skill-point spend UI
  // (the player's loadout.abilityPoints/abilityTiers) as a compact row of mini-cards.
  const abilitiesHeader = document.createElement('div')
  abilitiesHeader.style.cssText =
    'flex:none;display:flex;gap:10px;margin-bottom:12px;padding-bottom:12px;border-bottom:1px solid #3a4356;' +
    'overflow-x:auto'
  const abilityPointsText = document.createElement('div')
  abilityPointsText.style.cssText =
    'flex:none;align-self:center;font-weight:bold;font-size:14px;color:#ffcc33;white-space:nowrap'
  abilitiesHeader.appendChild(abilityPointsText)
  const abilityRows = {}
  for (const id of ABILITY_IDS) {
    const info = PLACEHOLDER_ABILITY
    const row = document.createElement('div')
    row.style.cssText =
      'flex:1;min-width:230px;display:flex;align-items:center;gap:10px;' +
      `background:rgba(255,255,255,0.06);border-radius:8px;padding:8px 10px;border-left:3px solid ${info.color}`

    // Mirrors the HUD's own action-button circle (actionBar.js's makeActionButton —
    // same size proportions, border color and tier-pip placement) so an
    // ability reads as the same thing here as on the bottom-right buttons,
    // just not clickable-to-fire.
    const iconCircle = document.createElement('div')
    iconCircle.style.cssText =
      `position:relative;flex:none;width:52px;height:52px;border-radius:50%;background:#1a2230;` +
      `border:3px solid ${info.color};display:flex;align-items:center;justify-content:center;` +
      'font-size:22px;transition:filter 150ms,opacity 150ms'
    const iconText = document.createElement('span')
    iconCircle.appendChild(iconText)
    const tierPips = document.createElement('span')
    tierPips.style.cssText =
      `position:absolute;bottom:-7px;left:50%;transform:translateX(-50%);font-size:8px;` +
      `letter-spacing:1px;color:${info.color};text-shadow:0 0 2px #000;white-space:nowrap`
    iconCircle.appendChild(tierPips)
    row.appendChild(iconCircle)

    const infoEl = document.createElement('div')
    infoEl.style.flex = '1'
    infoEl.innerHTML =
      `<div class="ability-name" style="font-weight:bold;font-size:13px"></div>` +
      `<div class="ability-desc" style="font-size:11px;color:#9aa4b2"></div>` +
      `<div class="tier-text" style="font-size:12px;margin-top:2px;color:${info.color}"></div>`
    row.appendChild(infoEl)

    const upgradeBtn = document.createElement('button')
    upgradeBtn.textContent = 'Unlock'
    upgradeBtn.style.cssText =
      'padding:7px 16px;border-radius:16px;border:none;background:#5ad1ff;color:#0a1622;' +
      'font-weight:bold;pointer-events:auto;cursor:pointer;flex:none;font-size:13px'
    row.appendChild(upgradeBtn)
    abilitiesHeader.appendChild(row)
    abilityRows[id] = {
      row,
      nameEl: infoEl.querySelector('.ability-name'),
      descEl: infoEl.querySelector('.ability-desc'),
      upgradeBtn,
      tierTextEl: infoEl.querySelector('.tier-text'),
      tierPips,
      iconCircle,
      iconText,
    }
  }
  shopCard.appendChild(abilitiesHeader)

  // Body: tab sidebar (far left, fixed width) + catalog (grows) + ship
  // inventory (right, fixed width) side by side, each scrolling on its own
  // — min-height:0 is what actually lets a flex child shrink/scroll instead
  // of forcing shopBody to grow past shopCard's fixed height.
  const shopBody = document.createElement('div')
  shopBody.style.cssText = 'flex:1;min-height:0;display:flex;gap:16px'
  shopCard.appendChild(shopBody)

  // Tabs sidebar: "All" plus one per stat the shop's items can boost (see
  // SHOP_TABS) — clicking one filters shopList down to just the modules
  // that land in that category (moduleCategories), instead of always
  // showing the whole catalog at once. A vertical column rather than a
  // horizontal pill bar; on narrow screens it collapses to icons only so
  // the catalog keeps most of the width.
  const shopTabsBar = document.createElement('div')
  shopTabsBar.style.cssText =
    'flex:none;min-height:0;overflow-y:auto;display:flex;flex-direction:column;gap:4px;' +
    'border-right:1px solid #3a4356;padding-right:12px'
  shopBody.appendChild(shopTabsBar)

  const shopLeftCol = document.createElement('div')
  shopLeftCol.style.cssText = 'flex:1;min-width:0;min-height:0;overflow-y:auto'
  shopBody.appendChild(shopLeftCol)

  // Equipment — the ship's flat list of INVENTORY_SIZE slots: what's
  // mounted right now, each with a Sell button (half what was paid), laid
  // over a ship blueprint. Kept in sync by updateShop.
  const shopRightCol = document.createElement('div')
  shopRightCol.style.cssText =
    'flex:none;width:260px;min-height:0;overflow-y:auto;border-left:1px solid #3a4356;padding-left:16px'
  shopBody.appendChild(shopRightCol)

  const shopLoadout = document.createElement('div')
  shopLoadout.style.cssText = 'display:flex;flex-direction:column;gap:6px'
  const loadoutTitle = document.createElement('div')
  loadoutTitle.style.cssText = 'font-weight:bold;font-size:13px;color:#9aa4b2'
  shopLoadout.appendChild(loadoutTitle)

  // The blueprint is the positioning context for its background SVG and
  // the slot grid stacked on top of it.
  const blueprint = document.createElement('div')
  blueprint.style.cssText =
    'position:relative;aspect-ratio:3/4;border-radius:10px;overflow:hidden;' +
    'background:#0c1826;border:1px solid #1f3a52'
  blueprint.innerHTML = SHIP_BLUEPRINT_SVG
  shopLoadout.appendChild(blueprint)

  const slotGrid = document.createElement('div')
  slotGrid.style.cssText =
    'position:absolute;inset:8px;display:grid;grid-template-columns:1fr 1fr;' +
    `grid-template-rows:repeat(${INVENTORY_SIZE / 2}, 1fr);gap:6px`
  blueprint.appendChild(slotGrid)
  const inventoryCells = []
  for (let i = 0; i < INVENTORY_SIZE; i++) {
    const cell = document.createElement('div')
    cell.style.cssText =
      'display:flex;flex-direction:column;align-items:center;justify-content:center;gap:3px;' +
      'background:rgba(10,22,34,0.75);border:1px solid rgba(90,209,255,0.35);border-radius:8px;' +
      'padding:4px;text-align:center;min-width:0;overflow:hidden'
    const value = document.createElement('div')
    value.style.cssText = 'font-size:10px;font-weight:bold;color:#5a6478;line-height:1.25'
    value.textContent = '— empty —'
    const sellBtn = document.createElement('button')
    sellBtn.style.cssText =
      'display:none;padding:2px 10px;border-radius:10px;border:1px solid #ffb35a;background:transparent;' +
      'color:#ffb35a;font-weight:bold;font-size:10px;pointer-events:auto;cursor:pointer'
    cell.appendChild(value)
    cell.appendChild(sellBtn)
    slotGrid.appendChild(cell)
    inventoryCells.push({ cell, value, sellBtn, key: '' })
  }
  shopRightCol.appendChild(shopLoadout)

  const shopList = document.createElement('div')
  shopList.style.cssText = 'display:flex;flex-direction:column;gap:8px'
  shopLeftCol.appendChild(shopList)

  const moduleRows = {}
  for (const mod of MODULE_CATALOG) {
    const row = document.createElement('div')
    row.style.cssText =
      'display:flex;justify-content:space-between;align-items:center;gap:10px;' +
      'background:rgba(255,255,255,0.06);border-radius:8px;padding:8px 10px'
    const info = document.createElement('div')
    const badges = moduleStatBadges(mod)
    info.innerHTML =
      `<div style="font-weight:bold;font-size:13px">${mod.name}</div>` +
      `<div style="font-size:11px;color:#9aa4b2">${mod.consumable ? 'Consumable · ' : ''}${mod.cost}g` +
      (mod.consumable ? '' : maxOwned(mod) === 1 ? ' · <span style="color:#ffcc33">1 per ship</span>' : ` · up to ${maxOwned(mod)}`) +
      `<span class="owned" style="color:#7cffb2"></span></div>` +
      (mod.desc ? `<div style="font-size:11px;color:#cfd8e3">${mod.desc}</div>` : '') +
      (badges ? `<div style="font-size:12px;margin-top:2px">${badges}</div>` : '')
    const buyBtn = document.createElement('button')
    buyBtn.textContent = 'Buy'
    buyBtn.style.cssText =
      'padding:7px 16px;border-radius:16px;border:none;background:#5ad1ff;color:#0a1622;' +
      'font-weight:bold;pointer-events:auto;cursor:pointer;flex:none;font-size:13px'
    row.appendChild(info)
    row.appendChild(buyBtn)
    shopList.appendChild(row)
    moduleRows[mod.id] = { buyBtn, row, ownedEl: info.querySelector('.owned'), categories: moduleCategories(mod) }
  }

  const shopTabButtons = {}
  function setShopTab(tabId) {
    for (const [id, { btn }] of Object.entries(shopTabButtons)) {
      const active = id === tabId
      btn.style.background = active ? 'rgba(90,209,255,0.15)' : 'transparent'
      btn.style.borderLeftColor = active ? '#5ad1ff' : 'transparent'
      btn.style.color = active ? '#5ad1ff' : '#cfd8e3'
    }
    for (const mod of MODULE_CATALOG) {
      const { row, categories } = moduleRows[mod.id]
      row.style.display = tabId === 'all' || categories.includes(tabId) ? '' : 'none'
    }
    shopLeftCol.scrollTop = 0
  }
  for (const tab of SHOP_TABS) {
    const btn = document.createElement('button')
    btn.title = tab.label
    btn.style.cssText =
      'flex:none;display:flex;align-items:center;gap:8px;min-height:44px;padding:8px 10px;' +
      'border:none;border-left:3px solid transparent;border-radius:6px;background:transparent;' +
      'color:#cfd8e3;font-size:13px;font-weight:bold;text-align:left;pointer-events:auto;cursor:pointer;' +
      'white-space:nowrap'
    const iconEl = document.createElement('span')
    iconEl.textContent = tab.icon
    iconEl.style.cssText = 'flex:none;width:22px;text-align:center;font-size:16px'
    const labelEl = document.createElement('span')
    labelEl.textContent = tab.label
    btn.append(iconEl, labelEl)
    btn.addEventListener('pointerdown', () => setShopTab(tab.id))
    shopTabsBar.appendChild(btn)
    shopTabButtons[tab.id] = { btn, labelEl }
  }
  // Narrow screens: icons only, so the sidebar costs ~50px instead of ~130.
  const compactShopTabs = window.matchMedia('(max-width: 700px)')
  const layoutShopTabs = () => {
    const compact = compactShopTabs.matches
    shopTabsBar.style.paddingRight = compact ? '8px' : '12px'
    shopBody.style.gap = compact ? '10px' : '16px'
    for (const { btn, labelEl } of Object.values(shopTabButtons)) {
      labelEl.style.display = compact ? 'none' : ''
      btn.style.justifyContent = compact ? 'center' : 'flex-start'
      btn.style.padding = compact ? '8px 6px' : '8px 10px'
    }
  }
  layoutShopTabs()
  compactShopTabs.addEventListener('change', layoutShopTabs)
  // Portrait phones: no room for a third column next to the sidebar and
  // catalog, so the ship inventory moves below the module list instead.
  const stackShopInventory = window.matchMedia('(max-width: 560px)')
  const placeShopInventory = () => {
    const stacked = stackShopInventory.matches
    ;(stacked ? shopLeftCol : shopRightCol).appendChild(shopLoadout)
    shopLoadout.style.marginTop = stacked ? '16px' : '0'
    shopRightCol.style.display = stacked ? 'none' : ''
  }
  placeShopInventory()
  stackShopInventory.addEventListener('change', placeShopInventory)
  setShopTab('all')

  // Pinned outside shopBody's scrolling columns so it never scrolls away.
  const closeShopBtn = document.createElement('button')
  closeShopBtn.textContent = 'Close'
  closeShopBtn.style.cssText =
    'flex:none;margin-top:12px;width:100%;padding:10px;border-radius:8px;border:none;' +
    'background:#3a4356;color:#fff;font-weight:bold;pointer-events:auto;cursor:pointer;font-size:14px'
  shopCard.appendChild(closeShopBtn)

  shopButton.addEventListener('pointerdown', () => {
    shopPanel.style.display = 'flex'
  })
  closeShopBtn.addEventListener('pointerdown', () => {
    shopPanel.style.display = 'none'
  })

  return {
    setShopAvailable(available) {
      shopButton.style.display = available ? 'block' : 'none'
      if (!available) shopPanel.style.display = 'none' // auto-close if you fly off
    },
    // Mirrors tapping the shop button — the 'B' key shortcut (main.js). A
    // no-op while the shop isn't actually available (shopButton hidden),
    // consistent with the button itself only existing near the base.
    toggleShop() {
      if (shopButton.style.display === 'none') return
      shopPanel.style.display = shopPanel.style.display === 'flex' ? 'none' : 'flex'
    },
    // main.js freezes Wando in place while the shop panel is up (see
    // World.update's playerFrozen) and gates the fire/rocket/turbo keyboard
    // shortcuts, which the panel's overlay doesn't block on its own.
    isShopOpen() {
      return shopPanel.style.display === 'flex'
    },
    moduleBuyButtons: Object.fromEntries(Object.entries(moduleRows).map(([id, r]) => [id, r.buyBtn])),
    // One per equipment slot, in order — selling empties that slot.
    inventorySellButtons: inventoryCells.map((c) => c.sellBtn),
    abilityUpgradeButtons: Object.fromEntries(ABILITY_IDS.map((id) => [id, abilityRows[id].upgradeBtn])),
    // kit = the HUD view model's kit — restyles each slot's card.
    setAbilityInfo(kit) {
      ABILITY_IDS.forEach((id, i) => {
        const a = kit.abilities[i]
        const r = abilityRows[id]
        r.nameEl.textContent = a.name
        r.descEl.textContent = a.desc
        r.iconText.textContent = a.icon
        r.iconCircle.style.borderColor = a.color
        r.row.style.borderLeftColor = a.color
        r.tierTextEl.style.color = a.color
        r.tierPips.style.color = a.color
      })
    },
    // Called every frame alongside updateShop, same reasoning.
    updateAbilities(points, tiers) {
      abilityPointsText.textContent = `✨ ${points} ability point${points === 1 ? '' : 's'} to spend`
      for (const id of ABILITY_IDS) {
        const tier = tiers[id]
        const locked = tier === 0
        const { upgradeBtn, tierTextEl, tierPips, iconCircle } = abilityRows[id]
        const pips = '●'.repeat(tier) + '○'.repeat(ABILITY_MAX_TIER - tier)
        tierTextEl.textContent = locked ? `Locked — ${pips}` : `Tier ${tier}/${ABILITY_MAX_TIER} — ${pips}`
        tierPips.textContent = pips
        // Same dimmed/grayscale look the HUD's own action button uses
        // while locked (see makeActionButton's setLocked).
        iconCircle.style.filter = locked ? 'grayscale(1) brightness(0.5)' : 'none'
        iconCircle.style.opacity = locked ? '0.5' : '1'
        const maxed = tier >= ABILITY_MAX_TIER
        const affordable = points > 0
        upgradeBtn.disabled = maxed || !affordable
        upgradeBtn.style.opacity = maxed || affordable ? '1' : '0.4'
        upgradeBtn.textContent = maxed ? 'Maxed' : locked ? 'Unlock' : 'Upgrade'
      }
    },
    // Called every frame; cheap (a dozen small DOM writes) and the panel is
    // hidden most of the time anyway.
    // `inventory` = Loadout.modules: INVENTORY_SIZE entries, each null or
    // { def, paid }; `sellShare` = config's MODULE_SELL_SHARE.
    updateShop(gold, inventory, sellShare) {
      shopGoldText.textContent = `\u{1F4B0} ${gold}`
      const used = inventory.filter(Boolean).length
      const full = used >= inventory.length
      loadoutTitle.textContent = `Equipment ${used}/${inventory.length}` + (full ? ' — full, sell to make room' : '')
      inventory.forEach((item, i) => {
        const c = inventoryCells[i]
        const key = item ? `${item.def.id}|${item.paid}` : ''
        if (c.key === key) return // unchanged — skip the DOM writes
        c.key = key
        if (!item) {
          c.value.textContent = '— empty —'
          c.value.style.color = '#5a6478'
          c.sellBtn.style.display = 'none'
          return
        }
        const badges = moduleStatBadges(item.def)
        c.value.innerHTML = badges
          ? `${item.def.name}<div style="font-weight:normal;font-size:9px">${badges}</div>`
          : item.def.name
        c.value.style.color = '#fff'
        c.sellBtn.textContent = `Sell ${Math.floor(item.paid * sellShare)}g`
        c.sellBtn.style.display = ''
      })
      const owned = {}
      for (const item of inventory) if (item) owned[item.def.id] = (owned[item.def.id] ?? 0) + 1
      for (const mod of MODULE_CATALOG) {
        const { buyBtn, ownedEl } = moduleRows[mod.id]
        const atLimit = !mod.consumable && (owned[mod.id] ?? 0) >= maxOwned(mod)
        const blocked = atLimit || (!mod.consumable && full)
        const affordable = gold >= mod.cost
        buyBtn.disabled = blocked || !affordable
        buyBtn.style.opacity = blocked || !affordable ? '0.4' : '1'
        buyBtn.textContent = atLimit ? 'Max' : blocked ? 'Full' : 'Buy'
        ownedEl.textContent = owned[mod.id] ? ` · owned ×${owned[mod.id]}` : ''
      }
    },
  }
}
