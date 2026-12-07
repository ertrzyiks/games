// Top-center strip: both bases' HP bars and all twelve towers.

export function createBattleStrip(root) {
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

  return {
    setAllyBaseHp(frac) {
      allyBase.fill.style.width = `${Math.max(0, frac) * 100}%`
    },
    setEnemyBaseHp(frac) {
      enemyBase.fill.style.width = `${Math.max(0, frac) * 100}%`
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
  }
}
