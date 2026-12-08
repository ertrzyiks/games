// Special Attacks design review page (special-attacks.html) — dev-only.
// Shows each design round's proposed sets of 3 special attacks (from
// design/special-attacks/sets.json via the dev-server API in
// vite.config.js), and lets the reviewer mark each set like / maybe / pass
// with notes (saved to design/special-attacks/reviews.json). "Copy picks"
// puts the liked/maybe sets and notes on the clipboard as plain text, to
// hand back for the next refinement round.

// Ship family ids match visuals.js's SHIP_CHOICES / config.js's
// SHIP_ARCHETYPES.
const SHIPS = {
  armor: { label: 'Gunship', model: 'Hover Armor', icon: '🛡' },
  sleek: { label: 'Interceptor', model: 'Aero Sleek', icon: '🛩' },
  drone: { label: 'Striker', model: 'Swarm Drone', icon: '🎯' },
  any: { label: 'All ships', model: '', icon: '✳' },
  // A new hero not yet paired with a ship model — the card shows its archetype.
  new: { label: 'New hero', model: '', icon: '✨' },
}
const VERDICTS = [
  { id: 'like', label: '👍 Like' },
  { id: 'maybe', label: '🤔 Maybe' },
  { id: 'pass', label: '👎 Pass' },
]

const setsEl = document.getElementById('sets')
const countsEl = document.getElementById('counts')
const roundIntro = document.getElementById('round-intro')
const toast = document.getElementById('toast')

let data = { sets: [], rounds: [], reviews: {} }
const filters = { round: null, ship: 'all', verdict: 'all' }

const esc = (s) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c])

function showToast(text) {
  toast.textContent = text
  toast.style.display = 'block'
  clearTimeout(showToast.timer)
  showToast.timer = setTimeout(() => (toast.style.display = 'none'), 1800)
}

function reviewOf(id) {
  return data.reviews[id] ?? { verdict: null, notes: '' }
}

async function saveReview(id, review) {
  data.reviews[id] = review
  const res = await fetch(`/api/special-attacks/reviews/${encodeURIComponent(id)}`, {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ verdict: review.verdict, notes: review.notes }),
  })
  if (!res.ok) throw new Error(`Save failed (${res.status})`)
}

// --- Toolbar -----------------------------------------------------------

function buildChips(container, options, key) {
  container.querySelectorAll('.chip').forEach((c) => c.remove())
  for (const { value, label } of options) {
    const chip = document.createElement('button')
    chip.className = 'chip' + (filters[key] === value ? ' active' : '')
    chip.textContent = label
    chip.addEventListener('click', () => {
      filters[key] = value
      renderToolbar()
      renderSets()
    })
    container.appendChild(chip)
  }
}

function roundSets() {
  return data.sets.filter((s) => s.round === filters.round)
}

function renderToolbar() {
  buildChips(
    document.getElementById('round-chips'),
    data.rounds.map((r) => ({ value: r.round, label: `${r.round} (${data.sets.filter((s) => s.round === r.round).length})` })),
    'round'
  )
  // The ship filter only matters when sets are tied to existing ships.
  const shipGroup = document.getElementById('ship-chips')
  const ships = ['armor', 'sleek', 'drone'].filter((id) => data.sets.some((s) => s.ship === id))
  shipGroup.style.display = ships.length ? '' : 'none'
  buildChips(
    shipGroup,
    [{ value: 'all', label: 'All' }, ...ships.map((id) => ({ value: id, label: `${SHIPS[id].icon} ${SHIPS[id].label}` }))],
    'ship'
  )
  buildChips(
    document.getElementById('verdict-chips'),
    [{ value: 'all', label: 'All' }, { value: 'none', label: 'Unreviewed' }, ...VERDICTS.map((v) => ({ value: v.id, label: v.label }))],
    'verdict'
  )
  const sets = roundSets()
  const count = (v) => sets.filter((s) => (reviewOf(s.id).verdict ?? null) === v).length
  countsEl.innerHTML = `<b>${count('like')}</b> liked · <b>${count('maybe')}</b> maybe · <b>${count('pass')}</b> passed · <b>${count(null)}</b> to review`
  const round = data.rounds.find((r) => r.round === filters.round)
  roundIntro.textContent = round ? `${round.title}. ${round.goal}` : ''
}

// --- Cards -------------------------------------------------------------

