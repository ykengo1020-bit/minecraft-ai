// コマンドの読み取り。座標・ブロック・数・loop・苗木などは、どの順番で書いてもよい
// 例: !mine loop stone,cobblestone 10 64 20   /   !chop 苗木なし oak,birch loop
const JA = {
  石: 'stone', 丸石: 'cobblestone', 土: 'dirt', 草ブロック: 'grass_block', 砂: 'sand', 砂利: 'gravel', ガラス: 'glass', 黒曜石: 'obsidian',
  深層岩: 'deepslate', 花崗岩: 'granite', 閃緑岩: 'diorite', 安山岩: 'andesite', 凝灰岩: 'tuff', 粘土: 'clay', ネザーラック: 'netherrack',
  石炭: 'coal_ore', 石炭鉱石: 'coal_ore', 鉄鉱石: 'iron_ore', 銅鉱石: 'copper_ore', 金鉱石: 'gold_ore', ダイヤ鉱石: 'diamond_ore', ダイヤモンド鉱石: 'diamond_ore',
  レッドストーン鉱石: 'redstone_ore', ラピス鉱石: 'lapis_ore', エメラルド鉱石: 'emerald_ore', 鉱石: 'ore',
  木: 'log', 原木: 'log', 葉: 'leaves', 葉っぱ: 'leaves', 板材: 'planks', 羊毛: 'wool',
  松明: 'torch', たいまつ: 'torch', ランタン: 'lantern',
  オーク: 'oak', 樫: 'oak', シラカバ: 'birch', 白樺: 'birch', トウヒ: 'spruce', 松: 'spruce', マツ: 'spruce', ジャングル: 'jungle', アカシア: 'acacia',
  ダークオーク: 'dark_oak', サクラ: 'cherry', 桜: 'cherry', マングローブ: 'mangrove', ペールオーク: 'pale_oak'
}
const LOOP = /^(loop|ループ|ずっと|繰り返し|くりかえし|無限)$/i
// ハーフブロックを上半分 (上付き) / 下半分に置く
const TOP = /^(top|upper|上付き|上づき|上半分|上側|上置き|上向き)$/i
// 人が置いたブロックを壊さない (コマンドの後ろに付け足す)
const KEEP = /^(keep|keepplaced|protect|人のブロックを残す|人の置いたブロックを残す|人が置いたブロックを残す|人のブロックは残す|人のを残す|人のブロックを壊さない|人が置いたのは壊さない)$/i
// 「いつも壊さない」設定のときに、今回だけ壊してよいことにする
const KEEP_OFF = /^(nokeep|人のブロックも壊す|人のも壊す|人が置いたのも壊す|全部壊す)$/i
const BOTTOM = /^(bottom|lower|下付き|下づき|下半分|下側|下置き)$/i
const COMMAND = /^(command|cmd|コマンド)$/i
const PLANT_WORD = '(?:苗木|苗|植林|sapling|saplings|plant|replant)'
const OFF = '(?:なし|無し|植えない|いらない|off|オフ|no|false)'
const ON = '(?:あり|有り|植える|on|オン|yes|true)'
const PLANT_OFF = new RegExp(`^(?:${PLANT_WORD}(?:を|は)?[=:]?${OFF}|植えない|(?:no|not)[-_]?(?:plant|replant|saplings?))$`, 'i')
const PLANT_ON = new RegExp(`^(?:${PLANT_WORD}(?:(?:を|は)?[=:]?${ON})?|植える)$`, 'i')

// need: 座標の数字がいくつ必要か (0 = 使わない)。戻り値の coords は x,y,z,x,y,z の順
function parseArgs(text, need = 0) {
  const s = String(Array.isArray(text) ? text.join(' ') : text || '').normalize('NFKC')
    .replace(/[、，]/g, ',').replace(/\s*,\s*/g, ',')
    // 「苗木 なし」のように離れていても、くっつけて読む
    .replace(new RegExp(`(^|\\s)(${PLANT_WORD})\\s+(${ON}|${OFF})(?=\\s|$)`, 'gi'), '$1$2$3')
  const out = { coords: [], nums: [], names: [], raw: [], loop: false, command: false, plant: undefined, keepPlaced: undefined }
  const axis = { x: [], y: [], z: [] }
  const groups = [[]] // つながって書かれた数字のまとまり
  const cut = () => { if (groups[groups.length - 1].length) groups.push([]) }
  let count
  const atom = t => {
    if (!t) return
    let m
    if (/^-?\d+(\.\d+)?$/.test(t)) return void groups[groups.length - 1].push(Math.floor(Number(t)))
    if (need && (m = t.match(/^([xyz])(?:[12]?[:=])?(-?\d+(?:\.\d+)?)$/i))) return void axis[m[1].toLowerCase()].push(Math.floor(Number(m[2])))
    cut()
    if ((m = t.match(/^(?:count|数|個数|間隔|interval)[:=]?(\d+)$/i) || t.match(/^(\d+)(?:個|こ|回|本|ブロック|マス)?(?:おき|ごと|間隔)?$/))) return void (count = Number(m[1]))
    if (KEEP.test(t)) out.keepPlaced = true
    else if (KEEP_OFF.test(t)) out.keepPlaced = false
    else if (TOP.test(t)) out.half = 'top'
    else if (BOTTOM.test(t)) out.half = 'bottom'
    else if (LOOP.test(t)) out.loop = true
    else if (COMMAND.test(t)) out.command = true
    else if (PLANT_OFF.test(t)) out.plant = false
    else if (PLANT_ON.test(t)) { if (out.plant !== false) out.plant = true }
    else {
      let n = t.toLowerCase().replace(/^minecraft:/, '')
      const st = n.match(/^([^\[]+)\[(?:type|half)=(top|bottom)\]$/)
      if (st) { n = st[1]; out.half = st[2] }
      out.raw.push(n)
      out.names.push(JA[n] || require('./blocknames').resolve(n))
    }
  }
  for (const w of s.split(/\s+/)) {
    const parts = w.split(',').filter(Boolean)
    // 「10,64,20」のようにカンマでつないだ3つ (6つ) の数字は、ひとまとまりの座標
    const triple = need && parts.length % 3 === 0 && parts.length > 0 && parts.every(p => /^-?\d+(\.\d+)?$/.test(p))
    if (triple) cut()
    parts.forEach(atom)
    if (triple) cut()
  }

  const used = Math.max(axis.x.length, axis.y.length, axis.z.length)
  if (used) {
    // x5 y63 z111 の形。どの順番でもよい
    for (let i = 0; i < need / 3; i++) out.coords.push(axis.x[i], axis.y[i], axis.z[i])
    if (out.coords.some(v => v === undefined)) out.coords = []
    out.nums = groups.flat()
  } else if (need) {
    const all = groups.flat()
    const rest = []
    for (const g of groups) {
      // 3つ以上つながった数字を座標とみなす。1〜2個だけのものは、数や間隔
      const n = Math.min(Math.floor(g.length / 3) * 3, need - out.coords.length)
      out.coords.push(...g.slice(0, n))
      rest.push(...g.slice(n))
    }
    out.nums = rest
    if (out.coords.length < need) {
      if (all.length >= need) { out.coords = all.slice(0, need); out.nums = all.slice(need) } else { out.nums = out.coords.length ? rest : all; out.coords = [] }
    }
  } else out.nums = groups.flat()
  if (count !== undefined) out.nums.unshift(count)
  return out
}

module.exports = { parseArgs, JA }
