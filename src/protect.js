// 壊さないもの
// ・守る範囲: !protect で名前を付けて登録した範囲は、どの仕事でも壊さない (いつも有効)
// ・人が置いたブロック: ボットが見ている間に、人 (ボット以外のプレイヤー) が置いたブロックを覚えておく。
//   コマンドの後ろに「人のブロックを残す」(keep) と付けたときだけ、それを壊さない (初めはオフ)
// どちらもサーバーごとに分けて protect.json に保存する
const fs = require('fs')
const { Movements } = require('mineflayer-pathfinder')
const { data } = require('./paths')

const FILE = data('protect.json')
const MAX_PLACED = 200000
const MAX_ZONES = 100

let db = null
function load() {
  if (db) return db
  try { db = JSON.parse(fs.readFileSync(FILE, 'utf8')) } catch (_) { db = {} }
  if (!db || typeof db !== 'object') db = {}
  db.servers = db.servers && typeof db.servers === 'object' ? db.servers : {}
  return db
}
let timer = null
function save() {
  clearTimeout(timer)
  timer = setTimeout(() => {
    try { fs.writeFileSync(FILE + '.tmp', JSON.stringify(serialize()), 'utf8'); fs.renameSync(FILE + '.tmp', FILE) } catch (_) {}
  }, 2000)
}
function serialize() {
  const out = { servers: {} }
  for (const [k, v] of Object.entries(load().servers)) out.servers[k] = { zones: v.zones || [], placed: [...(v._placed || new Set(v.placed || []))] }
  return out
}
function server(key) {
  const s = load().servers
  if (!s[key]) s[key] = { zones: [], placed: [] }
  if (!s[key]._placed) s[key]._placed = new Set(s[key].placed || [])
  return s[key]
}

const k = p => `${p.x},${p.y},${p.z}`
const dimOf = bot => String((bot.game && bot.game.dimension) || 'overworld').replace(/^minecraft:/, '')
const inZone = (z, p, dim) => (!z.dim || z.dim === dim) && p.x >= z.min[0] && p.x <= z.max[0] && p.y >= z.min[1] && p.y <= z.max[1] && p.z >= z.min[2] && p.z <= z.max[2]

// ---------- 守る範囲 ----------
function zones(key) { return server(key).zones }
function addZone(key, name, a, b, dim) {
  const s = server(key)
  name = String(name || '').normalize('NFKC').replace(/[\s,、]+/g, '_').slice(0, 24)
  if (!name) throw new Error('範囲の名前を付けてね')
  const min = [0, 1, 2].map(i => Math.min(a[i], b[i])), max = [0, 1, 2].map(i => Math.max(a[i], b[i]))
  const old = s.zones.findIndex(z => z.name.toLowerCase() === name.toLowerCase())
  const zone = { name, min, max, dim }
  if (old >= 0) s.zones[old] = zone
  else { if (s.zones.length >= MAX_ZONES) throw new Error(`守る範囲は${MAX_ZONES}個までだよ`); s.zones.push(zone) }
  save()
  return { zone, replaced: old >= 0 }
}
function removeZone(key, name) {
  const s = server(key)
  const n = String(name || '').normalize('NFKC').toLowerCase()
  const i = s.zones.findIndex(z => z.name.toLowerCase() === n)
  if (i < 0) return false
  s.zones.splice(i, 1)
  save()
  return true
}
// 箱 (min/max) が守る範囲と重なるか
function overlaps(key, min, max, dim) {
  return zones(key).filter(z => (!z.dim || z.dim === dim) && [0, 1, 2].every(i => z.min[i] <= max[i] && z.max[i] >= min[i]))
}

// ---------- 判定 ----------
// 壊してはいけない理由 (なければ null)
function why(bot, p) {
  if (!bot || !p || !bot._protectKey) return null
  const pos = { x: Math.floor(p.x), y: Math.floor(p.y), z: Math.floor(p.z) }
  const s = server(bot._protectKey), dim = dimOf(bot)
  const z = s.zones.find(z => inZone(z, pos, dim))
  if (z) return `守る範囲「${z.name}」`
  if (bot._keepPlaced && s._placed.has(dim + ':' + k(pos))) return '人が置いたブロック'
  return null
}

// pathfinder が道を作るときにも、守るブロックは壊さない (全部の Movements に効く)
if (!Movements.prototype._protectPatched) {
  const orig = Movements.prototype.safeToBreak
  Movements.prototype.safeToBreak = function (block) {
    if (block && block.position && why(this.bot, block.position)) return false
    return orig.call(this, block)
  }
  Movements.prototype._protectPatched = true
}

