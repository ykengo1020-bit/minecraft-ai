// パソコンに入っているMinecraft本体から、アイテムの画像と日本語名を読む
// (画像は配布せず、その場でユーザー自身のゲームファイルから読み込むだけ)
const fs = require('fs')
const os = require('os')
const path = require('path')
const zlib = require('zlib')

// ---------- 最小限のZIP読み取り (追加ライブラリなし) ----------
class Zip {
  constructor(file) {
    this.fd = fs.openSync(file, 'r')
    this.size = fs.fstatSync(this.fd).size
    this.entries = new Map()
    const tailLen = Math.min(this.size, 65557)
    const tail = Buffer.alloc(tailLen)
    fs.readSync(this.fd, tail, 0, tailLen, this.size - tailLen)
    let eocd = -1
    for (let i = tailLen - 22; i >= 0; i--) if (tail.readUInt32LE(i) === 0x06054b50) { eocd = i; break }
    if (eocd < 0) throw new Error('ZIPとして読めません')
    const count = tail.readUInt16LE(eocd + 10)
    const cdSize = tail.readUInt32LE(eocd + 12)
    const cdOff = tail.readUInt32LE(eocd + 16)
    const cd = Buffer.alloc(cdSize)
    fs.readSync(this.fd, cd, 0, cdSize, cdOff)
    let p = 0
    for (let i = 0; i < count; i++) {
      const method = cd.readUInt16LE(p + 10)
      const csize = cd.readUInt32LE(p + 20)
      const nameLen = cd.readUInt16LE(p + 28)
      const extraLen = cd.readUInt16LE(p + 30)
      const commentLen = cd.readUInt16LE(p + 32)
      const local = cd.readUInt32LE(p + 42)
      const name = cd.toString('utf8', p + 46, p + 46 + nameLen)
      this.entries.set(name, { method, csize, local })
      p += 46 + nameLen + extraLen + commentLen
    }
  }
  has(name) { return this.entries.has(name) }
  close() { try { fs.closeSync(this.fd) } catch (_) {} }
  read(name) {
    const e = this.entries.get(name)
    if (!e) return null
    const head = Buffer.alloc(30)
    fs.readSync(this.fd, head, 0, 30, e.local)
    const start = e.local + 30 + head.readUInt16LE(26) + head.readUInt16LE(28)
    const data = Buffer.alloc(e.csize)
    fs.readSync(this.fd, data, 0, e.csize, start)
    return e.method === 0 ? data : zlib.inflateRawSync(data)
  }
}

// ---------- Minecraftの場所を探す ----------
function candidateRoots() {
  const home = os.homedir()
  const appdata = process.env.APPDATA || path.join(home, 'AppData', 'Roaming')
  return [
    path.join(appdata, '.minecraft'),
    path.join(home, '.minecraft'),
    path.join(home, 'Library', 'Application Support', 'minecraft'),
    path.join(home, 'curseforge', 'minecraft', 'Install'),
    path.join(appdata, 'gdlauncher_carbon', 'data'),
    path.join(appdata, 'gdlauncher_next', 'datastore'),
    path.join(home, '.lunarclient', 'offline', 'multiver'),
    path.join(home, '.ftb')
  ]
}

// 指定フォルダの下から 1.20.1 の本体jarを探す (深さ制限つき)
function findJar(root, depth = 0) {
  if (depth > 4 || !fs.existsSync(root)) return null
  let list
  try { list = fs.readdirSync(root, { withFileTypes: true }) } catch (_) { return null }
  for (const d of list) if (d.isFile() && /^1\.20\.1(-client)?\.jar$/i.test(d.name)) return path.join(root, d.name)
  // versions/1.20.1 を優先して見る
  const order = list.filter(d => d.isDirectory()).sort((a, b) => (/versions|1\.20\.1|minecraft|libraries/.test(b.name) ? 1 : 0) - (/versions|1\.20\.1|minecraft|libraries/.test(a.name) ? 1 : 0))
  for (const d of order) {
    if (/^(saves|mods|logs|screenshots|resourcepacks|shaderpacks|crash-reports|node_modules|cache)$/i.test(d.name)) continue
    const f = findJar(path.join(root, d.name), depth + 1)
    if (f) return f
  }
  return null
}

