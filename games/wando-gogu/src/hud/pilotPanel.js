// The pilot's own readouts: HP ring (with shield overlay), stat rows,
// gold (with "+N" popups) and level/XP.
import { STAT_FIELD, STAT_ICON, STAT_DISPLAY } from './stats.js'

export function createPilotPanel(root) {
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

  return {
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
    // Toggles the white diagonal-stripe overlay on Wando's HP ring (see
    // hpShieldOverlay above) while her damage-reduction shield is up.
    setShieldActive(active) {
      hpShieldOverlay.style.opacity = active ? '1' : '0'
    },
    // xpFrac: 0..1 progress toward the next level (callers pass 1 at the
    // level cap, where there's no "next" to show progress toward).
    setLevel(level, xpFrac) {
      levelLabel.textContent = `Lv ${level}`
      xpFill.style.width = `${Math.max(0, Math.min(1, xpFrac)) * 100}%`
    },
    setGold(amount) {
      goldText.textContent = `\u{1F4B0} ${amount}`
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
  }
}
