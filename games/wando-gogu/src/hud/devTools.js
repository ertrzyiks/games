// Dev-only "⚙" menu (editor link, AI debug mode, data refresh) and the
// AI debug panel. Everything is behind import.meta.env.DEV, so none of it
// ships in the production build.
import { BLOCK_CATALOG } from '../aiTrees/blockLibrary.js'

// For the dev-only AI debug panel below — maps a tree node's type/block id
// to its editor-facing label, and this tick's per-node status to a color.
const DEBUG_BLOCKS_BY_ID = Object.fromEntries(BLOCK_CATALOG.map((b) => [b.id, b]))
const DEBUG_STATUS_COLOR = { success: '#3ddc73', failure: '#ff5a5a' }
const DEBUG_NOT_RUN_COLOR = '#4a5468'

export function createDevTools(root) {
  // Dev-only controls (AI editor link, in-game AI debug mode, "reload AI"
  // live-refetch) all live behind one "⚙ Dev" button instead of each
  // getting its own always-visible spot in the corner — see
  // .scratch/wando-gogu-arts/issues/09-ai-decision-trees.md. Vite replaces
  // import.meta.env.DEV with a literal `false` in the production build, so
  // this whole branch is dead code there and nothing here ships to players.
  let debugButton = null
  let debugPanel = null
  let refreshDataButton = null
  let newMatchButton = null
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

    // The match is saved across page reloads (game/matchStore.js), so a
    // plain reload no longer starts over — this does.
    newMatchButton = makeDevItem('🆕  New Match')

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

  return {
    debugButton,
    setDevItemActive,
    refreshDataButton,
    newMatchButton,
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
  }
}