function findLangFile(roots) {
  for (const root of roots) {
    // どのバージョンの目録でもよい (新しい物から)
    let idxs = []
    try { idxs = fs.readdirSync(path.join(root, 'assets', 'indexes')).filter(f => f.endsWith('.json')).map(f => f.slice(0, -5)).sort((a, b) => (parseFloat(b) || 0) - (parseFloat(a) || 0)) } catch (_) {}
    for (const idx of idxs) {
      const indexFile = path.join(root, 'assets', 'indexes', idx + '.json')
      if (!fs.existsSync(indexFile)) continue
      try {
        const obj = JSON.parse(fs.readFileSync(indexFile, 'utf8')).objects['minecraft/lang/ja_jp.json']
        if (!obj) continue
        const f = path.join(root, 'assets', 'objects', obj.hash.slice(0, 2), obj.hash)
        if (fs.existsSync(f)) return f
      } catch (_) {}
    }
  }
  return null
}

class GameAssets {
  constructor(getConfig) {
    this.getConfig = getConfig
    try { this.mcData = require('./versions').data(require('./versions').NATIVE_LATEST) } catch (_) { this.mcData = null } // 新しいバージョンのアイテムも名前が分かるように
    this.zip = null
    this.jarPath = null
    this.lang = {}
    this.cache = new Map()
    this.load()
  }

  load() {
    const custom = (this.getConfig().gui || {}).minecraftJar
    const roots = candidateRoots()
    // アプリのフォルダに置いた textures.zip を最優先で使う
    const local = require('./paths').data('textures.zip')
    try {
      this.jarPath = fs.existsSync(local) ? local : (custom && fs.existsSync(custom) ? custom : null)
      for (const r of roots) { if (this.jarPath) break; this.jarPath = findJar(r) }
      if (this.jarPath) this.zip = new Zip(this.jarPath)
    } catch (e) {
      console.log('[assets] Minecraft本体を読めませんでした:', e.message)
      this.zip = null
    }
    try {
      const f = findLangFile(roots)
      if (f) {
        const all = JSON.parse(fs.readFileSync(f, 'utf8'))
        for (const [k, v] of Object.entries(all)) {
          const m = k.match(/^(?:item|block)\.minecraft\.([a-z0-9_]+)$/)
          if (m && !this.lang[m[1]]) this.lang[m[1]] = v
        }
      }
    } catch (_) {}
    console.log(`[assets] アイテム画像: ${this.zip ? this.jarPath : '見つかりません (色付きの四角で表示します)'} / 日本語名: ${Object.keys(this.lang).length}件`)
  }

  status() {
    return { icons: !!this.zip, jar: this.jarPath, langCount: Object.keys(this.lang).length }
  }

  has(p) { return !!this.zip && this.zip.has('assets/minecraft/textures/' + p + '.png') }

  // テクスチャ1枚 (block/xxx や item/xxx)
  texture(p) {
    if (!this.zip || !/^(block|item)\/[a-z0-9_]+$/.test(p)) return null
    if (this.cache.has(p)) return this.cache.get(p)
    const png = this.zip.read('assets/minecraft/textures/' + p + '.png')
    this.cache.set(p, png)
    return png
  }

  // アイテムをどう描くか: 平らな絵 (flat) か、立体のブロック (cube)
  // cube には形 (shape) を付ける: cube / slab / stairs / fence / gate / wall / carpet / plate / button / trapdoor / thin
  iconInfo(name) {
    if (!this.zip || !/^[a-z0-9_]+$/.test(name)) return null
    const key = 'info:' + name
    if (this.cache.has(key)) return this.cache.get(key)
    const info = this.makeInfo(name)
    this.cache.set(key, info)
    return info
  }