function abilityHtml(a, i) {
  return `<div class="ability">
    <div class="ability-top">
      <span class="key">${i + 1}</span>
      <span class="ability-icon">${esc(a.icon)}</span>
      <div><div class="ability-name">${esc(a.name)}</div><div class="ability-meta">${esc(a.role)} · ${a.cooldownS ? `${esc(a.cooldownS)} s cooldown` : 'no cooldown'}</div></div>
    </div>
    <div class="ability-summary">${esc(a.summary)}</div>
    <div class="numbers">${esc(a.numbers)}</div>
    <details>
      <summary>Details, upgrades, bot use</summary>
      <p>${esc(a.details)}</p>
      <p><b>Tier 2:</b> ${esc(a.tiers?.[0])}<br><b>Tier 3:</b> ${esc(a.tiers?.[1])}</p>
      <p><b>Bots:</b> ${esc(a.botUse)}</p>
    </details>
  </div>`
}

function comboHtml(set, combo, signature = false) {
  const icons = combo.abilities.map((n) => set.abilities[n - 1]?.icon ?? '?').join(signature ? ' ' : ' + ')
  if (signature) {
    return `<div class="signature"><span class="combo-icons">${esc(icons)}</span> &nbsp;<span class="combo-name">${esc(combo.name)}</span><div>${esc(combo.effect)}</div></div>`
  }
  return `<div class="combo"><span class="combo-icons">${esc(icons)}</span><div><span class="combo-name">${esc(combo.name)}.</span> ${esc(combo.effect)}</div></div>`
}

// Later rounds refine earlier sets: show which ones and what changed.
function lineageHtml(set) {
  if (!set.parents?.length) return ''
  const parents = set.parents
    .map((id) => data.sets.find((s) => s.id === id))
    .filter(Boolean)
    .map((p) => `<span class="parent">#${String(p.number).padStart(2, '0')} ${esc(p.name)}</span>`)
    .join(' + ')
  const changes = set.changes?.length ? `<ul>${set.changes.map((c) => `<li>${esc(c)}</li>`).join('')}</ul>` : ''
  return `<div class="lineage"><b>Builds on</b> ${parents}${changes}</div>`
}

