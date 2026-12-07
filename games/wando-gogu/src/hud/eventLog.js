// Kill feed under the gyro, fed by World.js's eventLog.
import { TEAM } from '../config.js'
import { GYRO_SIZE } from './gyro.js'

export function createEventLog(root) {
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

  return {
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
  }
}
