// 柵の扉やドアを、開けて通って、閉める
// (道を探す部品にも扉を開ける処理があるが、途中で落ちることがあるので使わない)
const { Movements } = require('mineflayer-pathfinder')
const { Vec3 } = require('vec3')
const DOOR = /^(?!iron_|copper_|exposed_|weathered_|oxidized_|waxed_).*(_door|_fence_gate)$|^fence_gate$/
const isOpen = b => { let p = {}; try { p = b.getProperties() || {} } catch (_) {} return p.open === undefined ? null : String(p.open) === 'true' }

// 扉のある所も「通れる」とみなす歩き方
class DoorMoves extends Movements {
  getBlock(pos, dx, dy, dz) {
    const b = super.getBlock(pos, dx, dy, dz)
    if (b.name && DOOR.test(b.name) && isOpen(b) !== null) { b.safe = true; b.physical = false; b.replaceable = false }
    return b
  }
}

// 歩いている間の番人: 道の先にある扉を開け、通りすぎたら、自分が開けた扉だけ閉める
function doorKeeper(bot, active) {
  let path = [], busy = false
  const mine = new Map(), tried = new Map() // "x,y,z" -> 場所 / 最後に押した時刻
  const key = p => `${p.x},${p.y},${p.z}`
  const at = p => bot.blockAt(p)
  // 道の部品は、閉じた扉を「高い台」とみなして上に立とうとするので、扉の足元の高さに直す
  const onPath = r => {
    path = r.path || []
    for (const n of path) {
      if (n.toBreak && n.toBreak.length || n.toPlace && n.toPlace.length) continue
      const f = new Vec3(Math.floor(n.x), Math.floor(n.y + 0.01), Math.floor(n.z))
      let low = null
      for (const dy of [0, -1, -2]) { const b = at(f.offset(0, dy, 0)); if (b && DOOR.test(b.name)) low = f.offset(0, dy, 0) }
      if (low) { n.x = low.x + 0.5; n.y = low.y; n.z = low.z + 0.5 }
    }
  }
  const base = p => { const b = at(p); let h; try { h = b.getProperties().half } catch (_) {} return h === 'upper' ? p.offset(0, -1, 0) : p } // ドアは下半分で数える
  const press = async p => {
    busy = true
    tried.set(key(p), Date.now())
    try { await bot.activateBlock(at(p)) } catch (_) {} finally { busy = false }
  }
  const step = () => {
    if (busy || !active() || !bot.entity || bot.currentWindow) return
    const me = bot.entity.position
    const can = p => Date.now() - (tried.get(key(p)) || 0) > 700
    for (const n of path.slice(0, 3)) {
      for (const dy of [0, 1]) {
        let p = new Vec3(n.x, n.y, n.z).floored().offset(0, dy, 0)
        const b = at(p)
        if (!b || !DOOR.test(b.name) || isOpen(b) !== false) continue
        p = base(p)
        if (me.distanceTo(p.offset(0.5, 0, 0.5)) > 3 || !can(p)) continue
        mine.set(key(p), p)
        return void press(p)
      }
    }
    for (const [k, p] of mine) {
      const d = me.distanceTo(p.offset(0.5, 0, 0.5)), b = at(p)
      if (!b || !DOOR.test(b.name) || isOpen(b) === false && can(p)) { mine.delete(k); continue }
      if (d < 1.4 || d > 4.3 || !can(p) || path.slice(0, 3).some(n => Math.floor(n.x) === p.x && Math.floor(n.z) === p.z)) continue
      return void press(p)
    }
  }
  bot.on('path_update', onPath)
  const timer = setInterval(step, 100)
  return { stop() { clearInterval(timer); bot.removeListener('path_update', onPath) } }
}
module.exports = { DoorMoves, doorKeeper, DOOR }