function setCard(set) {
  const review = reviewOf(set.id)
  const ship = SHIPS[set.ship] ?? SHIPS.any
  const card = document.createElement('article')
  card.className = `set${set.baseline ? ' baseline' : ''}${review.verdict ? ` verdict-${review.verdict}` : ''}`
  card.innerHTML = `
    <div class="set-head">
      <span class="set-num">${set.baseline ? 'BASELINE' : `#${String(set.number).padStart(2, '0')}`}</span>
      <h2>${esc(set.name)}</h2>
      <div class="pills">
        ${
          set.archetype
            ? `<span class="pill" title="Archetype">${ship.icon} ${esc(set.archetype)}</span>`
            : `<span class="pill" title="Best-fit ship">${ship.icon} ${ship.label}${ship.model ? ` · ${ship.model}` : ''}</span>`
        }
        <span class="pill" title="Implementation complexity">⚙ ${esc(set.complexity)}</span>
      </div>
    </div>
    <p class="tagline">${esc(set.tagline)}</p>
    ${lineageHtml(set)}
    <p class="playstyle">${esc(set.playstyle)}</p>
    <div class="loop"><b>Loop:</b> ${esc(set.loop)}</div>
    <div class="abilities">${set.abilities.map(abilityHtml).join('')}</div>
    ${
      set.combos?.length
        ? `<div><h3>Combos</h3><div class="combos">${set.combos.map((c) => comboHtml(set, c)).join('')}</div></div>`
        : ''
    }
    ${set.signature ? `<div><h3>Signature play</h3>${comboHtml(set, set.signature, true)}</div>` : ''}
    <div class="proscons">
      <div><h3>Strengths</h3><ul>${set.strengths.map((s) => `<li>${esc(s)}</li>`).join('')}</ul></div>
      <div><h3>Weaknesses</h3><ul>${set.weaknesses.map((s) => `<li>${esc(s)}</li>`).join('')}</ul></div>
    </div>
    <div class="counter"><b>How to beat it:</b> ${esc(set.counterplay)}</div>
    ${
      set.newSystems?.length
        ? `<details><summary>What it takes to build</summary><p>${set.newSystems.map(esc).join(' · ')}</p></details>`
        : ''
    }`

  if (!set.baseline) card.appendChild(reviewBar(set, card))
  return card
}

function reviewBar(set, card) {
  const review = { ...reviewOf(set.id) }
  const bar = document.createElement('div')
  bar.className = 'review'
  const row = document.createElement('div')
  row.className = 'verdicts'
  const saved = document.createElement('span')
  saved.className = 'saved'

  const save = async () => {
    saved.textContent = 'Saving…'
    try {
      await saveReview(set.id, { ...review })
      saved.textContent = 'Saved'
      renderToolbar()
    } catch (err) {
      saved.textContent = err.message
    }
  }

  for (const v of VERDICTS) {
    const btn = document.createElement('button')
    btn.className = `verdict-btn ${v.id}${review.verdict === v.id ? ' on' : ''}`
    btn.textContent = v.label
    btn.addEventListener('click', () => {
      review.verdict = review.verdict === v.id ? null : v.id
      row.querySelectorAll('.verdict-btn').forEach((b) => b.classList.remove('on'))
      if (review.verdict) btn.classList.add('on')
      card.classList.remove('verdict-like', 'verdict-maybe', 'verdict-pass')
      if (review.verdict) card.classList.add(`verdict-${review.verdict}`)
      save()
    })
    row.appendChild(btn)
  }
  row.appendChild(saved)

  const notes = document.createElement('textarea')
  notes.placeholder = 'Notes: what to keep, change, or combine with another set…'
  notes.value = review.notes ?? ''
  let timer = null
  notes.addEventListener('input', () => {
    review.notes = notes.value
    saved.textContent = '…'
    clearTimeout(timer)
    timer = setTimeout(save, 600)
  })

  bar.append(row, notes)
  return bar
}

function renderSets() {
  setsEl.innerHTML = ''
  const visible = data.sets.filter((s) => {
    if (s.baseline) return filters.verdict === 'all' && filters.ship === 'all'
    if (s.round !== filters.round) return false
    if (filters.ship !== 'all' && s.ship !== filters.ship) return false
    const verdict = reviewOf(s.id).verdict ?? null
    if (filters.verdict === 'none') return verdict === null
    if (filters.verdict !== 'all' && verdict !== filters.verdict) return false
    return true
  })
  if (!visible.some((s) => !s.baseline)) {
    setsEl.innerHTML = '<div id="empty">No sets match these filters.</div>'
    return
  }
  for (const set of visible) setsEl.appendChild(setCard(set))
}

// --- Copy picks --------------------------------------------------------

function picksText() {
  const lines = [`Special attacks, round ${filters.round} review`]
  for (const verdict of ['like', 'maybe', 'pass']) {
    const sets = roundSets().filter((s) => reviewOf(s.id).verdict === verdict)
    if (!sets.length) continue
    lines.push('', `${VERDICTS.find((v) => v.id === verdict).label}:`)
    for (const s of sets) {
      const notes = reviewOf(s.id).notes?.trim()
      const kind = s.archetype ?? SHIPS[s.ship]?.label
      lines.push(`- #${String(s.number).padStart(2, '0')} ${s.name} (${s.id}, ${kind})${notes ? `: ${notes}` : ''}`)
    }
  }
  const unreviewedWithNotes = roundSets().filter((s) => !reviewOf(s.id).verdict && reviewOf(s.id).notes?.trim())
  if (unreviewedWithNotes.length) {
    lines.push('', 'Notes on unmarked sets:')
    for (const s of unreviewedWithNotes) lines.push(`- #${String(s.number).padStart(2, '0')} ${s.name}: ${reviewOf(s.id).notes.trim()}`)
  }
  return lines.join('\n')
}

document.getElementById('copy-btn').addEventListener('click', async () => {
  const text = picksText()
  try {
    await navigator.clipboard.writeText(text)
    showToast('Picks copied — paste them into the chat')
  } catch {
    window.prompt('Copy your picks:', text)
  }
})

// --- Load --------------------------------------------------------------

async function load() {
  data = await fetch('/api/special-attacks').then((r) => {
    if (!r.ok) throw new Error(`HTTP ${r.status}`)
    return r.json()
  })
  data.reviews ??= {}
  filters.round = data.rounds.at(-1)?.round ?? 1
  renderToolbar()
  renderSets()
}

load().catch((err) => {
  setsEl.innerHTML = `<div id="empty">Couldn't load special attacks (${esc(err.message)}). This page needs the dev server: <code>npm run dev</code>.</div>`
})