  makeInfo(name) {
    const mc = this.mcData
    const first = (...list) => list.find(t => t && this.has(t))
    // ロウ引き・虫食いなどは、もとのブロックと同じ見た目
    const plain = name.replace(/^waxed_/, '').replace(/^infested_/, '').replace(/^(chipped|damaged)_anvil$/, 'anvil')
    const ITEM_ALIAS = { enchanted_golden_apple: 'golden_apple', debug_stick: 'stick', tipped_arrow: 'tipped_arrow_head', recovery_compass: 'recovery_compass_00', light: 'light_15', chain: 'chain', scute: 'scute' }
    const itemTex = first('item/' + name, ITEM_ALIAS[name] && 'item/' + ITEM_ALIAS[name], name === 'clock' && 'item/clock_00', name === 'compass' && 'item/compass_16', name === 'crossbow' && 'item/crossbow_standby', name === 'bow' && 'item/bow')
    if (itemTex) return { kind: 'flat', src: itemTex }
    // 花や草の背の高いもの・ガラス板などは、ブロックの絵をそのまま
    const flatBlock = first(/_pane$/.test(name) && 'block/' + name.replace(/_pane$/, ''),
      /^(tall_grass|large_fern|lilac|peony|rose_bush|sunflower|tall_seagrass)$/.test(name) && 'block/' + name + (name === 'sunflower' ? '_front' : '_top'),
      name === 'grass' && 'block/grass', name === 'short_grass' && 'block/short_grass', name === 'small_dripleaf' && 'block/small_dripleaf_top')
    if (flatBlock) return { kind: 'flat', src: flatBlock, tint: /grass|fern/.test(name) ? 'grass' : '' }

    // 形を決める
    let shape = 'cube'
    if (/_slab$/.test(plain)) shape = 'slab'
    else if (/_stairs$/.test(plain)) shape = 'stairs'
    else if (/_fence_gate$/.test(plain)) shape = 'gate'
    else if (/_fence$/.test(plain)) shape = 'fence'
    else if (/_wall$/.test(plain) && !/_sign$/.test(plain)) shape = 'wall'
    else if (/_carpet$/.test(plain)) shape = 'carpet'
    else if (/_pressure_plate$/.test(plain)) shape = 'plate'
    else if (/_button$/.test(plain)) shape = 'button'
    else if (/_trapdoor$/.test(plain)) shape = 'trapdoor'
    else if (/^(daylight_detector|stonecutter|enchanting_table|end_portal_frame|farmland|dirt_path|snow|calibrated_sculk_sensor|sculk_sensor|lectern|composter|cake)$/.test(plain)) shape = 'thin'
    else if (/^(chest|trapped_chest|ender_chest|cactus)$/.test(plain)) shape = 'inset'
    else if (/_bed$/.test(plain)) shape = 'bed'

    // 材料の名前 (階段やハーフブロックは、もとのブロックの見た目)
    let base = plain.replace(/_(stairs|slab|wall|fence_gate|fence|pressure_plate|button|carpet|bed)$/, '')
    const BASE_ALIAS = {
      brick: 'bricks', stone_brick: 'stone_bricks', mossy_stone_brick: 'mossy_stone_bricks', mud_brick: 'mud_bricks', nether_brick: 'nether_bricks',
      red_nether_brick: 'red_nether_bricks', end_stone_brick: 'end_stone_bricks', prismarine_brick: 'prismarine_bricks', deepslate_brick: 'deepslate_bricks',
      deepslate_tile: 'deepslate_tiles', polished_blackstone_brick: 'polished_blackstone_bricks', quartz: 'quartz_block', smooth_quartz: 'quartz_block_bottom',
      smooth_sandstone: 'sandstone_top', smooth_red_sandstone: 'red_sandstone_top', petrified_oak: 'oak_planks', purpur: 'purpur_block', smooth_stone: 'smooth_stone',
      light_weighted: 'gold_block', heavy_weighted: 'iron_block', moss: 'moss_block', snow_block: 'snow', magma_block: 'magma', dried_kelp_block: 'dried_kelp',
      cut_copper: 'cut_copper', bamboo_mosaic: 'bamboo_mosaic', crimson_hyphae: 'crimson_stem', warped_hyphae: 'warped_stem',
      stripped_crimson_hyphae: 'stripped_crimson_stem', stripped_warped_hyphae: 'stripped_warped_stem', suspicious_sand: 'suspicious_sand_0', suspicious_gravel: 'suspicious_gravel_0'
    }
    if (BASE_ALIAS[base]) base = BASE_ALIAS[base]
    if (shape === 'carpet' && /_carpet$/.test(plain) && base !== 'moss_block') base = base + '_wool'
    if (shape === 'bed') base = base + '_wool'
    // 木の材料: oak → oak_planks、ボタン・感圧板・ハーフ・フェンスなど
    const mat = [plain, base, base + '_planks', base + '_block', base.replace(/_wood$/, '_log'), base.replace(/s$/, ''), base + 's']
    const pick = suffix => first(...mat.map(m => 'block/' + m + suffix))
    const blockInfo = mc && (mc.blocksByName[plain] || mc.blocksByName[name])
    // 花・苗木・たいまつなど (当たり判定のないブロック) は平らな絵
    const notSolid = blockInfo && blockInfo.boundingBox !== 'block' && shape === 'cube' && !/^(chest|trapped_chest|ender_chest)$/.test(plain)
    if (notSolid || (!blockInfo && !/_bed$|^(chest|trapped_chest|ender_chest)$/.test(plain) && !pick(''))) {
      const flat = first('block/' + name, 'block/' + name + '_front')
      return flat ? { kind: 'flat', src: flat } : null
    }
    const special = {
      sticky_piston: ['block/piston_top_sticky', 'block/piston_side', 'block/piston_side'],
      cartography_table: ['block/cartography_table_top', 'block/cartography_table_side3', 'block/cartography_table_side1'],
      respawn_anchor: ['block/respawn_anchor_top_off', 'block/respawn_anchor_side0', 'block/respawn_anchor_side0'],
      dried_kelp_block: ['block/dried_kelp_top', 'block/dried_kelp_side', 'block/dried_kelp_side'],
      chest: ['block/oak_planks', 'block/oak_planks', 'block/oak_planks'], trapped_chest: ['block/oak_planks', 'block/oak_planks', 'block/oak_planks'],
      ender_chest: ['block/obsidian', 'block/obsidian', 'block/obsidian'],
      anvil: ['block/anvil_top', 'block/anvil', 'block/anvil'], chipped_anvil: ['block/chipped_anvil_top', 'block/anvil', 'block/anvil'], damaged_anvil: ['block/damaged_anvil_top', 'block/anvil', 'block/anvil'],
      snow_block: ['block/snow', 'block/snow', 'block/snow'], magma_block: ['block/magma', 'block/magma', 'block/magma'],
      decorated_pot: ['block/decorated_pot_base', 'block/decorated_pot_side', 'block/decorated_pot_side'],
      crimson_hyphae: ['block/crimson_stem', 'block/crimson_stem', 'block/crimson_stem'], warped_hyphae: ['block/warped_stem', 'block/warped_stem', 'block/warped_stem'],
      stripped_crimson_hyphae: ['block/stripped_crimson_stem', 'block/stripped_crimson_stem', 'block/stripped_crimson_stem'],
      stripped_warped_hyphae: ['block/stripped_warped_stem', 'block/stripped_warped_stem', 'block/stripped_warped_stem']
    }[name]
    let top, front, side
    if (special && special.every(t => this.has(t))) [top, front, side] = special
    else {
      side = pick('_side') || pick('') || pick('_front')
      top = pick('_top') || pick('_end') || side
      front = pick('_front') || side
      if (/_(log|stem|wood|hyphae)$/.test(plain) && /_wood$|_hyphae$/.test(plain)) top = side // 木 (6面とも樹皮)
    }
    if (!side) {
      const flat = first('block/' + name, 'block/' + name + '_front', 'block/' + name.replace(/_(wall_)?torch$/, '_torch'))
      return flat ? { kind: 'flat', src: flat } : null
    }
    // 階段・ハーフ・フェンスなどは、上も横も材料の面 (原木なら樹皮でなく板材のように切り口ではなく側面)
    if (/^(slab|stairs|fence|gate|wall|carpet|plate|button)$/.test(shape)) { const t = pick('_top') || pick('') || side; top = /quartz|sandstone|smooth_stone/.test(base) ? t : (pick('') || t); if (!/sandstone|quartz|smooth_stone/.test(base)) front = side = pick('') || side }
    const tint = /^grass_block$/.test(name) ? 'grass' : /leaves$/.test(name) && !/cherry|azalea/.test(name) ? 'leaves' : ''
    return { kind: 'cube', top, left: front, right: side, tint, shape, half: shape === 'slab' }
  }
}

module.exports = { GameAssets, Zip }
