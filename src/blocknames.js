// ブロックやアイテムの名前を、日本語でも英語でも分かるようにする
// ・ゲームの日本語ファイル (ja_jp) が読めたら、その名前 (例: 苔むした丸石 → mossy_cobblestone) を使う
// ・読めないときも、よく使う物はこのファイルの辞書で分かる
const versions = require('./versions')

const BUILTIN = {
  石: 'stone', 丸石: 'cobblestone', 苔むした丸石: 'mossy_cobblestone', 石レンガ: 'stone_bricks', 滑らかな石: 'smooth_stone', 土: 'dirt', 草ブロック: 'grass_block',
  砂: 'sand', 赤い砂: 'red_sand', 砂利: 'gravel', ガラス: 'glass', 黒曜石: 'obsidian', 深層岩: 'deepslate', 花崗岩: 'granite', 閃緑岩: 'diorite',
  安山岩: 'andesite', 凝灰岩: 'tuff', 粘土: 'clay', ネザーラック: 'netherrack', 砂岩: 'sandstone', レンガ: 'bricks', 石英ブロック: 'quartz_block',
  オークの板材: 'oak_planks', トウヒの板材: 'spruce_planks', シラカバの板材: 'birch_planks', ジャングルの板材: 'jungle_planks', アカシアの板材: 'acacia_planks',
  ダークオークの板材: 'dark_oak_planks', サクラの板材: 'cherry_planks', マングローブの板材: 'mangrove_planks', 竹の板材: 'bamboo_planks',
  オークの原木: 'oak_log', トウヒの原木: 'spruce_log', シラカバの原木: 'birch_log', ジャングルの原木: 'jungle_log', アカシアの原木: 'acacia_log',
  ダークオークの原木: 'dark_oak_log', サクラの原木: 'cherry_log', マングローブの原木: 'mangrove_log',
  オークのハーフブロック: 'oak_slab', 石のハーフブロック: 'stone_slab', 丸石のハーフブロック: 'cobblestone_slab', オークの階段: 'oak_stairs', 丸石の階段: 'cobblestone_stairs',
  白色の羊毛: 'white_wool', 白い羊毛: 'white_wool', 羊毛: 'white_wool', コンクリート: 'white_concrete', 白色のコンクリート: 'white_concrete', テラコッタ: 'terracotta',
  鉄ブロック: 'iron_block', 金ブロック: 'gold_block', ダイヤモンドブロック: 'diamond_block', 雪ブロック: 'snow_block', 氷: 'ice', 氷塊: 'packed_ice',
  グロウストーン: 'glowstone', シーランタン: 'sea_lantern', 本棚: 'bookshelf', 作業台: 'crafting_table', かまど: 'furnace', チェスト: 'chest', 松明: 'torch', たいまつ: 'torch',
  水: 'water', 溶岩: 'lava', 空気: 'air'
}

let reverse = new Map() // 日本語 (整えた形) → id
const norm = s => String(s).normalize('NFKC').toLowerCase().replace(/^minecraft:/, '').replace(/[\s_・]/g, '')

function setLang(lang) {
  reverse = new Map()
  for (const [id, ja] of Object.entries(lang || {})) {
    const k = norm(ja)
    // ブロックを優先 (同じ名前のアイテムがあっても)
    if (!reverse.has(k) || isBlock(id)) reverse.set(k, id)
  }
  for (const [ja, id] of Object.entries(BUILTIN)) if (!reverse.has(norm(ja))) reverse.set(norm(ja), id)
}
setLang({})

function data() { return versions.data() }
function isBlock(id) { const d = data(); return !!(d && d.blocksByName[id]) }
function known(id) { const d = data(); return !!(d && (d.blocksByName[id] || d.itemsByName[id])) }

// 名前を英語の id にする。分からなければ、そのまま返す
function resolve(word) {
  if (!word) return word
  const raw = String(word).normalize('NFKC').trim().toLowerCase().replace(/^minecraft:/, '')
  if (/^[a-z0-9_]+$/.test(raw)) return raw // もともと英語
  const k = norm(raw)
  if (reverse.has(k)) return reverse.get(k)
  // 「の」を抜いた形、色の書き方のちがい (白 / 白色) も試す
  for (const alt of [k.replace(/の/g, ''), k.replace(/^(白|黒|赤|青|緑|黄|橙|紫|灰|茶)(?!色)/, '$1色')]) {
    for (const [ja, id] of reverse) if (ja.replace(/の/g, '') === alt || ja === alt) return id
  }
  // 一部だけ書いたとき: 当てはまるブロックが1つだけなら、それにする
  const hits = [...reverse].filter(([ja, id]) => ja.includes(k) && isBlock(id))
  if (hits.length === 1) return hits[0][1]
  const exact = hits.filter(([ja]) => ja.startsWith(k))
  if (exact.length === 1) return exact[0][1]
  return raw
}

// 英語の id → 日本語 (表示用)
let langRef = {}
function setLangRef(lang) { langRef = lang || {} }
function jaName(id) { return langRef[id] || Object.keys(BUILTIN).find(k => BUILTIN[k] === id) || id }

module.exports = { resolve, setLang: lang => { setLang(lang); setLangRef(lang) }, jaName, known }
