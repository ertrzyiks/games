// Bottom action buttons: role ability, fire (auto-fire toggle) and the 3
// special slots (the hero's kit) with cooldown wipes, locks, tier pips and
// a small per-slot readout.

export function createActionBar(root) {
  const abilityBtn = document.createElement('button')
  abilityBtn.textContent = ''
  abilityBtn.style.cssText =
    'position:absolute;right:20px;bottom:20px;width:70px;height:70px;border-radius:50%;' +
    'background:#1a2230;border:3px solid #5ad1ff;pointer-events:auto;cursor:pointer'
  root.appendChild(abilityBtn)

  // Fire button — an auto-shoot toggle (game/playerControls.js): tap to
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

  // Special-action buttons: icon + a dedicated cooldown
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

    // A small readout under the icon (Bastion's charge, Missile Boat's
    // lock count...) — see setBadge.
    const badge = document.createElement('span')
    badge.style.cssText =
      'position:absolute;top:-6px;left:-8px;min-width:18px;padding:0 5px;border-radius:9px;' +
      'background:#0b1018;border:1px solid currentColor;font-size:11px;font-weight:bold;line-height:16px;' +
      'text-align:center;display:none;box-shadow:0 0 2px #000'
    btn.appendChild(badge)

    specialActionsRow.appendChild(btn)

    return {
      button: btn,
      setInfo({ icon: newIcon, color, name }) {
        iconEl.textContent = newIcon
        btn.style.borderColor = color
        label.style.background = color
        tierPips.style.color = color
        badge.style.color = color
        btn.title = name
      },
      setBadge(text) {
        badge.style.display = text ? 'block' : 'none'
        if (text) badge.textContent = text
      },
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

  // One button per special slot (keys 1/2/3). What each does depends on
  // the hero's kit (src/specials/) — setKit restyles them when it changes.
  const slots = ['1', '2', '3'].map((keyLabel) => makeActionButton({ icon: '', borderColor: '#5ad1ff', keyLabel }))

  return {
    abilityButton: abilityBtn,
    fireButton: fireBtn,
    specialButtons: slots.map((slot) => slot.button),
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
    // kit = the view model's kit: { id, abilities: [{ icon, color, name }] }.
    setKit(kit) {
      kit.abilities.forEach((a, i) => slots[i].setInfo(a))
    },
    // Per slot: frac 1 = just used (fully masked/dimmed), 0 = ready.
    setSpecialCooldowns(fracs) {
      fracs.forEach((frac, i) => slots[i].setCooldown(frac))
    },
    setSpecialLocked(locked) {
      locked.forEach((l, i) => slots[i].setLocked(l))
    },
    setSpecialBadges(badges) {
      badges.forEach((text, i) => slots[i].setBadge(text))
    },
    // tiers = loadout.abilityTiers ({ slot1, slot2, slot3 }, each 0-
    // ABILITY_MAX_TIER) — updates every action button's pip row at once.
    setAbilityTiers(tiers, maxTier) {
      slots.forEach((slot, i) => slot.setTier(tiers[`slot${i + 1}`], maxTier))
    },
  }
}
