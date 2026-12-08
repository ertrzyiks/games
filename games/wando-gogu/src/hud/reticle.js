// Aim feedback around the screen center: crosshair, threat-scanner
// brackets, lead indicator, "under fire" edge glow, hit marker and the
// damage-direction chevron.

export function createReticle(root) {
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

  // Lead indicator (game/targeting.js's computeLeadIndicator): a small ring where to
  // aim so a bolt meets the nearest moving enemy, tethered to that enemy by
  // a faint line. Hollow while the crosshair is off the lead, filled once a
  // shot fired now would connect. Small and dim as a plain hint; red, bigger
  // and with a solid tether while game/lockOn.js holds a lock on that hero.
  const LEAD_COLOR = '#7dffb0'
  const LOCK_COLOR = '#ff3b3b'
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

  return {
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
    // lead: { tx, ty, lx, ly, onTarget, locked } in CSS px (target center, lead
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
      const color = lead.locked ? LOCK_COLOR : LEAD_COLOR
      leadPip.setAttribute('stroke', color)
      leadPip.setAttribute('r', lead.locked ? 9 : 6)
      leadTether.setAttribute('stroke', color)
      leadTether.setAttribute('stroke-dasharray', lead.locked ? 'none' : '3 3')
      leadPip.setAttribute('fill', lead.onTarget ? color : 'none')
      leadPip.setAttribute('fill-opacity', lead.onTarget ? '0.55' : '0')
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
  }
}
