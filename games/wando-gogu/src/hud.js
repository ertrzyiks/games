// DOM-overlay HUD: HP bars for Wando/both bases, the ability button (same
// bottom-corner pattern as the shooter's Gogu button), and the match-over
// overlay. See .scratch/wando-gogu-arts/issues/04-towers-base.md and
// 06-controls-camera.md.
import { MODULE_CATALOG, TEAM } from './config.js'

const SLOT_LABEL = { cannon: 'Cannon', armor: 'Armor', engine: 'Engine', utility: 'Utility' }

export function createHud(container) {
  const root = document.createElement('div')
  root.style.cssText =
    'position:absolute;inset:0;pointer-events:none;font-family:sans-serif;color:#fff;user-select:none'
  container.appendChild(root)

  // Crosshair — fixed at screen center, marking exactly where manual fire's
  // straight-ahead raycast points (see ai.js's findForwardTarget).
  const crosshair = document.createElement('div')
  crosshair.style.cssText =
    'position:absolute;left:50%;top:50%;width:24px;height:24px;transform:translate(-50%,-50%)'
  crosshair.innerHTML =
    '<div style="position:absolute;left:50%;top:0;width:2px;height:8px;background:#fff;transform:translateX(-50%);box-shadow:0 0 2px #000"></div>' +
    '<div style="position:absolute;left:50%;bottom:0;width:2px;height:8px;background:#fff;transform:translateX(-50%);box-shadow:0 0 2px #000"></div>' +
    '<div style="position:absolute;top:50%;left:0;height:2px;width:8px;background:#fff;transform:translateY(-50%);box-shadow:0 0 2px #000"></div>' +
    '<div style="position:absolute;top:50%;right:0;height:2px;width:8px;background:#fff;transform:translateY(-50%);box-shadow:0 0 2px #000"></div>'
  root.appendChild(crosshair)

  // Threat Scanner brackets — a [ ] pair around every enemy in range while
  // the Threat Scanner module is equipped (main.js projects positions into
  // screen space and calls setScannerMarks every frame). Elements are
  // pooled and only shown/hidden/moved, never rebuilt per frame.
  const scannerLayer = document.createElement('div')
  scannerLayer.style.cssText = 'position:absolute;inset:0;overflow:hidden;pointer-events:none'
  root.appendChild(scannerLayer)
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

  // Battle-state strip: both bases and all four towers laid out like an
  // unrolled lane — [ally base][ally tower near-base][ally tower near-mid]
  // -- [enemy tower near-mid][enemy tower near-base][enemy base] — as one
  // compact unit centered on screen (not stretched edge-to-edge), with a
  // thin divider line marking the lane's midpoint between the two groups.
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

  function makeTowerIcon(color) {
    const track = document.createElement('div')
    track.style.cssText =
      'position:relative;width:18px;height:30px;background:rgba(0,0,0,0.4);border-radius:4px;' +
      'overflow:hidden;flex:none'
    const fill = document.createElement('div')
    fill.style.cssText = `position:absolute;left:0;right:0;bottom:0;background:${color};height:100%;` +
      'transition:height 150ms,background 150ms'
    track.appendChild(fill)
    return { el: track, fill, color }
  }

  const allyBase = makeBaseBar('#3a7bd5')
  const allyTowerNearBase = makeTowerIcon('#3a7bd5')
  const allyTowerNearMid = makeTowerIcon('#3a7bd5')
  allyGroup.appendChild(allyBase.el)
  allyGroup.appendChild(allyTowerNearBase.el)
  allyGroup.appendChild(allyTowerNearMid.el)

  const enemyTowerNearMid = makeTowerIcon('#d5473a')
  const enemyTowerNearBase = makeTowerIcon('#d5473a')
  const enemyBase = makeBaseBar('#d5473a')
  enemyGroup.appendChild(enemyTowerNearMid.el)
  enemyGroup.appendChild(enemyTowerNearBase.el)
  enemyGroup.appendChild(enemyBase.el)

  function setTowerIcon(icon, frac) {
    icon.fill.style.height = `${Math.max(0, frac) * 100}%`
    icon.fill.style.background = frac > 0 ? icon.color : '#2a2a2a'
  }

  // Wando's own HP — just a thick red donut slice (half ring, flat edge
  // down) that drains from its right end toward the left as she loses HP,
  // over a faint red track showing what's missing.
  // The number inside is her absolute remaining HP points.
  const hpGaugeWrap = document.createElement('div')
  // Bottom-left corner, above the bottom-center action row's height
  // (bottom:20px, 70px tall). 128px wide (viewBox scaled down from 160) so
  // it stays clear of the centered Shop button at the same height on a
  // 390px-wide phone.
  hpGaugeWrap.style.cssText =
    'position:absolute;left:10px;bottom:96px;width:128px;height:80px;' +
    'filter:drop-shadow(0 0 4px rgba(0,0,0,0.8))'
  hpGaugeWrap.innerHTML =
    '<svg viewBox="0 0 160 100" width="128" height="80">' +
    '<path d="M18,84 A62,62 0 0 1 142,84" fill="none" stroke="rgba(255,59,59,0.22)" stroke-width="16"/>' +
    // pathLength=100 so the dash offset is simply (100 - HP%).
    '<path class="hp-gauge-fill" d="M18,84 A62,62 0 0 1 142,84" pathLength="100" fill="none" ' +
    'stroke="#ff3b3b" stroke-width="16" stroke-dasharray="100" stroke-dashoffset="0"/>' +
    '<text class="hp-gauge-number" x="80" y="74" text-anchor="middle" font-size="26" font-weight="bold" ' +
    'fill="#fff" style="text-shadow:0 0 3px #000">0</text>' +
    '</svg>'
  root.appendChild(hpGaugeWrap)
  const hpFill = hpGaugeWrap.querySelector('.hp-gauge-fill')
  const hpNumber = hpGaugeWrap.querySelector('.hp-gauge-number')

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

  // Dev-only link to the AI decision-tree editor (editor.html) — see
  // .scratch/wando-gogu-arts/issues/09-ai-decision-trees.md. Vite replaces
  // import.meta.env.DEV with a literal `false` in the production build, so
  // this branch is dead code there and the link never ships to players.
  if (import.meta.env.DEV) {
    const editorLink = document.createElement('a')
    editorLink.textContent = '✎ AI Editor'
    editorLink.href = './editor.html'
    editorLink.target = '_blank'
    editorLink.rel = 'noopener'
    editorLink.style.cssText =
      'position:absolute;top:52px;right:10px;font-size:11px;color:#9b6bff;' +
      'text-shadow:0 0 3px #000;pointer-events:auto;text-decoration:underline'
    root.appendChild(editorLink)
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

    specialActionsRow.appendChild(btn)

    return {
      button: btn,
      setCooldown(frac) {
        const pct = Math.round(frac * 100)
        mask.style.background = `conic-gradient(rgba(0,0,0,0.78) ${pct}%, transparent ${pct}%)`
        iconEl.style.filter = frac > 0 ? 'grayscale(1) brightness(0.65)' : 'none'
        iconEl.style.opacity = frac > 0 ? '0.6' : '1'
      },
      // A special attack not yet unlocked (see config.js's ROCKET_UNLOCK_LEVEL/
      // TURBO_UNLOCK_LEVEL) reads as permanently "on cooldown" (dimmed), with
      // the key badge replaced by the level it unlocks at.
      setLocked(locked, unlockLevel) {
        if (locked) {
          mask.style.background = 'rgba(0,0,0,0.78)'
          iconEl.style.filter = 'grayscale(1) brightness(0.5)'
          iconEl.style.opacity = '0.5'
          label.textContent = `Lv${unlockLevel}`
        } else {
          label.textContent = keyLabel
        }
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
  shopPanel.style.cssText =
    'position:absolute;inset:0;display:none;align-items:center;justify-content:center;' +
    'background:rgba(0,0,0,0.75);pointer-events:auto;padding:16px'
  root.appendChild(shopPanel)

  const shopCard = document.createElement('div')
  shopCard.style.cssText =
    'background:#1a2230;border:2px solid #cfd8e3;border-radius:12px;padding:16px;' +
    'max-width:380px;width:100%;max-height:85vh;overflow-y:auto'
  shopPanel.appendChild(shopCard)

  const shopHeader = document.createElement('div')
  shopHeader.style.cssText =
    'display:flex;justify-content:space-between;align-items:center;margin-bottom:10px;font-size:18px'
  const shopTitle = document.createElement('span')
  shopTitle.textContent = 'Shop'
  shopTitle.style.fontWeight = 'bold'
  const shopGoldText = document.createElement('span')
  shopGoldText.style.cssText = 'color:#ffcc33;font-weight:bold;font-size:15px'
  shopHeader.appendChild(shopTitle)
  shopHeader.appendChild(shopGoldText)
  shopCard.appendChild(shopHeader)

  const shopList = document.createElement('div')
  shopList.style.cssText = 'display:flex;flex-direction:column;gap:8px'
  shopCard.appendChild(shopList)

  const moduleRows = {}
  for (const mod of MODULE_CATALOG) {
    const row = document.createElement('div')
    row.style.cssText =
      'display:flex;justify-content:space-between;align-items:center;gap:10px;' +
      'background:rgba(255,255,255,0.06);border-radius:8px;padding:8px 10px'
    const info = document.createElement('div')
    info.innerHTML =
      `<div style="font-weight:bold;font-size:13px">${mod.name}</div>` +
      `<div style="font-size:11px;color:#9aa4b2">${SLOT_LABEL[mod.slot]} · ${mod.cost}g</div>` +
      (mod.desc ? `<div style="font-size:11px;color:#cfd8e3">${mod.desc}</div>` : '')
    const buyBtn = document.createElement('button')
    buyBtn.textContent = 'Buy'
    buyBtn.style.cssText =
      'padding:7px 16px;border-radius:16px;border:none;background:#5ad1ff;color:#0a1622;' +
      'font-weight:bold;pointer-events:auto;cursor:pointer;flex:none;font-size:13px'
    row.appendChild(info)
    row.appendChild(buyBtn)
    shopList.appendChild(row)
    moduleRows[mod.id] = { buyBtn }
  }

  const closeShopBtn = document.createElement('button')
  closeShopBtn.textContent = 'Close'
  closeShopBtn.style.cssText =
    'margin-top:12px;width:100%;padding:10px;border-radius:8px;border:none;' +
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
    restartButton: restartBtn,
    setWandoHp(hp, maxHp) {
      const frac = Math.max(0, Math.min(1, hp / maxHp))
      hpFill.setAttribute('stroke-dashoffset', String(100 - frac * 100))
      hpNumber.textContent = String(Math.max(0, Math.round(hp)))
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
    setRocketLocked(locked, unlockLevel) {
      rocket.setLocked(locked, unlockLevel)
    },
    setTurboLocked(locked, unlockLevel) {
      turbo.setLocked(locked, unlockLevel)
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
    // Called every frame; cheap (a dozen small DOM writes) and the panel is
    // hidden most of the time anyway.
    updateShop(gold, equippedModules) {
      shopGoldText.textContent = `\u{1F4B0} ${gold}`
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
    setTowerStates(allyFracs, enemyFracsMidFirst) {
      setTowerIcon(allyTowerNearBase, allyFracs[0])
      setTowerIcon(allyTowerNearMid, allyFracs[1])
      setTowerIcon(enemyTowerNearMid, enemyFracsMidFirst[0])
      setTowerIcon(enemyTowerNearBase, enemyFracsMidFirst[1])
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