// ---------- ボットにつなぐ ----------
// key: サーバーごとの名前 (host:port)。isOurs(name): 自分たちのボットか
const SOFT = /^(air|cave_air|void_air|water|lava|bubble_column|short_grass|tall_grass|grass|fern|large_fern|snow|fire|soul_fire|dead_bush|seagrass|tall_seagrass|vine)$/
const NATURAL = /leaves$|^(snow|fire|soul_fire|water|lava|moving_piston|piston_head|bubble_column|sand|red_sand|gravel|scaffolding|frosted_ice|ice|cobweb|.*_mushroom|kelp.*|bamboo|sugar_cane|cactus|vine|cave_vines.*|.*_vines.*|pointed_dripstone|sculk.*|farmland|dirt_path|wheat|carrots|potatoes|beetroots|.*_stem|melon|pumpkin|cocoa|sweet_berry_bush|nether_wart)$/
function attach(bot, key, isOurs = () => false) {
  bot._protectKey = key
  bot._keepPlaced = false
  const s = server(key)
  bot._lastOwnPlace = 0
  // 自分で置いたときは覚えない
  const origPlace = bot.placeBlock && bot.placeBlock.bind(bot)
  if (origPlace) bot.placeBlock = async (...a) => { bot._lastOwnPlace = Date.now(); try { return await origPlace(...a) } finally { bot._lastOwnPlace = Date.now() } }
  const origAct = bot.activateBlock && bot.activateBlock.bind(bot)
  if (origAct) bot.activateBlock = async (...a) => { bot._lastOwnPlace = Date.now(); return origAct(...a) }
  // 掘る前にも確かめる (直接 bot.dig を呼ぶ所も含めて)
  const origDig = bot.dig.bind(bot)
  bot.dig = async (block, ...a) => {
    const w = block && block.position && why(bot, block.position)
    if (w) throw new Error(`${w}なので壊さないよ`)
    return origDig(block, ...a)
  }
  bot.on('blockUpdate', (oldB, newB) => {
    if (!newB || !newB.position) return
    const dim = dimOf(bot), id = dim + ':' + k(newB.position)
    if (SOFT.test(newB.name)) { if (s._placed.delete(id)) save(); return }
    if (oldB && !SOFT.test(oldB.name)) return // 置かれたのではなく、形が変わっただけ
    if (NATURAL.test(newB.name)) return
    // 近くの人 (ボット以外) が置いたとみなす。自分がちょうど置いたときは除く
    const c = newB.position.offset(0.5, 0.5, 0.5)
    const near = Object.values(bot.players).some(pl => pl.entity && pl.username !== bot.username && !isOurs(pl.username) && pl.entity.position.offset(0, 1.62, 0).distanceTo(c) <= 6)
    if (!near) return
    if (Date.now() - bot._lastOwnPlace < 600 && bot.entity && bot.entity.position.offset(0, 1.62, 0).distanceTo(c) <= 6) return
    if (s._placed.size >= MAX_PLACED) s._placed.delete(s._placed.values().next().value)
    s._placed.add(id)
    save()
  })
}
function renameZone(key, from, to) {
  const s = server(key)
  to = String(to || '').normalize('NFKC').replace(/[\s,、]+/g, '_').slice(0, 24)
  if (!to) throw new Error('新しい名前を入れてね')
  const z = s.zones.find(z => z.name.toLowerCase() === String(from || '').normalize('NFKC').toLowerCase())
  if (!z) throw new Error(`「${from}」という範囲はないよ`)
  if (s.zones.some(o => o !== z && o.name.toLowerCase() === to.toLowerCase())) throw new Error(`「${to}」という範囲はもうあるよ`)
  z.name = to
  save()
  return z
}

// ---------- !pos1 / !pos2 で覚えた角 (人ごと。保存はしない) ----------
const corners = new Map()
function setCorner(key, user, n, pos) {
  const id = key + '|' + String(user || '').toLowerCase()
  const c = corners.get(id) || {}
  c[n] = [Math.floor(pos.x), Math.floor(pos.y), Math.floor(pos.z)]
  corners.set(id, c)
  return c
}
const getCorners = (key, user) => corners.get(key + '|' + String(user || '').toLowerCase()) || {}

const placedCount = key => server(key)._placed.size
function forgetPlaced(key) { server(key)._placed.clear(); save() }

module.exports = { attach, why, zones, addZone, removeZone, renameZone, overlaps, placedCount, forgetPlaced, dimOf, setCorner, getCorners }
