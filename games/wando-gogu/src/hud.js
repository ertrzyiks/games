// DOM-overlay HUD: HP bars for Wando/both bases, the ability button (same
// bottom-corner pattern as the shooter's Gogu button), and the match-over
// overlay. See .scratch/wando-gogu-arts/issues/04-towers-base.md and
// 06-controls-camera.md.
import { MODULE_CATALOG, TEAM, ABILITY_IDS, ABILITY_MAX_TIER } from './config.js'
import { BLOCK_CATALOG } from './aiTrees/blockLibrary.js'

// For the dev-only AI debug panel below — maps a tree node's type/block id
// to its editor-facing label, and this tick's per-node status to a color.
const DEBUG_BLOCKS_BY_ID = Object.fromEntries(BLOCK_CATALOG.map((b) => [b.id, b]))
const DEBUG_STATUS_COLOR = { success: '#3ddc73', failure: '#ff5a5a' }
const DEBUG_NOT_RUN_COLOR = '#4a5468'

const SLOT_LABEL = { cannon: 'Cannon', armor: 'Armor', engine: 'Engine', utility: 'Utility', consumable: 'Consumable' }
// Shared between the player-stats panel (below the HP gauge) and the shop
// module rows, so a module's bonus always reads with the exact same icon
// as the stat it's boosting.
const STAT_ICON = { attack: '⚔️', defense: '🛡️', fireRate: '🔥', speed: '💨', stamina: '❤️' }
// Which MODULE_CATALOG field feeds which stat icon, and how to format that
// field's raw value as a "+bonus" string — a fraction renders as a
// percentage (defense, fireRateReduction), everything else as a flat
// number. Order here is also the player-stats panel's row order.
const STAT_FIELD = [
  { stat: 'attack', field: 'attack', format: (v) => `+${v}` },
  { stat: 'defense', field: 'defense', format: (v) => `+${Math.round(v * 100)}%` },
  { stat: 'fireRate', field: 'fireRateReduction', format: (v) => `+${Math.round(v * 100)}%` },
  { stat: 'speed', field: 'speed', format: (v) => `+${v}` },
  { stat: 'stamina', field: 'bonusMaxHp', format: (v) => `+${v}` },
]
// How each player-stats panel value is rounded for display (to a number —
// base and bonus are both formatted this way, so "base + bonus" adds up
// exactly to what's shown) plus its unit suffix.
const STAT_DISPLAY = {
  attack: { format: (v) => Math.round(v), unit: '' },
  defense: { format: (v) => Math.round(v * 100), unit: '%' },
  fireRate: { format: (v) => Math.round(v * 10) / 10, unit: '/s' },
  speed: { format: (v) => Math.round(v * 10) / 10, unit: '' },
  stamina: { format: (v) => Math.round(v), unit: '' },
}
// A module's own bonus badges — e.g. a Plated Hull (defense: 0.08) reads
// as "🛡️ +8%". Modules with no field in STAT_FIELD (Cooldown Coil, Salvage
// Scanner) get none, since cooldown/gold-gain aren't among the 5 tracked
// player stats.
function moduleStatBadges(mod) {
  const badges = STAT_FIELD.filter((s) => mod[s.field]).map((s) => `${STAT_ICON[s.stat]} ${s.format(mod[s.field])}`)
  if (mod.xp) badges.push(`✨ +${mod.xp} XP`) // consumables like the Tome of Experience
  return badges.join('  ')
}
const STAT_LABEL = { attack: 'Attack', defense: 'Defense', fireRate: 'Fire Rate', speed: 'Speed', stamina: 'Stamina' }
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
// Display metadata for the 3 special attacks (config.js's ABILITY_IDS) —
// purely cosmetic, matched to each action button's own icon/color so the
// Abilities tab and the bottom-right buttons read as the same thing.
const ABILITY_INFO = {
  rocket: { icon: '🚀', color: '#ffa03c', name: 'Rocket', desc: 'A heavy single shot that explodes in a radius.' },
  turbo: { icon: '⚡', color: '#7cffb2', name: 'Turbo', desc: 'Temporary speed boost.' },
  shield: { icon: '🛡', color: '#cfd8ff', name: 'Shield', desc: 'Halves incoming damage for a few seconds.' },
}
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
export function createHud(container) {
  const root = document.createElement('div')
  root.style.cssText =
    'position:absolute;inset:0;pointer-events:none;font-family:sans-serif;color:#fff;user-select:none'
  container.appendChild(root)

  // Crosshair — fixed at screen center, marking the line manual fire's
  // bolts actually fly along (see ai.js's playerFireLine/manualAttack).
  const crosshair = document.createElement('div')
  crosshair.style.cssText =
    'position:absolute;left:50%;top:50%;width:24px;height:24px;transform:translate(-50%,-50%)'
  crosshair.innerHTML =
    '<div style="position:absolute;left:50%;top:0;width:2px;height:8px;background:#fff;transform:translateX(-50%);box-shadow:0 0 2px #000"></div>' +
    '<div style="position:absolute;left:50%;bottom:0;width:2px;height:8px;background:#fff;transform:translateX(-50%);box-shadow:0 0 2px #000"></div>' +
    '<div style="position:absolute;top:50%;left:0;height:2px;width:8px;background:#fff;transform:translateY(-50%);box-shadow:0 0 2px #000"></div>' +
    '<div style="position:absolute;top:50%;right:0;height:2px;width:8px;background:#fff;transform:translateY(-50%);box-shadow:0 0 2px #000"></div>'
  root.appendChild(crosshair)

  // Threat Scanner brackets — a [ ] pair around every enemy hero in range,
  // a default feature of every aircraft (main.js projects positions into
  // screen space and calls setScannerMarks every frame). Elements are
  // pooled and only shown/hidden/moved, never rebuilt per frame.
  const scannerLayer = document.createElement('div')
  scannerLayer.style.cssText = 'position:absolute;inset:0;overflow:hidden;pointer-events:none'
  root.appendChild(scannerLayer)

  // Lead indicator (main.js's computeLeadIndicator): a small ring where to
  // aim so a bolt meets the nearest moving enemy, tethered to that enemy by
  // a faint line. Hollow while the crosshair is off the lead, filled once a
  // shot fired now would connect. Deliberately small and dim so it reads as
  // a hint, not a lock-on.
  const LEAD_COLOR = '#7dffb0'
  const leadLayer = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
  leadLayer.setAttribute('style', 'position:absolute;inset:0;width:100%;height:100%;pointer-events:none;overflow:visible;display:none')
  leadLayer.innerHTML =
    `<line data-tether stroke="${LEAD_COLOR}" stroke-width="1" stroke-dasharray="3 3" opacity="0.45"/>` +
    `<circle data-pip r="6" fill="none" stroke="${LEAD_COLOR}" stroke-width="1.5" opacity="0.85" style="filter:drop-shadow(0 0 1.5px #000)"/>`
  const leadTether = leadLayer.querySelector('[data-tether]')
  const leadPip = leadLayer.querySelector('[data-pip]')
  root.appendChild(leadLayer)
  const scannerPool = []
  const SCANNER_ARM = 'position:absolute;top:0;bottom:0;width:30%;border:2px solid currentColor;'
  function getScannerMark(i) {
    if (!scannerPool[i]) {
      const el = document.createElement('div')
      el.style.cssText = 'position:absolute;left:0;top:0;display:none;filter:drop-shadow(0 0 1.5px #000)'
      el.innerHTML =
        `<div style="${SCANNER_ARM}left:0;border-right:none"></div>` +
        `<div style="${SCANNER_ARM}right:0;border-left:none"></div>` +
        '<div data-label style="position:absolute;left:50%;top:100%;transform:translateX(-50%);' +
        'margin-top:2px;font-size:10px;font-weight:bold;white-space:nowrap"></div>'
      el._label = el.querySelector('[data-label]')
      scannerLayer.appendChild(el)
      scannerPool[i] = el
    }
    return scannerPool[i]
  }

  // "Under fire" edge warning — an inset box-shadow glows red around the
  // screen's border only (not a full-screen tint) while a tower's
  // telegraph (see ai.js's towerStep) is locked onto Wando specifically.
  const targetedWarning = document.createElement('div')
  targetedWarning.style.cssText =
    'position:absolute;inset:0;opacity:0;transition:opacity 200ms;' +
    'box-shadow:inset 0 0 70px 18px rgba(255,20,20,0.85)'
  root.appendChild(targetedWarning)

  // Battle-state strip: both bases and all twelve towers — [ally base]
  // [ally towers: 3 lane columns] -- [enemy towers: 3 lane columns]
  // [enemy base] — as one compact unit centered on screen (not stretched
  // edge-to-edge), with a thin divider line marking the map's midpoint
  // between the two groups.
  const topStrip = document.createElement('div')
  topStrip.style.cssText =
    'position:absolute;top:10px;left:50%;transform:translateX(-50%);display:flex;align-items:center;' +
    'justify-content:center;gap:20px'
  root.appendChild(topStrip)

  const midDivider = document.createElement('div')
  midDivider.style.cssText =
    'position:absolute;left:50%;top:-2px;bottom:-2px;width:1px;background:rgba(255,255,255,0.3);transform:translateX(-50%)'
  topStrip.appendChild(midDivider)

  const allyGroup = document.createElement('div')
  allyGroup.style.cssText = 'display:flex;align-items:center;gap:6px'
  topStrip.appendChild(allyGroup)

  const enemyGroup = document.createElement('div')
  enemyGroup.style.cssText = 'display:flex;align-items:center;gap:6px'
  topStrip.appendChild(enemyGroup)

  function makeBaseBar(color) {
    const track = document.createElement('div')
    track.style.cssText =
      'width:86px;height:14px;background:rgba(0,0,0,0.4);border-radius:7px;overflow:hidden;flex:none'
    const fill = document.createElement('div')
    fill.style.cssText = `height:100%;background:${color};width:100%`
    track.appendChild(fill)
    return { el: track, fill }
  }

  function makeTowerIcon(color, width = 18, height = 30) {
    const track = document.createElement('div')
    track.style.cssText =
      `position:relative;width:${width}px;height:${height}px;background:rgba(0,0,0,0.4);border-radius:3px;` +
      'overflow:hidden;flex:none'
    const fill = document.createElement('div')
    fill.style.cssText = `position:absolute;left:0;right:0;bottom:0;background:${color};height:100%;` +
      'transition:height 150ms,background 150ms'
    track.appendChild(fill)
    return { el: track, fill, color }
  }

  // Three lanes, two towers each per side: one small column per lane
  // (left to right as on screen), front-line tower (nearer the map's middle)
  // on top, the one nearer the base below. Same total footprint as the old
  // two full-height icons, so the strip still fits a phone's width.
  const LANE_COUNT = 3
  function makeLaneTowerGroup(color) {
    const el = document.createElement('div')
    el.style.cssText = 'display:flex;gap:3px'
    const lanes = []
    for (let i = 0; i < LANE_COUNT; i++) {
      const col = document.createElement('div')
      col.style.cssText = 'display:flex;flex-direction:column;gap:2px'
      const nearMid = makeTowerIcon(color, 11, 14)
      const nearBase = makeTowerIcon(color, 11, 14)
      col.append(nearMid.el, nearBase.el)
      el.appendChild(col)
      lanes.push({ nearBase, nearMid })
    }
    return { el, lanes }
  }

  const allyBase = makeBaseBar('#3a7bd5')
  const allyTowers = makeLaneTowerGroup('#3a7bd5')
  allyGroup.appendChild(allyBase.el)
  allyGroup.appendChild(allyTowers.el)

  const enemyTowers = makeLaneTowerGroup('#d5473a')
  const enemyBase = makeBaseBar('#d5473a')
  enemyGroup.appendChild(enemyTowers.el)
  enemyGroup.appendChild(enemyBase.el)

  function setTowerIcon(icon, frac) {
    icon.fill.style.height = `${Math.max(0, frac) * 100}%`
    icon.fill.style.background = frac > 0 ? icon.color : '#2a2a2a'
  }

  // Wando's own HP — a thick red donut slice (half ring, flat edge down)
  // that drains from its right end toward the left as she loses HP, over a
  // faint red track showing what's missing. Bonus max HP from purchased
  // modules (Hero.recomputeStats's bonusMaxHp, on top of baseMaxHp) gets
  // its own purple segment at the ring's right end — the part of the arc
  // beyond her base max HP — instead of just blending into the same red,
  // so a module's HP bonus is visible at a glance. Since the ring always
  // drains right-to-left, that purple segment (and any remaining purple
  // fill) is naturally always the first thing to go.
  // The number inside is her absolute remaining HP points.
  const hpGaugeWrap = document.createElement('div')
  // Bottom-left corner, above the bottom-center action row's height
  // (bottom:20px, 70px tall). 128px wide (viewBox scaled down from 160) so
  // it stays clear of the centered Shop button at the same height on a
  // 390px-wide phone.
  hpGaugeWrap.style.cssText =
    'position:absolute;left:10px;bottom:96px;width:128px;height:80px;' +
    'filter:drop-shadow(0 0 4px rgba(0,0,0,0.8))'
  // All four arcs share the same `d`/pathLength=100 path and differ only in
  // stroke-dasharray/-dashoffset, which carve out which [a,b) sub-segment
  // of that 0-100 range each one draws (see setWandoHp) — cheaper than
  // recomputing actual arc geometry for the red/purple split every frame.
  hpGaugeWrap.innerHTML =
    '<svg viewBox="0 0 160 100" width="128" height="80">' +
    '<defs>' +
    // Diagonal "[//////]" hazard-stripe pattern — a 6x6 tile rotated 45
    // degrees so the two solid-vs-transparent halves read as diagonal
    // slashes once tiled. Used only by the shield overlay below.
    '<pattern id="hp-shield-stripes" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">' +
    '<rect width="6" height="6" fill="transparent"/>' +
    '<rect width="3" height="6" fill="rgba(255,255,255,0.65)"/>' +
    '</pattern>' +
    '</defs>' +
    '<path class="hp-track-base" d="M18,84 A62,62 0 0 1 142,84" pathLength="100" fill="none" ' +
    'stroke="rgba(255,59,59,0.22)" stroke-width="16"/>' +
    '<path class="hp-track-bonus" d="M18,84 A62,62 0 0 1 142,84" pathLength="100" fill="none" ' +
    'stroke="rgba(155,107,255,0.28)" stroke-width="16"/>' +
    '<path class="hp-gauge-fill" d="M18,84 A62,62 0 0 1 142,84" pathLength="100" fill="none" ' +
    'stroke="#ff3b3b" stroke-width="16"/>' +
    '<path class="hp-gauge-fill-bonus" d="M18,84 A62,62 0 0 1 142,84" pathLength="100" fill="none" ' +
    'stroke="#9b6bff" stroke-width="16"/>' +
    // Shield-active overlay: a white semi-transparent diagonal-stripe band
    // drawn right over the whole ring (not segmented by HP/zone — it's
    // indicating the buff's on, not an HP amount), faded in/out by
    // setShieldActive via opacity rather than toggling display, so it
    // transitions instead of popping.
    '<path class="hp-shield-overlay" d="M18,84 A62,62 0 0 1 142,84" fill="none" ' +
    'stroke="url(#hp-shield-stripes)" stroke-width="20" style="opacity:0;transition:opacity 200ms"/>' +
    '<text class="hp-gauge-number" x="80" y="74" text-anchor="middle" font-size="26" font-weight="bold" ' +
    'fill="#fff" style="text-shadow:0 0 3px #000">0</text>' +
    '</svg>'
  root.appendChild(hpGaugeWrap)
  const hpTrackBase = hpGaugeWrap.querySelector('.hp-track-base')
  const hpTrackBonus = hpGaugeWrap.querySelector('.hp-track-bonus')
  const hpShieldOverlay = hpGaugeWrap.querySelector('.hp-shield-overlay')
  const hpFill = hpGaugeWrap.querySelector('.hp-gauge-fill')
  const hpFillBonus = hpGaugeWrap.querySelector('.hp-gauge-fill-bonus')
  const hpNumber = hpGaugeWrap.querySelector('.hp-gauge-number')

  // Sets `el`'s dasharray/dashoffset so it draws only the [a,b) sub-segment
  // of its pathLength=100 path (see the comment above) — clamps a trivially
  // empty segment (a >= b) to a zero-length dash so it just draws nothing
  // rather than needing a separate visibility branch.
  function setArcSegment(el, a, b) {
    const len = Math.max(0, Math.min(100, b) - Math.max(0, a))
    el.setAttribute('stroke-dasharray', `${len} ${100 - len}`)
    el.setAttribute('stroke-dashoffset', String(100 - Math.max(0, a)))
  }

  // Player stats — attack/defense/fire rate/speed/stamina (max HP), one
  // icon+value row each, directly below the HP gauge. Kept narrow (70px,
  // not the gauge's own 128px) and anchored to the same left edge so it
  // fits in the gap between the gauge's bottom (96px) and the bottom
  // action row's top (20+70=90px) without reaching that row's left edge
  // (centered, so it starts around x=80 on a 390px-wide phone) at this
  // same height.
  const playerStatsWrap = document.createElement('div')
  playerStatsWrap.style.cssText =
    // 2 columns (stamina/speed end up alone in a 3rd row) rather than one
    // tall stack of 5 — shorter, so it still clears the bottom action row
    // at this height even though "base + bonus" rows (e.g. "220 + 40")
    // make each cell wider.
    'position:absolute;left:10px;bottom:20px;display:grid;grid-template-columns:repeat(2, auto);' +
    'gap:2px 6px;white-space:nowrap;' +
    'filter:drop-shadow(0 0 3px rgba(0,0,0,0.9))'
  playerStatsWrap.innerHTML = STAT_FIELD.map(
    ({ stat }) =>
      `<div style="display:flex;align-items:center;gap:4px;background:rgba(10,15,23,0.55);` +
      `border-radius:4px;padding:1px 5px;font-size:11px;font-weight:bold;color:#fff">` +
      `<span>${STAT_ICON[stat]}</span><span class="stat-val" data-stat="${stat}">0</span></div>`
  ).join('')
  root.appendChild(playerStatsWrap)
  // "base + bonus" rows make the panel ~90px wide, which on a narrow
  // portrait phone runs under the bottom-center action row (it starts
  // around x=80 on a 390px screen). There's spare height there instead, so
  // narrow screens stack the panel just above the HP gauge (whose top is
  // bottom:96+80=176px); wider ones keep it in the corner below the gauge.
  const narrowScreen = window.matchMedia('(max-width: 480px)')
  const placeStatsPanel = () => {
    playerStatsWrap.style.bottom = narrowScreen.matches ? '182px' : '20px'
  }
  placeStatsPanel()
  narrowScreen.addEventListener('change', placeStatsPanel)
  const statValueEls = Object.fromEntries(
    STAT_FIELD.map(({ stat }) => [stat, playerStatsWrap.querySelector(`[data-stat="${stat}"]`)])
  )

  // Gold — a placeholder economy for a later shop, see
  // .scratch/wando-gogu-arts/issues/04-towers-base.md.
  const goldText = document.createElement('div')
  goldText.style.cssText =
    'position:absolute;top:32px;right:10px;font-size:13px;font-weight:bold;color:#ffcc33;' +
    'text-shadow:0 0 3px #000'
  root.appendChild(goldText)

  // Floating "+N" gold-gain popups spawn here and animate themselves away —
  // see spawnGoldGain below.
  const goldPopupLayer = document.createElement('div')
  goldPopupLayer.style.cssText = 'position:absolute;top:32px;right:10px'
  root.appendChild(goldPopupLayer)

  // Dev-only controls (AI editor link, in-game AI debug mode, "reload AI"
  // live-refetch) all live behind one "⚙ Dev" button instead of each
  // getting its own always-visible spot in the corner — see
  // .scratch/wando-gogu-arts/issues/09-ai-decision-trees.md. Vite replaces
  // import.meta.env.DEV with a literal `false` in the production build, so
  // this whole branch is dead code there and nothing here ships to players.
  let debugButton = null
  let debugPanel = null
  let refreshDataButton = null
  let setDevItemActive = () => {}
  if (import.meta.env.DEV) {
    // One round, solid button (same look as the game's own circular
    // controls) opens a solid panel of identical full-width items.
    const DEV_ACCENT = '#9b6bff'
    const devMenuButton = document.createElement('button')
    devMenuButton.textContent = '⚙'
    devMenuButton.title = 'Dev tools'
    devMenuButton.setAttribute('aria-label', 'Dev tools')
    devMenuButton.setAttribute('aria-expanded', 'false')
    devMenuButton.dataset.devMenuButton = ''
    devMenuButton.style.cssText =
      'position:absolute;top:56px;right:10px;width:44px;height:44px;border-radius:50%;' +
      `background:#1a2230;border:2px solid ${DEV_ACCENT};color:${DEV_ACCENT};font-size:22px;line-height:1;` +
      'display:flex;align-items:center;justify-content:center;padding:0;' +
      'box-shadow:0 2px 6px rgba(0,0,0,0.5);pointer-events:auto;cursor:pointer;z-index:20'
    root.appendChild(devMenuButton)

    const devMenu = document.createElement('div')
    devMenu.style.cssText =
      'position:absolute;top:108px;right:10px;display:none;flex-direction:column;gap:6px;min-width:190px;' +
      `background:#1a2230;border:2px solid ${DEV_ACCENT};border-radius:10px;padding:8px;` +
      'box-shadow:0 4px 12px rgba(0,0,0,0.5);pointer-events:auto;z-index:20'
    root.appendChild(devMenu)

    const setMenuOpen = (open) => {
      devMenu.style.display = open ? 'flex' : 'none'
      devMenuButton.setAttribute('aria-expanded', String(open))
      devMenuButton.style.background = open ? DEV_ACCENT : '#1a2230'
      devMenuButton.style.color = open ? '#1a2230' : DEV_ACCENT
    }
    devMenuButton.addEventListener('click', () => setMenuOpen(devMenu.style.display === 'none'))

    // Every menu entry is the same kind of element with the same style, so
    // links and toggles look identical. `setDevItemActive` lights one up
    // (AI Debug while debug mode is on).
    const DEV_ITEM_STYLE =
      'display:block;width:100%;text-align:left;font-family:inherit;font-size:13px;color:#e8ecf1;' +
      'background:#232d40;border:1px solid #3a4356;border-radius:6px;padding:8px 12px;' +
      'cursor:pointer;white-space:nowrap'
    const makeDevItem = (label, onClick) => {
      const item = document.createElement('button')
      item.textContent = label
      item.style.cssText = DEV_ITEM_STYLE
      item.addEventListener('mouseenter', () => (item.style.borderColor = DEV_ACCENT))
      item.addEventListener('mouseleave', () => (item.style.borderColor = item.dataset.active ? DEV_ACCENT : '#3a4356'))
      if (onClick) item.addEventListener('click', onClick)
      devMenu.appendChild(item)
      return item
    }
    setDevItemActive = (item, active) => {
      if (active) item.dataset.active = '1'
      else delete item.dataset.active
      item.style.background = active ? DEV_ACCENT : '#232d40'
      item.style.borderColor = active ? DEV_ACCENT : '#3a4356'
      item.style.color = active ? '#11161f' : '#e8ecf1'
    }

    // The AI decision-tree editor (editor.html), in a new tab.
    makeDevItem('📝  Game Data Editor', () => window.open('./editor.html', '_blank', 'noopener'))

    // In-game AI debug mode (main.js) — click any mob/tower/hero in the
    // live match to watch its decision tree evaluate, node by node,
    // against the real running World state.
    debugButton = makeDevItem('🔍  AI Debug')

    // Live refetch of every dev-editable JSON (AI trees + assignments,
    // model assignments) from the dev-server API (main.js wires this to
    // World.reloadGameData) — those writes are deliberately excluded from
    // Vite's watcher (see vite.config.js), so this is the manual way to
    // pull a saved change in without losing the running match.
    refreshDataButton = makeDevItem('🔄  Refresh Game Data')

    debugPanel = document.createElement('div')
    // z-index pinned above every other HUD layer (nothing else in this file
    // sets one, so default DOM-order stacking would otherwise put later-
    // appended elements like the match-over overlay in front of this).
    debugPanel.style.cssText =
      'position:absolute;top:10px;left:10px;z-index:1000;max-width:340px;max-height:80vh;overflow-y:auto;' +
      'background:rgba(10,15,23,0.92);border:1px solid #3a4356;border-radius:8px;padding:10px;' +
      'font-size:11px;line-height:1.5;color:#e8ecf1;display:none;pointer-events:auto'
    root.appendChild(debugPanel)
  }

  // Respawn countdown — shown only while Wando's crash sequence is grounded.
  const countdown = document.createElement('div')
  countdown.style.cssText =
    'position:absolute;left:50%;top:40%;transform:translate(-50%,-50%);display:none;' +
    'font-size:64px;font-weight:bold;color:#fff;text-shadow:0 0 10px #000'
  root.appendChild(countdown)

  const abilityBtn = document.createElement('button')
  abilityBtn.textContent = ''
  abilityBtn.style.cssText =
    'position:absolute;right:20px;bottom:20px;width:70px;height:70px;border-radius:50%;' +
    'background:#1a2230;border:3px solid #5ad1ff;pointer-events:auto;cursor:pointer'
  root.appendChild(abilityBtn)

  // Fire button — an auto-shoot toggle (main.js's setAutoFire): tap to
  // start continuous fire, tap again to stop. When on it glows and shows an
  // "AUTO" tag so the state is obvious at a glance.
  const fireBtn = document.createElement('button')
  fireBtn.textContent = '⚔'
  fireBtn.style.cssText =
    'position:absolute;right:104px;bottom:20px;width:70px;height:70px;border-radius:50%;' +
    'background:#1a2230;border:3px solid #ff5a5a;color:#fff;font-size:28px;' +
    'pointer-events:auto;cursor:pointer;transition:box-shadow 150ms,border-color 150ms'
  const autoTag = document.createElement('span')
  autoTag.textContent = 'AUTO'
  autoTag.style.cssText =
    'position:absolute;left:50%;bottom:-9px;transform:translateX(-50%);display:none;' +
    'padding:1px 6px;border-radius:6px;background:#ff5a5a;color:#1a2230;' +
    'font-size:10px;font-weight:bold;line-height:14px;letter-spacing:0.05em'
  fireBtn.appendChild(autoTag)
  root.appendChild(fireBtn)

  // Special-action buttons (rocket, turbo): icon + a dedicated cooldown
  // overlay layer (not the button's own background, so the icon stays put
  // and legible underneath a clock-wipe mask) + a key-shortcut badge. The
  // badge sits partially outside the button's own box (negative offset), so
  // the button must NOT have overflow:hidden — the mask already clips
  // itself to a circle via its own border-radius, no clipping container
  // needed, and one very nearly clipped the badge off entirely before.
  // Both live together in a centered flex row (bottom-center) rather than
  // each being individually absolute-positioned, so they stay a visually
  // paired unit regardless of viewport width.
  const specialActionsRow = document.createElement('div')
  specialActionsRow.style.cssText =
    'position:absolute;left:50%;bottom:20px;transform:translateX(-50%);display:flex;gap:10px'
  root.appendChild(specialActionsRow)

  function makeActionButton({ icon, borderColor, keyLabel }) {
    const btn = document.createElement('button')
    btn.style.cssText =
      `position:relative;width:70px;height:70px;border-radius:50%;` +
      `background:#1a2230;border:3px solid ${borderColor};color:#fff;pointer-events:auto;cursor:pointer`

    const iconEl = document.createElement('span')
    iconEl.textContent = icon
    iconEl.style.cssText =
      'position:absolute;inset:0;display:flex;align-items:center;justify-content:center;' +
      'font-size:28px;transition:filter 150ms,opacity 150ms'
    btn.appendChild(iconEl)

    // The clock-wipe: a dark pie slice whose angle shrinks from a full
    // circle (just used) back to nothing (ready) as cooldown elapses.
    const mask = document.createElement('div')
    mask.style.cssText = 'position:absolute;inset:0;border-radius:50%'
    btn.appendChild(mask)

    const label = document.createElement('span')
    label.textContent = keyLabel
    label.style.cssText =
      `position:absolute;top:-6px;right:-6px;width:20px;height:20px;border-radius:50%;` +
      `background:${borderColor};color:#1a2230;font-size:12px;font-weight:bold;line-height:20px;` +
      'text-align:center;box-shadow:0 0 2px #000'
    btn.appendChild(label)

    // Tier pips (●●○ = tier 2 of 3) — see setTier, driven by the shop's
    // Abilities tab (the player's loadout.abilityTiers).
    const tierPips = document.createElement('span')
    tierPips.style.cssText =
      `position:absolute;bottom:-7px;left:50%;transform:translateX(-50%);font-size:9px;` +
      `letter-spacing:1px;color:${borderColor};text-shadow:0 0 2px #000;white-space:nowrap`
    btn.appendChild(tierPips)

    specialActionsRow.appendChild(btn)

    return {
      button: btn,
      setCooldown(frac) {
        const pct = Math.round(frac * 100)
        mask.style.background = `conic-gradient(rgba(0,0,0,0.78) ${pct}%, transparent ${pct}%)`
        iconEl.style.filter = frac > 0 ? 'grayscale(1) brightness(0.65)' : 'none'
        iconEl.style.opacity = frac > 0 ? '0.6' : '1'
      },
      // A special attack still at tier 0 (see config.js's ABILITY_IDS/
      // World.abilityTiers) reads as permanently "on cooldown" (dimmed),
      // with the key badge replaced by a lock icon.
      setLocked(locked) {
        mask.style.background = locked ? 'rgba(0,0,0,0.78)' : mask.style.background
        iconEl.style.filter = locked ? 'grayscale(1) brightness(0.5)' : iconEl.style.filter
        iconEl.style.opacity = locked ? '0.5' : iconEl.style.opacity
        label.textContent = locked ? '🔒' : keyLabel
      },
      setTier(tier, maxTier) {
        tierPips.textContent = '●'.repeat(tier) + '○'.repeat(Math.max(0, maxTier - tier))
      },
    }
  }

  // Rocket — fires forward like the gun (see ai.js's fireRocket) rather
  // than the original straight-down bomb, which fell behind Wando as she
  // kept flying and was never actually seen.
  const rocket = makeActionButton({
    icon: '\u{1F680}',
    borderColor: '#ffa03c',
    keyLabel: '1',
  })

  // Turbo — a temporary speed boost, the other special action.
  const turbo = makeActionButton({
    icon: '⚡',
    borderColor: '#7cffb2',
    keyLabel: '2',
  })

  // Shield — the third special action: a temporary damage-reduction buff
  // (see ai.js's activateShield). Key '3' only (no letter mirror like
  // turbo's 't') — main.js explains why in its keydown handler.
  const shield = makeActionButton({
    icon: '🛡',
    borderColor: '#cfd8ff',
    keyLabel: '3',
  })

  // Level/XP — a small badge just above the fire/rocket buttons in the
  // bottom-right corner (the HP gauge moved to the bottom-left).
  const levelWrap = document.createElement('div')
  levelWrap.style.cssText = 'position:absolute;right:10px;bottom:100px;width:160px;text-align:right'
  const levelLabel = document.createElement('div')
  levelLabel.style.cssText = 'font-size:13px;font-weight:bold;color:#fff;text-shadow:0 0 3px #000'
  levelLabel.textContent = 'Lv 1'
  const xpTrack = document.createElement('div')
  xpTrack.style.cssText = 'height:5px;background:rgba(0,0,0,0.4);border-radius:3px;overflow:hidden;margin-top:2px'
  const xpFill = document.createElement('div')
  xpFill.style.cssText = 'height:100%;background:#9b6bff;width:0%'
  xpTrack.appendChild(xpFill)
  levelWrap.appendChild(levelLabel)
  levelWrap.appendChild(xpTrack)
  root.appendChild(levelWrap)

  // Shop — only shown when near the player's own base (see main.js's
  // world.isNearAllyBase), sitting just above the special-action row.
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
    const info = ABILITY_INFO[id]
    const row = document.createElement('div')
    row.style.cssText =
      'flex:1;min-width:230px;display:flex;align-items:center;gap:10px;' +
      `background:rgba(255,255,255,0.06);border-radius:8px;padding:8px 10px;border-left:3px solid ${info.color}`

    // Mirrors the HUD's own action-button circle (makeActionButton below —
    // same size proportions, border color and tier-pip placement) so an
    // ability reads as the same thing here as on the bottom-right buttons,
    // just not clickable-to-fire.
    const iconCircle = document.createElement('div')
    iconCircle.style.cssText =
      `position:relative;flex:none;width:52px;height:52px;border-radius:50%;background:#1a2230;` +
      `border:3px solid ${info.color};display:flex;align-items:center;justify-content:center;` +
      'font-size:22px;transition:filter 150ms,opacity 150ms'
    iconCircle.textContent = info.icon
    const tierPips = document.createElement('span')
    tierPips.style.cssText =
      `position:absolute;bottom:-7px;left:50%;transform:translateX(-50%);font-size:8px;` +
      `letter-spacing:1px;color:${info.color};text-shadow:0 0 2px #000;white-space:nowrap`
    iconCircle.appendChild(tierPips)
    row.appendChild(iconCircle)

    const infoEl = document.createElement('div')
    infoEl.style.flex = '1'
    infoEl.innerHTML =
      `<div style="font-weight:bold;font-size:13px">${info.name}</div>` +
      `<div style="font-size:11px;color:#9aa4b2">${info.desc}</div>` +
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
      upgradeBtn,
      tierTextEl: infoEl.querySelector('.tier-text'),
      tierPips,
      iconCircle,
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

  // Ship inventory — what's actually mounted in each of the 6 slots right
  // now, laid out as a grid over a ship blueprint so "what do I have"
  // reads as a loadout diagram instead of scanning every catalog row's
  // Buy/Equipped button state on the left. Kept in sync by updateShop, the
  // same call main.js already makes every frame for the catalog.
  const shopRightCol = document.createElement('div')
  shopRightCol.style.cssText =
    'flex:none;width:260px;min-height:0;overflow-y:auto;border-left:1px solid #3a4356;padding-left:16px'
  shopBody.appendChild(shopRightCol)

  const shopLoadout = document.createElement('div')
  shopLoadout.style.cssText = 'display:flex;flex-direction:column;gap:6px'
  const loadoutTitle = document.createElement('div')
  loadoutTitle.textContent = 'Ship Inventory'
  loadoutTitle.style.cssText = 'font-weight:bold;font-size:13px;color:#9aa4b2'
  shopLoadout.appendChild(loadoutTitle)

  // The blueprint is the positioning context (position:relative) for both
  // its own background SVG and the slot grid stacked on top of it — later
  // DOM siblings paint over earlier ones at the same (static) stacking
  // level, so the grid simply needs to come after the SVG in markup.
  const blueprint = document.createElement('div')
  blueprint.style.cssText =
    'position:relative;aspect-ratio:3/4;border-radius:10px;overflow:hidden;' +
    'background:#0c1826;border:1px solid #1f3a52'
  blueprint.innerHTML = SHIP_BLUEPRINT_SVG
  shopLoadout.appendChild(blueprint)

  // Slot layout mirrors ship anatomy: nose weapon flanked by wing-mounted
  // utility up top, hull/engine/tail-fin utility along the bottom.
  const LOADOUT_SLOTS = [
    { key: 'utility0', label: 'Utility' },
    { key: 'cannon', label: 'Cannon' },
    { key: 'utility1', label: 'Utility' },
    { key: 'armor', label: 'Armor' },
    { key: 'engine', label: 'Engine' },
    { key: 'utility2', label: 'Utility' },
  ]
  const slotGrid = document.createElement('div')
  slotGrid.style.cssText =
    'position:absolute;inset:8px;display:grid;grid-template-columns:1fr 1fr 1fr;' +
    'grid-template-rows:1fr 1fr;gap:6px'
  blueprint.appendChild(slotGrid)
  const loadoutValueEls = {}
  for (const slot of LOADOUT_SLOTS) {
    const cell = document.createElement('div')
    cell.style.cssText =
      'display:flex;flex-direction:column;align-items:center;justify-content:center;gap:2px;' +
      'background:rgba(10,22,34,0.75);border:1px solid rgba(90,209,255,0.35);border-radius:8px;' +
      'padding:4px;text-align:center;min-width:0;overflow:hidden'
    const label = document.createElement('div')
    label.textContent = slot.label
    label.style.cssText = 'font-size:10px;color:#6fa8c9;white-space:nowrap'
    const value = document.createElement('div')
    value.style.cssText = 'font-size:10px;font-weight:bold;color:#5a6478;line-height:1.25'
    value.textContent = '— empty —'
    cell.appendChild(label)
    cell.appendChild(value)
    slotGrid.appendChild(cell)
    loadoutValueEls[slot.key] = value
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
      `<div style="font-size:11px;color:#9aa4b2">${SLOT_LABEL[mod.slot]} · ${mod.cost}g</div>` +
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
    moduleRows[mod.id] = { buyBtn, row, categories: moduleCategories(mod) }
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

  // Hit marker — a brief flash next to the crosshair confirming a shot
  // actually landed, since the crosshair alone gives no feedback on a hit.
  // Big and high-contrast on purpose: four thick diagonal ticks around the
  // crosshair, each with a black outline + glow so it reads against bright
  // sky, dark space and explosions alike. Pops in oversized, settles to 1x.
  const HIT_MARKER_SIZE = 84
  const hitMarker = document.createElement('div')
  hitMarker.style.cssText =
    `position:absolute;left:50%;top:50%;width:${HIT_MARKER_SIZE}px;height:${HIT_MARKER_SIZE}px;` +
    'transform:translate(-50%,-50%) scale(1.6);opacity:0;pointer-events:none;' +
    'transition:transform 180ms ease-out,opacity 220ms ease-out'
  hitMarker.innerHTML = [45, 135, 225, 315]
    .map(
      (deg) =>
        '<div style="position:absolute;left:50%;top:50%;width:26px;height:5px;margin:-2.5px 0 0 -13px;' +
        'background:#ffd23f;border-radius:2px;' +
        'box-shadow:0 0 0 1.5px #000,0 0 10px 2px rgba(255,170,40,0.9);' +
        `transform:rotate(${deg}deg) translateX(24px)"></div>`,
    )
    .join('')
  root.appendChild(hitMarker)
  let hitMarkerTimer = null

  // Damage direction indicator — a red chevron centered on screen, rotated
  // to point toward whoever just hit Wando (relative to her current
  // heading: 0deg points straight up the screen = dead ahead). Positioned
  // with an outward offset (not literally on a single center pixel) since a
  // direction needs some length to actually read as pointing somewhere.
  // Big on purpose: a 60x46 chevron well clear of the crosshair/hit marker,
  // with a black outline (stacked tight drop-shadows) and a red glow.
  const damageIndicator = document.createElement('div')
  damageIndicator.style.cssText =
    'position:absolute;left:50%;top:50%;width:0;height:0;opacity:0;pointer-events:none;' +
    'transition:opacity 500ms ease-out,transform 500ms ease-out'
  damageIndicator.innerHTML =
    '<div style="position:absolute;left:-30px;top:-130px;width:0;height:0;' +
    'border-left:30px solid transparent;border-right:30px solid transparent;' +
    'border-bottom:46px solid #ff2a2a;' +
    'filter:drop-shadow(0 0 1.5px #000) drop-shadow(0 0 1.5px #000) drop-shadow(0 0 12px rgba(255,40,40,0.95))"></div>'
  root.appendChild(damageIndicator)
  let damageIndicatorTimer = null

  // Red screen-edge flash on every hit taken, so damage registers even when
  // your eyes are on the target rather than the chevron.
  const damageFlash = document.createElement('div')
  damageFlash.style.cssText =
    'position:absolute;inset:0;pointer-events:none;opacity:0;' +
    'box-shadow:inset 0 0 90px 30px rgba(255,20,20,0.75)'
  root.appendChild(damageFlash)

  // Gyroscope instrument — a cockpit artificial-horizon ball (pitch, as a
  // vertical sky/ground split) plus a rotating heading marker (yaw). Added
  // 2026-11-25 since pitch no longer auto-levels, so the player needs a way
  // to read their current attitude — see
  // .scratch/wando-gogu-arts/issues/06-controls-camera.md.
  const GYRO_SIZE = 84
  const gyroWrap = document.createElement('div')
  gyroWrap.style.cssText =
    `position:absolute;left:16px;top:16px;width:${GYRO_SIZE}px;height:${GYRO_SIZE}px;` +
    'border-radius:50%;overflow:hidden;border:3px solid #cfd8e3;background:#000'
  root.appendChild(gyroWrap)

  const horizon = document.createElement('div')
  horizon.style.cssText =
    'position:absolute;left:-30%;top:-100%;width:160%;height:300%;' +
    'background:linear-gradient(to bottom, #5ad1ff 0%, #5ad1ff 50%, #3f6b3a 50%, #3f6b3a 100%)'
  gyroWrap.appendChild(horizon)

  const headingRing = document.createElement('div')
  headingRing.style.cssText = 'position:absolute;inset:0'
  const headingMarker = document.createElement('div')
  headingMarker.style.cssText =
    'position:absolute;left:50%;top:3px;width:0;height:0;margin-left:-5px;' +
    'border-left:5px solid transparent;border-right:5px solid transparent;border-bottom:7px solid #ffcc33'
  headingRing.appendChild(headingMarker)
  gyroWrap.appendChild(headingRing)

  const nose = document.createElement('div')
  nose.style.cssText =
    'position:absolute;left:50%;top:50%;width:30px;height:3px;background:#fff;' +
    'transform:translate(-50%,-50%);box-shadow:0 0 2px #000'
  gyroWrap.appendChild(nose)

  // Event log — "X destroyed Y" lines fed by World.js's eventLog. main.js
  // calls syncLog only when the log's version changes; lines are keyed by
  // entry id so a counter bump just rewrites that one line's counter. Sits
  // below the gyro, in the same top-left corner.
  const MAX_LOG_LINES = 6
  const logLines = new Map() // entry id -> div
  // Friendly = blue, enemy = red — lighter tints of the HUD's team colors
  // (#3a7bd5 / #d5473a), which are too dark to read as small text here.
  const LOG_TEAM_COLOR = { [TEAM.ALLY]: '#6fb1ff', [TEAM.ENEMY]: '#ff6b5e' }
  const logSubjectSpan = ({ label, team }) => {
    const span = document.createElement('span')
    span.textContent = label
    span.style.cssText = `color:${LOG_TEAM_COLOR[team] ?? '#fff'};font-weight:bold`
    return span
  }
  const logWrap = document.createElement('div')
  logWrap.style.cssText =
    `position:absolute;left:16px;top:${16 + GYRO_SIZE + 8}px;width:210px;` +
    'display:flex;flex-direction:column;gap:3px;font-size:11px'
  root.appendChild(logWrap)

  const overlay = document.createElement('div')
  overlay.style.cssText =
    'position:absolute;inset:0;display:none;align-items:center;justify-content:center;' +
    'flex-direction:column;gap:16px;background:rgba(0,0,0,0.6);pointer-events:none'
  const overlayText = document.createElement('div')
  overlayText.style.cssText = 'font-size:40px;font-weight:bold'
  const restartBtn = document.createElement('button')
  restartBtn.textContent = 'Restart'
  restartBtn.style.cssText =
    'font-size:18px;padding:10px 20px;border-radius:8px;background:#5ad1ff;border:none;pointer-events:auto;cursor:pointer'
  overlay.appendChild(overlayText)
  overlay.appendChild(restartBtn)
  root.appendChild(overlay)

  return {
    abilityButton: abilityBtn,
    fireButton: fireBtn,
    rocketButton: rocket.button,
    turboButton: turbo.button,
    shieldButton: shield.button,
    restartButton: restartBtn,
    debugButton,
    setDevItemActive,
    refreshDataButton,
    setDebugPanelVisible(visible) {
      if (debugPanel) debugPanel.style.display = visible ? 'block' : 'none'
    },
    // `unit` only for its label/team/hp (debug panel header); `treeRoot` is
    // the static tree shape (aiTrees/registry.js) the unit's kind runs;
    // `trace` is World.debugTrace, this tick's node id -> 'success'/
    // 'failure' (a node missing from it simply wasn't reached this tick —
    // e.g. a selector branch a success upstream short-circuited).
    renderDebugUnit(unit, treeRoot, trace) {
      if (!debugPanel) return
      if (!unit) {
        debugPanel.innerHTML = '<div style="color:#8fa0b8">Click a unit (mob, tower, or a hero) to watch its AI tree.</div>'
        return
      }
      const renderNode = (node) => {
        const def = DEBUG_BLOCKS_BY_ID[node.type] || DEBUG_BLOCKS_BY_ID[node.block]
        const status = trace[node.id]
        const color = DEBUG_STATUS_COLOR[status] || DEBUG_NOT_RUN_COLOR
        const label = def ? def.label : node.type
        const params = Object.entries(node.params || {})
          .map(([k, v]) => `${k}=${v}`)
          .join(', ')
        let html =
          `<div style="margin-left:10px;border-left:2px solid ${color};padding-left:6px;margin-top:3px">` +
          `<span style="color:${color};font-weight:bold">${label}</span>`
        if (params) html += ` <span style="color:#8fa0b8">(${params})</span>`
        for (const child of node.children || []) html += renderNode(child)
        html += '</div>'
        return html
      }
      const header = `<div style="font-weight:bold;margin-bottom:4px">${unit.kind}${unit.aiTreeKey === 'ace' ? ' (ace)' : ''} — ${Math.round(unit.hp)}/${unit.maxHp} hp${unit.alive ? '' : ' (dead)'}</div>`
      debugPanel.innerHTML = header + (treeRoot ? renderNode(treeRoot) : '<div style="color:#8fa0b8">No tree assigned.</div>')
    },
    // `baseMaxHp` (Hero.baseMaxHp — her level-1/no-modules max) defaults to
    // `maxHp` so a caller that doesn't pass it just gets the old
    // all-one-color behavior (no bonus zone to carve out).
    // sB splits the arc into a base-HP zone [0, sB] and a bonus-HP zone
    // [sB, 100] (0 bonus -> sB=100, so the bonus zone/segments collapse to
    // nothing and this behaves exactly like the old single-color gauge).
    // The filled range is [0, filledEnd]: this gauge's fill always grows
    // from the ring's left end, so as HP drops, filledEnd shrinks and the
    // fill's *right* edge recedes leftward first — meaning the bonus zone
    // (pinned to the right end, at [sB,100]) is always the first thing to
    // empty out, before any of the base zone to its left does. That's
    // exactly the "extra HP depletes before base HP" behavior a purple
    // overhealth-style segment should have.
    setWandoHp(hp, maxHp, baseMaxHp = maxHp) {
      const frac = Math.max(0, Math.min(1, hp / maxHp))
      const sB = maxHp > 0 ? (100 * Math.min(baseMaxHp, maxHp)) / maxHp : 100
      const filledEnd = 100 * frac
      setArcSegment(hpTrackBase, 0, sB)
      setArcSegment(hpTrackBonus, sB, 100)
      setArcSegment(hpFill, 0, Math.min(sB, filledEnd))
      setArcSegment(hpFillBonus, sB, filledEnd)
      hpNumber.textContent = String(Math.max(0, Math.round(hp)))
    },
    // `stats` = { attack, defense, fireRate, speed, stamina } — raw
    // display values already computed by the caller (main.js), not Hero
    // internals, same as setWandoHp. defense is shown as a percentage,
    // fireRate as shots/sec; attack/speed/stamina are shown as-is.
    // `base` = level-only values, `total` = with equipped modules. Each row
    // reads "base + bonus" (bonus in green, e.g. "20 + 13", "5 + 8%"), or
    // just the base value when no module boosts that stat.
    setPlayerStats(base, total = base) {
      for (const { stat } of STAT_FIELD) {
        const { format, unit } = STAT_DISPLAY[stat]
        const b = format(base[stat])
        const t = format(total[stat])
        const bonus = Math.round((t - b) * 10) / 10
        const key = `${b}|${bonus}`
        const el = statValueEls[stat]
        if (el.dataset.key === key) continue // unchanged — skip the DOM write
        el.dataset.key = key
        el.innerHTML = ''
        el.append(`${b}`)
        if (bonus > 0) {
          const span = document.createElement('span')
          span.style.color = '#7cffb2'
          span.textContent = ` + ${bonus}`
          el.append(span)
        }
        el.append(unit)
      }
    },
    setAllyBaseHp(frac) {
      allyBase.fill.style.width = `${Math.max(0, frac) * 100}%`
    },
    setEnemyBaseHp(frac) {
      enemyBase.fill.style.width = `${Math.max(0, frac) * 100}%`
    },
    setAbilityCooldown(frac) {
      // frac: 1 = just used (fully on cooldown), 0 = ready.
      const pct = Math.round(frac * 100)
      abilityBtn.style.background = `conic-gradient(rgba(0,0,0,0.75) ${pct}%, #1a2230 ${pct}%)`
    },
    setAutoFire(on) {
      fireBtn.style.borderColor = on ? '#ffb0a0' : '#ff5a5a'
      fireBtn.style.boxShadow = on ? '0 0 0 3px #ff5a5a,0 0 18px 4px rgba(255,90,90,0.85)' : 'none'
      autoTag.style.display = on ? 'block' : 'none'
    },
    setFireCooldown(frac) {
      const pct = Math.round(frac * 100)
      fireBtn.style.background = `conic-gradient(rgba(0,0,0,0.75) ${pct}%, #1a2230 ${pct}%)`
    },
    // frac: 1 = just used (fully masked/dimmed), 0 = ready.
    setRocketCooldown(frac) {
      rocket.setCooldown(frac)
    },
    setTurboCooldown(frac) {
      turbo.setCooldown(frac)
    },
    setShieldCooldown(frac) {
      shield.setCooldown(frac)
    },
    setRocketLocked(locked) {
      rocket.setLocked(locked)
    },
    setTurboLocked(locked) {
      turbo.setLocked(locked)
    },
    setShieldLocked(locked) {
      shield.setLocked(locked)
    },
    // tiers = loadout.abilityTiers ({ rocket, turbo, shield }, each 0-
    // ABILITY_MAX_TIER) — updates every action button's pip row at once.
    setAbilityTiers(tiers, maxTier) {
      rocket.setTier(tiers.rocket, maxTier)
      turbo.setTier(tiers.turbo, maxTier)
      shield.setTier(tiers.shield, maxTier)
    },
    // Toggles the white diagonal-stripe overlay on Wando's HP ring (see
    // hpShieldOverlay below) while her damage-reduction shield is up.
    setShieldActive(active) {
      hpShieldOverlay.style.opacity = active ? '1' : '0'
    },
    // xpFrac: 0..1 progress toward the next level (callers pass 1 at the
    // level cap, where there's no "next" to show progress toward).
    setLevel(level, xpFrac) {
      levelLabel.textContent = `Lv ${level}`
      xpFill.style.width = `${Math.max(0, Math.min(1, xpFrac)) * 100}%`
    },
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
    syncLog(entries) {
      const visible = entries.slice(-MAX_LOG_LINES)
      const keep = new Set(visible.map((e) => e.id))
      for (const [id, line] of logLines) {
        if (!keep.has(id)) {
          line.remove()
          logLines.delete(id)
        }
      }
      for (const entry of visible) {
        let line = logLines.get(entry.id)
        if (!line) {
          line = document.createElement('div')
          line.style.cssText =
            'color:#fff;text-shadow:0 0 3px #000;background:rgba(0,0,0,0.4);border-radius:4px;' +
            'padding:2px 6px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis'
          logLines.set(entry.id, line)
          logWrap.appendChild(line) // ids only grow, so appending keeps order
        }
        if (!line.firstChild) {
          // Built once per entry; only the counter and coin texts change
          // afterwards (a squashed repeat bumps both).
          line._counter = document.createElement('span')
          line._gold = document.createElement('span')
          line._gold.style.cssText = 'color:#ffcc33;font-weight:bold'
          line.append(
            logSubjectSpan(entry.subject),
            ` ${entry.verb} `,
            logSubjectSpan(entry.object),
            line._counter,
            line._gold,
          )
        }
        const countText = entry.count > 1 ? ` (x${entry.count})` : ''
        if (line._counter.textContent !== countText) line._counter.textContent = countText
        // Coins the player earned from this entry's kill(s), if any.
        const goldText = entry.gold > 0 ? ` +${entry.gold} 💰` : ''
        if (line._gold.textContent !== goldText) line._gold.textContent = goldText
      }
    },
    moduleBuyButtons: Object.fromEntries(Object.entries(moduleRows).map(([id, r]) => [id, r.buyBtn])),
    abilityUpgradeButtons: Object.fromEntries(ABILITY_IDS.map((id) => [id, abilityRows[id].upgradeBtn])),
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
    updateShop(gold, equippedModules) {
      shopGoldText.textContent = `\u{1F4B0} ${gold}`
      const slotModules = {
        cannon: equippedModules.cannon,
        armor: equippedModules.armor,
        engine: equippedModules.engine,
        utility0: equippedModules.utility[0],
        utility1: equippedModules.utility[1],
        utility2: equippedModules.utility[2],
      }
      for (const [key, mod] of Object.entries(slotModules)) {
        const el = loadoutValueEls[key]
        if (!mod) {
          el.textContent = '— empty —'
          el.style.color = '#5a6478'
        } else {
          const badges = moduleStatBadges(mod)
          el.innerHTML = badges
            ? `${mod.name}<div style="font-weight:normal;font-size:9px">${badges}</div>`
            : mod.name
          el.style.color = '#fff'
        }
      }
      const equippedIds = new Set(
        [
          equippedModules.cannon?.id,
          equippedModules.armor?.id,
          equippedModules.engine?.id,
          ...equippedModules.utility.map((m) => m?.id),
        ].filter(Boolean)
      )
      for (const mod of MODULE_CATALOG) {
        const { buyBtn } = moduleRows[mod.id]
        const equipped = equippedIds.has(mod.id)
        const affordable = gold >= mod.cost
        buyBtn.disabled = !affordable
        buyBtn.style.opacity = affordable ? '1' : '0.4'
        buyBtn.textContent = equipped ? 'Equipped' : 'Buy'
      }
    },
    // allyFracs: [nearBaseFrac, nearMidFrac]. enemyFracsMidFirst:
    // [nearMidFrac, nearBaseFrac] — already in the left-to-right display
    // order for the enemy group, which mirrors the ally group outward from
    // the shared midpoint.
    // allyLanes/enemyLanes: one [nearBase, nearMid] HP-fraction pair per
    // lane, in LANE_X order (left to right on screen).
    setTowerStates(allyLanes, enemyLanes) {
      for (const [group, lanes] of [[allyTowers, allyLanes], [enemyTowers, enemyLanes]]) {
        group.lanes.forEach((icons, i) => {
          setTowerIcon(icons.nearBase, lanes[i]?.[0] ?? 0)
          setTowerIcon(icons.nearMid, lanes[i]?.[1] ?? 0)
        })
      }
    },
    setGyro(yawRad, pitchFrac) {
      // pitchFrac: -1..1 (nose down..nose up). Nose up moves the horizon
      // strip down in the display (you're looking up into more sky).
      const offsetPx = pitchFrac * GYRO_SIZE * 0.5
      horizon.style.transform = `translateY(${offsetPx}px)`
      const yawDeg = (yawRad * 180) / Math.PI
      headingRing.style.transform = `rotate(${-yawDeg}deg)`
    },
    showMatchOver(won) {
      overlay.style.display = 'flex'
      overlayText.textContent = won ? 'VICTORY' : 'DEFEAT'
      overlayText.style.color = won ? '#5ad1ff' : '#ff5a5a'
    },
    setCrosshairVisible(visible) {
      crosshair.style.display = visible ? 'block' : 'none'
    },
    setTargetedWarning(isTargeted) {
      targetedWarning.style.opacity = isTargeted ? '1' : '0'
    },
    // marks: [{ x, y, size, color, label }] in CSS px — x/y is the center,
    // size the bracket's full height. Pass [] to clear.
    setScannerMarks(marks) {
      for (let i = 0; i < marks.length; i++) {
        const { x, y, size, color, label } = marks[i]
        const el = getScannerMark(i)
        const w = size * 0.85
        el.style.display = 'block'
        el.style.width = `${w}px`
        el.style.height = `${size}px`
        el.style.transform = `translate(${x - w / 2}px,${y - size / 2}px)`
        el.style.color = color
        el._label.textContent = label || ''
      }
      for (let i = marks.length; i < scannerPool.length; i++) scannerPool[i].style.display = 'none'
    },
    // lead: { tx, ty, lx, ly, onTarget } in CSS px (target center, lead
    // point), or null to hide.
    setLeadIndicator(lead) {
      if (!lead) {
        leadLayer.style.display = 'none'
        return
      }
      leadLayer.style.display = 'block'
      leadTether.setAttribute('x1', lead.tx)
      leadTether.setAttribute('y1', lead.ty)
      leadTether.setAttribute('x2', lead.lx)
      leadTether.setAttribute('y2', lead.ly)
      leadPip.setAttribute('cx', lead.lx)
      leadPip.setAttribute('cy', lead.ly)
      leadPip.setAttribute('fill', lead.onTarget ? LEAD_COLOR : 'none')
      leadPip.setAttribute('fill-opacity', lead.onTarget ? '0.55' : '0')
    },
    setGold(amount) {
      goldText.textContent = `\u{1F4B0} ${amount}`
    },
    showHitMarker() {
      clearTimeout(hitMarkerTimer)
      // Reset to the start state synchronously, then let the next frame
      // apply the transition target — otherwise the browser coalesces the
      // "already there" state and skips the transition on repeat hits.
      hitMarker.style.transition = 'none'
      hitMarker.style.transform = 'translate(-50%,-50%) scale(1.6)'
      hitMarker.style.opacity = '0'
      requestAnimationFrame(() => {
        hitMarker.style.transition = 'transform 120ms ease-out,opacity 80ms ease-out'
        hitMarker.style.transform = 'translate(-50%,-50%) scale(1)'
        hitMarker.style.opacity = '1'
        hitMarkerTimer = setTimeout(() => {
          hitMarker.style.transition = 'transform 260ms ease-in,opacity 260ms ease-in'
          hitMarker.style.transform = 'translate(-50%,-50%) scale(0.85)'
          hitMarker.style.opacity = '0'
        }, 400)
      })
    },
    // angleDeg: 0 = attacker dead ahead, 90 = to the right, 180 = behind,
    // -90/270 = to the left — relative to Wando's current heading.
    setDamageDirection(angleDeg) {
      clearTimeout(damageIndicatorTimer)
      damageIndicator.style.transition = 'none'
      damageIndicator.style.transform = `translate(-50%,-50%) rotate(${angleDeg}deg) scale(1.4)`
      damageIndicator.style.opacity = '0'
      damageFlash.style.transition = 'none'
      damageFlash.style.opacity = '1'
      // Force a style flush so opacity:1 is actually applied before the
      // fade below starts — otherwise 1 -> 0 coalesces and nothing shows.
      void damageFlash.offsetWidth
      requestAnimationFrame(() => {
        damageIndicator.style.transition = 'opacity 120ms ease-out,transform 160ms ease-out'
        damageIndicator.style.transform = `translate(-50%,-50%) rotate(${angleDeg}deg) scale(1)`
        damageIndicator.style.opacity = '1'
        damageFlash.style.transition = 'opacity 600ms ease-out'
        damageFlash.style.opacity = '0'
        damageIndicatorTimer = setTimeout(() => {
          damageIndicator.style.transition = 'opacity 500ms ease-out,transform 500ms ease-out'
          damageIndicator.style.opacity = '0'
        }, 550)
      })
    },
    spawnGoldGain(amount) {
      const el = document.createElement('div')
      el.textContent = `+${amount}`
      el.style.cssText =
        'position:absolute;top:0;right:0;font-size:13px;font-weight:bold;color:#ffe08a;' +
        'text-shadow:0 0 3px #000;transition:transform 850ms ease-out,opacity 850ms ease-out;' +
        'transform:translateY(0);opacity:1'
      goldPopupLayer.appendChild(el)
      requestAnimationFrame(() => {
        el.style.transform = 'translateY(-28px)'
        el.style.opacity = '0'
      })
      setTimeout(() => el.remove(), 900)
    },
    // seconds: null/0 hides it, otherwise shows a big centered number.
    setRespawnCountdown(seconds) {
      if (!seconds) {
        countdown.style.display = 'none'
        return
      }
      countdown.style.display = 'block'
      countdown.textContent = String(seconds)
    },
  }
}
