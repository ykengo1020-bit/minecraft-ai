// ボットができる行動(スキル)
const { goals, Movements } = require('mineflayer-pathfinder')
const { DoorMoves, doorKeeper, DOOR } = require('./doors')
// ブロックの形 (向きなど) まで含めた名前。例: oak_stairs[facing=east,half=top]
function stateText(b) {
  let props = {}
  try { props = b.getProperties ? b.getProperties() : {} } catch (_) {}
  const l = Object.entries(props).map(([k, v]) => `${k}=${v}`)
  return l.length ? `${b.name}[${l.join(',')}]` : b.name
}
// 元に戻すとき、持っていなければ代わりに置く物
const UNDO_SUB = { grass_block: 'dirt', dirt_path: 'dirt', farmland: 'dirt', podzol: 'dirt', mycelium: 'dirt', rooted_dirt: 'dirt', coarse_dirt: 'dirt', stone: 'cobblestone', deepslate: 'cobbled_deepslate' }
// 埋める物が足りないとき、掘って集めてくるブロック (埋める物 → 掘るブロック)
const GATHER = { dirt: 'dirt', cobblestone: 'stone', sand: 'sand', red_sand: 'red_sand', gravel: 'gravel', netherrack: 'netherrack', cobbled_deepslate: 'deepslate', clay_ball: 'clay', snowball: 'snow_block' }
// 足の高さが y 以上の所ならどこでもよい (ほかの目的地と組み合わせて使う)
class GoalMinY extends goals.Goal {
  constructor(y) { super(); this.y = y }
  heuristic(node) { return Math.max(0, this.y - node.y) }
  isEnd(node) { return node.y >= this.y }
}
// 水の中ではなく、しっかりした床の上に立てる所 (溺れないように)
class GoalDry extends goals.Goal {
  constructor(bot) { super(); this.bot = bot }
  heuristic() { return 0 }
  isEnd(node) {
    const at = this.bot.blockAt(new Vec3(node.x, node.y, node.z)), head = this.bot.blockAt(new Vec3(node.x, node.y + 1, node.z)), floor = this.bot.blockAt(new Vec3(node.x, node.y - 1, node.z))
    const wet = b => b && (/^(water|lava|bubble_column|kelp|kelp_plant|seagrass|tall_seagrass)$/.test(b.name) || (b.getProperties && b.getProperties().waterlogged === true))
    return !!floor && floor.boundingBox === 'block' && !wet(at) && !wet(head) && !wet(floor)
  }
}
const { JA } = require('./parse')
const { Vec3 } = require('vec3')
const blueprints = require('./blueprints')
const placement = require('./placement')

// AIに渡す行動の説明 (GUIの「行動一覧」にも表示)
const ACTION_DOCS = [
  { type: 'follow', args: '{"player":"名前"}', desc: 'プレイヤーについていく' },
  { type: 'come', args: '{"player":"名前"}', desc: 'プレイヤーのところへ行く' },
  { type: 'goto', args: '{"x":0,"y":64,"z":0}', desc: '座標へ移動する' },
  { type: 'stop', args: '{}', desc: '今の行動をすべてやめる' },
  { type: 'collect', args: '{"block":"oak_log","count":10}', desc: 'ブロックを掘って集める(英語ID。"log"なら全種類の原木)' },
  { type: 'attack', args: '{"target":"zombie または プレイヤー名"}', desc: '近くの対象を攻撃する' },
  { type: 'guard', args: '{"player":"名前"}', desc: 'プレイヤーの周りを守る(敵モブを倒す)。playerなしで今いる場所を守る' },
  { type: 'give', args: '{"player":"名前","item":"bread","count":1}', desc: 'アイテムをプレイヤーに渡す' },
  { type: 'drop', args: '{"item":"dirt","count":64}', desc: 'アイテムを捨てる("all"で全部)' },
  { type: 'equip', args: '{"item":"iron_sword"}', desc: 'アイテムを手に持つ/防具を着る' },
  { type: 'eat', args: '{}', desc: '食べ物を食べる' },
  { type: 'sleep', args: '{}', desc: '近くのベッドで寝る' },
  { type: 'craft', args: '{"item":"crafting_table","count":1}', desc: 'アイテムをクラフトする(作業台が必要なものは近くの作業台を使い、なければ持っている作業台を置く)' },
  { type: 'smelt', args: '{"item":"raw_iron","count":3}', desc: 'かまどで焼く(近くのかまど、なければ持っているかまどを置く。燃料は自動)' },
  { type: 'place', args: '{"item":"crafting_table"}', desc: '持っているブロックを足元の近くに置く' },
  { type: 'explore', args: '{"distance":40}', desc: '資源が見つからないとき、新しい場所へ探しに行く' },
  { type: 'fill', args: '{"x1":0,"y1":64,"z1":0,"x2":5,"y2":66,"z2":0,"block":"stone"}', desc: '2つの角の座標で囲んだ範囲の空いている所に、持っているブロックを手で置いて埋める (床・壁・橋など。相手が座標を言ったときに使う)' },
  { type: 'torch', args: '{"x1":0,"y1":64,"z1":0,"x2":20,"y2":64,"z2":20,"interval":6}', desc: '範囲の床に、松明をinterval ブロックごとに均等に置く (相手が座標を言ったときに使う)' },
  { type: 'mine', args: '{"x":0,"y":64,"z":0,"count":64,"blocks":["cobblestone"]}', desc: '丸石製造機など、同じ座標に何度もできるブロックを掘り続ける。blocks は掘る種類で、省略すると何でも (相手が座標を言ったときに使う。「ずっと」と言われたら count の代わりに "loop":true)' },
  { type: 'chop', args: '{"count":3,"kinds":["oak"],"plant":true}', desc: '自然に生えた木だけを、count 本まるごと切る (家などの原木は切らない)。kinds は木の種類で、省略すると全部。plant は苗木を植え直すか' },
  { type: 'deposit', args: '{"x":0,"y":64,"z":0,"items":["log"],"keep":0}', desc: '座標のチェストに、持ち物をしまう (keep は手元に残す数)' },
  { type: 'withdraw', args: '{"x":0,"y":64,"z":0,"item":"bread","count":5}', desc: '座標のチェストから取り出す' },
  { type: 'farm', args: '{}', desc: '近くの畑で、育った作物を全部収穫して種を植え直す(食べ物集めに便利)' },
  { type: 'fish', args: '{"count":10}', desc: '近くの水辺で魚を釣る(釣りざおが必要)' },
  { type: 'pickup', args: '{"range":16,"items":["log"]}', desc: 'まわりに落ちているアイテムを拾い集める (items を省くと全部)' },
  { type: 'build', args: '{"name":"設計図の名前"}', desc: '保存されている設計図の建物を目の前に建てる (材料が足りなければ足りない物を教えてくれる)' },
  { type: 'set_goal', args: '{"goal":"鉄のツルハシを作る"}', desc: '何段階も必要な目標を設定して、計画を立てて順番にこなす' },
  { type: 'look', args: '{"player":"名前"}', desc: 'プレイヤーの方を見る' },
  { type: 'clear', args: '{"x1":0,"y1":64,"z1":0,"x2":5,"y2":68,"z2":5,"blocks":["stone"]}', desc: '2つの角の座標で囲んだ範囲のブロックを、手で掘って壊す。blocks を書くとその種類だけ、省略すると全部 (元に戻せない。相手が6つの数字をはっきり言ったときだけ使う)' },
  { type: 'jump', args: '{}', desc: 'ジャンプする' }
]

const ARMOR_SLOTS = [
  ['helmet', 'head'], ['cap', 'head'], ['turtle_helmet', 'head'],
  ['chestplate', 'torso'], ['tunic', 'torso'], ['elytra', 'torso'],
  ['leggings', 'legs'], ['pants', 'legs'],
  ['boots', 'feet']
]

class Actions {
  constructor(manager) {
    this.m = manager
  }

  get bot() { return this.m.bot }
  get mc() { return this.m.mcData }

  // ---------- 便利関数 ----------
  findPlayer(name) {
    if (!name) return null
    const lower = String(name).toLowerCase()
    const p = Object.values(this.bot.players).find(p => p.username.toLowerCase() === lower) ||
      Object.values(this.bot.players).find(p => p.username.toLowerCase().includes(lower))
    return p && p.entity ? p.entity : null
  }

  findItem(name) {
    if (!name) return null
    const n = String(name).toLowerCase().replace(/^minecraft:/, '').trim().replace(/\s+/g, '_')
    const items = this.bot.inventory.items()
    return items.find(i => i.name === n) || items.find(i => i.name.includes(n)) ||
      items.find(i => i.displayName.toLowerCase().includes(n.replace(/_/g, ' ')))
  }

  blockIds(name) {
    const n = String(name).toLowerCase().replace(/^minecraft:/, '').trim().replace(/\s+/g, '_')
    const all = Object.values(this.mc.blocksByName)
    if (this.mc.blocksByName[n]) {
      const ids = [this.mc.blocksByName[n].id]
      // 鉱石は深層岩版もまとめて探す
      if (n.endsWith('_ore') && this.mc.blocksByName['deepslate_' + n]) ids.push(this.mc.blocksByName['deepslate_' + n].id)
      return ids
    }
    const aliases = { wood: 'log', 木: 'log', 原木: 'log', 石: 'stone', 土: 'dirt', 砂: 'sand' }
    const key = aliases[n] || n
    return all.filter(b => b.name.endsWith('_' + key) || b.name.includes(key)).map(b => b.id)
  }

  // 壊す物の指定 ['stone','dirt'] を、ブロックidの集まりにする。指定なしは null
  // 関係ない物まで壊さないように、名前がぴったり合う物か、決まったまとめ名 (log, ore など) だけ
  blockFilter(list) {
    const names = (Array.isArray(list) ? list : list ? String(list).split(/[\s,、]+/) : []).filter(Boolean)
    if (!names.length) return { only: null, unknown: [] }
    const only = new Set(), unknown = []
    const all = Object.values(this.mc.blocksByName)
    const GROUPS = { log: /_(log|stem|hyphae|wood)$|^log2?$/, ore: /_ore$|^ancient_debris$/, leaves: /_leaves$|^leaves2?$/, planks: /_planks$|^planks$/, wool: /_wool$|^wool$/, glass: /^glass$/ }
    for (const raw of names) {
      let n = String(raw).toLowerCase().replace(/^minecraft:/, '')
      n = JA[n] || n
      let hit = GROUPS[n] ? all.filter(b => GROUPS[n].test(b.name)) : this.mc.blocksByName[n] ? [this.mc.blocksByName[n]] : []
      const deep = this.mc.blocksByName['deepslate_' + n]
      if (/_ore$/.test(n) && deep) hit = [...hit, deep]
      if (n === 'redstone_ore' && this.mc.blocksByName.lit_redstone_ore) hit = [...hit, this.mc.blocksByName.lit_redstone_ore]
      hit.length ? hit.forEach(b => only.add(b.id)) : unknown.push(raw)
    }
    return { only, unknown }
  }

  // 足場を積んでいる間に、ボットのすぐそばの空いた所に現れた足場用のブロックを覚えておく
  trackScaffold(names, when, ignore = () => false) {
    const bot = this.bot
    const list = []
    const on = (old, b) => {
      if (!b || !b.position || !when() || ignore(b.position)) return
      if (!names.includes(b.name) || (old && !REPLACEABLE.test(old.name) && !/leaves/.test(old.name))) return
      const me = bot.entity.position
      if (Math.hypot(b.position.x + 0.5 - me.x, b.position.z + 0.5 - me.z) > 2.5 || Math.abs(b.position.y - me.y) > 3) return
      if (!list.some(p => p.equals(b.position))) list.push(b.position.clone())
    }
    bot.on('blockUpdate', on)
    return { list, stop: () => bot.removeListener('blockUpdate', on) }
  }

  async gotoPos(pos, range = 1) {
    const goal = new goals.GoalNear(pos.x, pos.y, pos.z, range), bot = this.bot
    this.m.going = goal
    try { await bot.pathfinder.goto(goal) } finally { if (this.m.going === goal) this.m.going = null }
  }

  // 直前の clear・fill・build を元に戻す
  async do_undo(a) {
    const j = this.lastJournal
    if (!j) return 'もどせる作業がないよ (覚えているのは、最後の clear・fill・build だけ)'
    const bot = this.bot
    const what = { clear: '掘った', fill: '埋めた', build: '建てた' }[j.kind]
    if (a.mode === 'command' || j.mode === 'command') {
      const token = this.m.newTask('undo')
      let n = 0
      for (const q of [...j.placed].reverse()) { if (!this.m.isActive(token)) return null; bot.chat(`/setblock ${q.p.join(' ')} minecraft:${q.prev}`); n++; await pause(40) }
      for (const q of j.dug) { if (!this.m.isActive(token)) return null; bot.chat(`/setblock ${q.p.join(' ')} minecraft:${q.s}`); n++; await pause(40) }
      this.m.endTask(token)
      this.lastJournal = null
      return `コマンドで${n}か所を元に戻したよ (ボットにOP権限が必要)`
    }
    const token = this.m.newTask('undo')
    const active = () => this.m.isActive(token) && this.bot === bot
    const go = this.walker(active)
    this.m.log('action', `${what}のを元に戻すよ (置いた物を${j.placed.length}個片付けて、掘った物を${j.dug.length}個置き直す)`)
    let removed = 0, put = 0, subbed = 0
    const missing = {}, failed = []
    try {
      // 1. 置いた物を、新しい順に片付ける
      for (const q of [...j.placed].reverse()) {
        if (!active()) return null
        const p = new Vec3(...q.p), b = bot.blockAt(p)
        if (!b || b.name !== q.name) continue
        const r = await this.digOne(p, { go, active, nearLava: () => false })
        if (!active()) return null
        if (r === 'ok') removed++; else failed.push(r)
      }
      // 2. 掘った物を、下から置き直す
      for (const q of [...j.dug].sort((x, y) => x.p[1] - y.p[1])) {
        if (!active()) return null
        const p = new Vec3(...q.p), cur = bot.blockAt(p)
        if (cur && !REPLACEABLE.test(cur.name)) continue // もう何かある
        const name = q.s.replace(/\[.*$/, '')
        let state = q.s
        if (!this.countItem(blueprints.itemFor(name))) {
          const sub = UNDO_SUB[name]
          if (sub && this.countItem(sub)) { state = sub; subbed++ } else { missing[name] = (missing[name] || 0) + 1; continue }
        }
        try { await this.placeAt(p, state); put++ } catch (e) { if (!active()) return null; failed.push(e.message) }
      }
    } finally { this.m.endTask(token) }
    const miss = Object.entries(missing).map(([n, c]) => `${n}x${c}`).join(', ')
    if (!miss && !failed.length) this.lastJournal = null
    return `元に戻したよ: ${removed}個片付けて、${put}個置き直した` + (subbed ? ` (${subbed}個は代わりに土などで)` : '') +
      (miss ? `。持っていないので置けなかった物: ${miss} (渡してからもう一度 !undo、または !undo command)` : '') +
      (failed.length ? `。うまくいかなかった所が${failed.length}か所あった` : '')
  }

  // ---------- 行動の実行 ----------
  async run(action, requester) {
    if (!action || !action.type) return null
    const fn = this['do_' + action.type]
    if (!fn) return `「${action.type}」という行動は知らないよ`
    // 「人が置いたブロックを残す」は、付けたコマンドの間だけ
    // 設定で「いつも壊さない」にしていれば、付けなくても守る (「人のブロックも壊す」で今回だけ外せる)
    const keep = action.keepPlaced !== undefined ? !!action.keepPlaced : !!this.m.getConfig().behavior.keepPlacedDefault
    if (this.bot) this.bot._keepPlaced = keep
    if (keep && /^(clear|mine|chop|build|undo)$/.test(action.type)) this.m.log('action', '人が置いたブロックは壊さないようにします')
    // 元に戻せるように、掘った物・置いた物を覚えておく (!undo)
    if (['clear', 'fill', 'build'].includes(action.type)) this._jr = { kind: action.type, mode: action.mode === 'command' ? 'command' : 'hand', dug: [], placed: [], at: Date.now() }
    try {
      return await fn.call(this, action, requester)
    } finally {
      const j = this._jr
      this._jr = null
      if (j && (j.dug.length || j.placed.length)) this.lastJournal = j
    }
  }

  async do_stop() {
    this.m.cancelAll()
    return '止まったよ'
  }

  async do_follow(a, requester) {
    const target = this.findPlayer(a.player || requester)
    if (!target) return `${a.player || requester}が見つからないよ`
    this.m.mode = { name: 'follow', target: target.username }
    this.bot.pathfinder.setGoal(new goals.GoalFollow(target, 2), true)
    return null
  }

  async do_come(a, requester) {
    const target = this.findPlayer(a.player || requester)
    if (!target) return `${a.player || requester}が見つからないよ`
    const token = this.m.newTask('come')
    await this.gotoPos(target.position, 2)
    if (!this.m.isActive(token)) return null
    this.m.endTask(token)
    return '着いたよ！'
  }

  async do_goto(a) {
    const x = Number(a.x), y = Number(a.y), z = Number(a.z)
    if ([x, z].some(Number.isNaN)) return '座標がおかしいよ'
    const token = this.m.newTask('goto')
    if (Number.isNaN(y)) await this.bot.pathfinder.goto(new goals.GoalXZ(x, z))
    else await this.gotoPos(new Vec3(x, y, z), 1)
    if (!this.m.isActive(token)) return null
    this.m.endTask(token)
    return `(${x}, ${Number.isNaN(y) ? '-' : y}, ${z}) に着いたよ`
  }

  async do_collect(a) {
    const count = Math.max(1, Math.min(256, parseInt(a.count) || 1))
    let ids = this.blockIds(a.block)
    if (!ids.length) return `「${a.block}」というブロックがわからないよ`
    // oak_log が近くになければ、ほかの種類の原木でもOKにする
    const family = String(a.block).match(/_(log|wood|leaves|planks|wool|sapling)$/)
    if (family && !this.bot.findBlocks({ matching: ids, maxDistance: 64, count: 1 }).length) {
      const alt = Object.values(this.mc.blocksByName).filter(b => b.name.endsWith('_' + family[1]) && !b.name.startsWith('stripped_')).map(b => b.id)
      if (this.bot.findBlocks({ matching: alt, maxDistance: 64, count: 1 }).length) {
        this.m.log('action', `${a.block}が近くにないので、ほかの種類の${family[1]}を集めます`)
        ids = alt
      }
    }
    const blk = this.mc.blocks[ids[0]]
    if (blk) { const no = this.lackTool(blk); if (no) return no }
    const bot = this.bot
    const token = this.m.newTask('collect')
    const active = () => this.m.isActive(token) && this.bot === bot
    const go = this.walker(active)
    const key = p => `${p.x},${p.y},${p.z}`
    const nearLava = p => [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]].some(d => (bot.blockAt(p.offset(...d)) || {}).name === 'lava')
    const skipped = new Map(), tries = new Map()
    const total = () => bot.inventory.items().reduce((n, i) => n + i.count, 0)
    const had = total()
    let got = 0, refused = 0, why = ''
    try {
      while (got < count && active()) {
        await this.waitFight(active)
        while (this.m.eating && active()) await pause(200)
        if (!active()) return null
        if (bot.inventory.emptySlotCount() === 0) { why = '持ち物がいっぱい'; break }
        this.m.step(`${a.block}を集める`, got, count)
        const pos = bot.findBlocks({ matching: ids, maxDistance: 64, count: 64 + skipped.size }).find(p => !skipped.has(key(p)))
        if (!pos) { why = skipped.size ? `残りは取れない (${[...new Set(skipped.values())].join('、')})` : got ? '近くにもうない' : ''; break }
        const no = this.lackTool(bot.blockAt(pos))
        if (no) { why = no; break }
        const r = await this.digOne(pos, { go, active, nearLava })
        if (!active()) return null
        if (r === 'ok') { got++; refused = 0; await pause(250); await this.pickUpDrops(pos.toArray(), pos.toArray(), go, active); continue }
        if (r === 'gone') continue
        if (r === 'refused' && ++refused >= 5) { why = '掘っても元に戻る (保護エリアかも)'; break }
        const n = (tries.get(key(pos)) || 0) + 1
        tries.set(key(pos), n)
        if (n >= 2 || r !== 'refused') skipped.set(key(pos), r === 'refused' ? '断られた' : r)
      }
      if (!active()) return null
      if (!got) return why ? `${a.block}を集められなかったよ (${why})` : `近くに${a.block}が見つからないよ`
      return `${a.block}を${got}個掘ったよ (増えた持ち物: ${Math.max(0, total() - had)}個)${got < count && why ? ` 止めた理由: ${why}` : ''}`
    } finally { this.m.endTask(token) }
  }

  // 道具の選び方: 物が手に入る道具の中で、いちばん速い物。素手の方が速いか、道具がなければ null (素手)
  pickTool(block) {
    const bot = this.bot, effects = bot.entity.effects
    const time = i => block.digTime(i ? i.type : null, false, false, false, [], effects)
    const items = bot.inventory.items()
    const good = block.harvestTools ? items.filter(i => block.harvestTools[i.type]) : items
    const tool = (good.length ? good : items).reduce((x, y) => time(y) < time(x) ? y : x, null)
    return good.length && block.harvestTools ? tool || good[0] : tool
  }
  // 素手だと物が手に入らないブロックなのに、道具がないとき: 理由の文を返す。設定で「素手で掘る」なら null
  lackTool(block) {
    if (!block || !block.harvestTools || this.bot.inventory.items().some(i => block.harvestTools[i.type])) return null
    if (this.m.getConfig().behavior.digWithoutDrop) return null
    const tools = Object.keys(block.harvestTools).map(id => (this.mc.items[id] || {}).name).filter(Boolean)
    return `${block.name}は、道具がないと物が手に入らないよ (どれか必要: ${tools.slice(0, 3).join(', ')}…)。素手で壊すだけでいいなら、設定の「素手で掘る」をオンにしてね`
  }
  digLimit() { return this.m.getConfig().behavior.digWithoutDrop ? 300000 : 60000 }

  async do_attack(a) {
    const name = String(a.target || '').toLowerCase()
    let target = this.findPlayer(name)
    if (!target) {
      target = this.bot.nearestEntity(e =>
        e !== this.bot.entity &&
        (name === '' || name === 'nearest_hostile' || name === 'hostile' || name === '敵'
          ? this.m.isHostile(e)
          : (e.name || '').toLowerCase().includes(name)) &&
        e.position.distanceTo(this.bot.entity.position) < 32)
    }
    if (!target) return `${a.target || '敵'}が近くにいないよ`
    this.m.equipBestWeapon()
    this.m.mode = { name: 'attack', target: target.username || target.name }
    this.bot.pvp.attack(target)
    return null
  }

  async do_guard(a, requester) {
    const target = a.player ? this.findPlayer(a.player) : null
    this.m.cancelAll(false)
    this.m.mode = {
      name: 'guard',
      target: target ? target.username : null,
      pos: target ? null : this.bot.entity.position.clone()
    }
    if (target) this.bot.pathfinder.setGoal(new goals.GoalFollow(target, 3), true)
    return target ? `${target.username}を守るよ！` : 'ここを守るよ！'
  }

  async do_give(a, requester) {
    const target = this.findPlayer(a.player || requester)
    if (!target) return `${a.player || requester}が見つからないよ`
    const item = this.findItem(a.item)
    if (!item) return `${a.item}を持ってないよ`
    const token = this.m.newTask('give')
    await this.gotoPos(target.position, 2)
    if (!this.m.isActive(token)) return null
    await this.bot.lookAt(target.position.offset(0, target.height, 0), true)
    const count = Math.min(parseInt(a.count) || 1, this.bot.inventory.count(item.type, null))
    await this.bot.toss(item.type, null, count)
    this.m.endTask(token)
    return `${item.displayName}を${count}個どうぞ！`
  }

  async do_drop(a) {
    if (String(a.item).toLowerCase() === 'all') {
      for (const it of this.bot.inventory.items()) {
        await this.bot.tossStack(it).catch(() => {})
      }
      return '全部捨てたよ'
    }
    const item = this.findItem(a.item)
    if (!item) return `${a.item}を持ってないよ`
    const count = Math.min(parseInt(a.count) || item.count, this.bot.inventory.count(item.type, null))
    await this.bot.toss(item.type, null, count)
    return `${item.displayName}を${count}個捨てたよ`
  }

  async do_equip(a) {
    const item = this.findItem(a.item)
    if (!item) return `${a.item}を持ってないよ`
    let dest = 'hand'
    for (const [key, slot] of ARMOR_SLOTS) if (item.name.includes(key)) { dest = slot; break }
    if (item.name === 'shield') dest = 'off-hand'
    await this.bot.equip(item, dest)
    return `${item.displayName}を装備したよ`
  }

  async do_eat() {
    const ok = await this.m.eat(true)
    return ok ? 'もぐもぐ…おいしい！' : '食べ物がないか、お腹いっぱいだよ'
  }

  // ---------- 使っていいチェスト・ベッド ----------
  // 紐づけブロックで、このボットに使わせている場所。1つもなければ、登録していない物はどこでも使える
  allowedPlaces(kind) { return this.m.places(kind).map(p => ({ ...p, pos: new Vec3(p.x, p.y, p.z) })) }

  // 登録した場所と同じ物か。大きいチェストやベッドは2マスあるので、もう半分でもよい
  samePlace(a, b) {
    if (a.equals(b)) return true
    if (a.y !== b.y || Math.abs(a.x - b.x) + Math.abs(a.z - b.z) !== 1) return false
    const p = this.bot.blockAt(a), q = this.bot.blockAt(b)
    if (!p || !q || p.name !== q.name) return false
    const x = p.getProperties(), y = q.getProperties()
    if (this.bot.isABed(p)) return x.part !== y.part && x.facing === y.facing
    return /chest$/.test(p.name) && x.type !== 'single' && y.type !== 'single' && x.type !== y.type && x.facing === y.facing
  }

  isAllowedPlace(kind, pos) {
    const here = (this.m.getConfig().places || []).filter(p => p.kind === kind && this.samePlace(new Vec3(p.x, p.y, p.z), pos))
    // 登録してある物は、紐づけたボットだけ。登録していない物は、このボットに紐づけがないときだけ
    if (here.length) return here.some(p => p.all || p.bots.includes(this.m.id))
    return !this.m.places(kind).length
  }

  // このボットが使っていい作業台やかまどを近くからさがす
  findPlaceBlock(kind, id, maxDistance = 32) {
    for (const p of this.bot.findBlocks({ matching: id, maxDistance, count: 64 })) if (this.isAllowedPlace(kind, p)) return this.bot.blockAt(p)
    return null
  }

  // wait: 起きるまで待つ
  async do_sleep(a = {}) {
    const bot = this.bot
    const mine = this.allowedPlaces('bed')
    const token = this.m.newTask('sleep')
    const active = () => this.m.isActive(token) && this.bot === bot
    try {
      let bed = null
      if (mine.length) {
        // 登録したベッドだけ。近い順にためす
        const me = bot.entity.position
        for (const p of mine.sort((x, y) => me.distanceTo(x.pos) - me.distanceTo(y.pos))) {
          try { await this.gotoPos(p.pos, 2) } catch (_) { if (!active()) return null; continue }
          if (!active()) return null
          const b = bot.blockAt(p.pos)
          if (b && bot.isABed(b) && !b.getProperties().occupied) { bed = b; break }
        }
        if (!bed) return '使っていいベッドが空いていないか、見つからないよ'
      } else {
        const spot = bot.findBlocks({ matching: b => bot.isABed(b), maxDistance: 32, count: 64 }).find(p => this.isAllowedPlace('bed', p))
        bed = spot && bot.blockAt(spot)
        if (!bed) return '近くに使えるベッドがないよ'
        await this.gotoPos(bed.position, 2)
        if (!active()) return null
      }
      await bot.sleep(bed)
      if (!a.wait) return 'おやすみ…'
      for (let i = 0; i < 1400 && active() && bot.isSleeping; i++) {
        await pause(500)
        const t = bot.time.timeOfDay
        if (i > 20 && t > 0 && t < 12000 && bot.isSleeping) { try { await bot.wake() } catch (_) {} break }
      }
      return active() ? 'よく寝た！' : null
    } catch (e) {
      if (!active()) return null
      return `寝られないよ (${e.message})`
    } finally {
      // 途中で止められたら起きる
      if (!active() && this.bot === bot && bot.isSleeping) bot.wake().catch(() => {})
      this.m.endTask(token)
    }
  }

  // ---------- チェスト ----------
  // 名前がその物に当てはまるか。log や planks は、種類をまとめて数える
  matchItem(name, sel) {
    sel = JA[sel] || sel
    if (sel === 'all') return !/_(pickaxe|axe|sword|shovel|hoe|helmet|chestplate|leggings|boots)$|^(shield|bow|crossbow|fishing_rod|shears|flint_and_steel|elytra|trident|totem_of_undying)$/.test(name)
    if (sel === 'log') return LOG.test(name)
    if (/^(planks|sapling|leaves|wool)$/.test(sel)) return name === sel || name.endsWith('_' + sel)
    if (sel === 'ore') return /_ore$|^raw_(iron|gold|copper)$|^(coal|diamond|emerald|redstone|lapis_lazuli)$/.test(name)
    if (sel === 'food') return !!(this.mc.foodsByName && this.mc.foodsByName[name])
    return name === sel
  }

  countMatch(sel) { return this.bot.inventory.items().filter(i => this.matchItem(i.name, sel)).reduce((n, i) => n + i.count, 0) }
  knownItem(sel) { sel = JA[sel] || sel; return /^(all|log|planks|sapling|leaves|wool|ore|food)$/.test(sel) || !!this.mc.itemsByName[sel] }

  isBox(b) { return !!b && /^(chest|trapped_chest|barrel)$|shulker_box$/.test(b.name) }

  // チェストまで行って開く。だめなら理由の文を返す
  async openAt(a, active) {
    const bot = this.bot
    const v = [a.x, a.y, a.z].map(n => (n === undefined || n === null || String(n).trim() === '') ? NaN : Math.floor(Number(n)))
    if (!v.every(Number.isFinite)) return 'チェストの座標が足りないよ'
    let pos = new Vec3(...v)
    const at = p => `(${p.x}, ${p.y}, ${p.z})`
    const eye = () => bot.entity.position.offset(0, 1.62, 0)
    const far = () => eye().distanceTo(pos.offset(0.5, 0.5, 0.5))
    const go = this.walker(active)
    // 手が届く所まで行く。まず何も壊さずに歩き、だめなら、ふだんの移動でためす
    const approach = async r => {
      const usual = bot.pathfinder.movements
      const gentle = new DoorMoves(bot)
      gentle.canDig = false; gentle.allow1by1towers = false; gentle.scafoldingBlocks = []
      const keeper = doorKeeper(bot, active)
      try {
      this.m.step(`チェスト ${at(pos)} へ向かう`)
      for (const moves of [gentle, usual]) {
        if (!active()) return false
        bot.pathfinder.setMovements(moves)
        // しばらくチェストに近づけなければ、道がないとみなして次の方法へ (同じ所をうろうろし続けないように)
        const limit = moves === gentle ? 12000 : 40000
        let best = Infinity, at0 = Date.now()
        const stall = setInterval(() => {
          if (!active() || !bot.entity) return
          const d = bot.entity.position.distanceTo(pos)
          if (d < best - 1) { best = d; at0 = Date.now() } else if (Date.now() - at0 > limit) { clearInterval(stall); try { bot.pathfinder.setGoal(null) } catch (_) {} }
        }, 500)
        try { await go(new goals.GoalNear(pos.x, pos.y, pos.z, r), 180000); return true } catch (_) {} finally { clearInterval(stall); if (this.bot === bot && bot.pathfinder.movements === gentle) bot.pathfinder.setMovements(usual) }
      }
      return far() <= 4.5
      } finally { setTimeout(() => keeper.stop(), 1500) }
    }
    if (!bot.blockAt(pos) || far() > 3.5) { if (!await approach(2)) return active() ? `チェスト ${at(pos)} まで行けなかったよ (今いる所: ${at(bot.entity.position.floored())})` : null }
    if (!active()) return null
    if (!this.isBox(bot.blockAt(pos))) {
      // 足元の座標を書いた、などで少しずれているとき: すぐ近くに1つだけあれば、それを使う
      const near = bot.findBlocks({ point: pos, matching: b => this.isBox(b), maxDistance: 3, count: 8 }).filter(p => Math.max(Math.abs(p.x - pos.x), Math.abs(p.y - pos.y), Math.abs(p.z - pos.z)) <= 2 && this.isAllowedPlace('chest', p))
      const one = near.filter((p, i) => !near.slice(0, i).some(q => this.samePlace(q, p)))
      if (one.length !== 1) return `${at(pos)} にチェストがないよ (今は ${(bot.blockAt(pos) || { name: '見えない' }).name})` + (one.length ? `。近くに${one.length}個あるので、どれか分かるように座標を直してね: ${one.slice(0, 3).map(at).join(' ')}` : '')
      this.m.log('action', `${at(pos)} にはチェストがないので、すぐ近くの ${at(one[0])} を使います`)
      pos = one[0]
      if (far() > 4 && !await approach(2)) return active() ? `チェスト ${at(pos)} まで行けなかったよ` : null
    }
    if (!this.isAllowedPlace('chest', pos)) return `${at(pos)} のチェストは、${this.m.botCfg.username}は使えないよ (紐づけブロックの設定)`
    let why = ''
    for (let i = 0; i < 3 && active(); i++) {
      await this.waitFight(active)
      while (this.m.eating && active()) await pause(200)
      if (!active()) return null
      if (i && far() > 2.5) await approach(1).catch(() => {})
      if (!active()) return null
      const block = bot.blockAt(pos)
      if (!this.isBox(block)) return `${at(pos)} のチェストがなくなったよ`
      this.m.step(i ? `チェストを開く (${i + 1}回目)` : 'チェストを開く')
      // 開いている間は、自動で食べたり武器を持ったりしない (別のマスを押して、中身がずれるので)
      this.m.boxOpen = true
      if (bot.currentWindow) { try { bot.closeWindow(bot.currentWindow) } catch (_) {} await pause(200) }
      bot.setControlState('sneak', false)
      try {
        const w = await withTimeout(bot.openContainer(block), 5000, '開かない')
        await pause(150) // 中身が届くのを待つ
        return w
      } catch (e) { why = e.message; await pause(400) }
    }
    this.m.boxOpen = false
    if (!active()) return null
    const up = bot.blockAt(pos.offset(0, 1, 0))
    return `チェスト ${at(pos)} が開かなかったよ (${up && up.boundingBox === 'block' && !up.transparent && /chest$/.test(bot.blockAt(pos).name) ? `上に ${up.name} があってふたが開かない` : /Non-container/.test(why) ? '見たことのない種類の画面が出た' : 'サーバーが応えない。保護されているか、遠いかも'})`
  }
  closeBox(chest) {
    this.m.boxOpen = false
    if (chest) try { Promise.resolve(chest.close()).catch(() => {}) } catch (_) {}
  }
  // 開いているチェストの、持ち物側か箱側にある数 (サーバーから届いた本当の数)
  boxCount(w, mine, sel) {
    const [from, to] = mine ? [w.inventoryStart, w.inventoryEnd] : [0, w.inventoryStart]
    return w.slots.slice(from, to).filter(i => i && this.matchItem(i.name, sel)).reduce((n, i) => n + i.count, 0)
  }
  // 1マス分をまとめて動かす (Shift+クリック)。サーバーの答えを待って、本当に動いた数を返す
  async quickMove(w, slot, mine) {
    const it = w.slots[slot], name = it.name, before = this.boxCount(w, mine, name)
    await withTimeout(this.bot.clickWindow(slot, 0, 1), 6000, 'サーバーが応えない')
    await pause(120)
    return before - this.boxCount(w, mine, name)
  }

  async do_deposit(a) {
    const sel = (Array.isArray(a.items) ? a.items : [a.item || 'all']).filter(Boolean)
    const bad = sel.filter(n => !this.knownItem(n))
    if (bad.length) return `「${bad.join('」「')}」がわからないよ`
    const bot = this.bot
    const token = this.m.newTask('deposit')
    const active = () => this.m.isActive(token) && this.bot === bot
    const keep = Math.max(0, parseInt(a.keep) || 0)
    let w = null
    try {
      const has = n => this.countMatch(n)
      if (!sel.some(n => has(n) > 0)) return `しまう物を持っていないよ (${sel.join('・')})`
      if (!sel.some(n => has(n) > keep)) return `しまう物がなかったよ (${keep}個は手元に残す設定)`
      w = await this.openAt(a, active)
      if (!w || typeof w === 'string') { const r = w; w = null; return r }
      const names = [...new Set(w.slots.slice(w.inventoryStart, w.inventoryEnd).filter(i => i && sel.some(n => this.matchItem(i.name, n))).map(i => i.name))]
      const total = () => names.reduce((n, x) => n + this.boxCount(w, true, x), 0)
      const start = total()
      const full = new Set() // もう入らない種類
      this.m.step('チェストにしまう', 0)
      for (const n of sel) {
        for (let guard = 0; guard < 60 && active(); guard++) {
          const left = this.boxCount(w, true, n) - keep // 残す数は、書いた物ごと
          if (left <= 0) break
          const i = w.slots.findIndex((it, k) => it && k >= w.inventoryStart && k < w.inventoryEnd && this.matchItem(it.name, n) && !full.has(it.name))
          if (i < 0) break
          const it = w.slots[i]
          let moved = 0
          if (it.count <= left) moved = await this.quickMove(w, i, true)
          else {
            const b = this.boxCount(w, true, it.name)
            try { await w.deposit(it.type, null, left) } catch (e) { if (!/full/i.test(e.message)) throw e }
            await pause(120)
            moved = b - this.boxCount(w, true, it.name)
          }
          if (moved <= 0) full.add(it.name)
          this.m.step('チェストにしまう', start - total())
        }
      }
      if (!active()) return null
      await pause(400) // 断られた分が戻ってくるのを待って、本当の数を数える
      const moved = start - total()
      const room = w.slots.slice(0, w.inventoryStart).some(i => !i)
      if (full.size && room) return `${moved}個しまったけど、${[...full].join('・')} はサーバーに断られたよ (保護されているかも)`
      if (full.size) return `チェストがいっぱいだよ (${moved}個しまった。入らなかった物: ${[...full].slice(0, 5).join('・')})`
      return moved > 0 ? `${moved}個しまったよ` : 'しまえなかったよ (サーバーに断られた。保護されているかも)'
    } finally {
      this.closeBox(w)
      this.m.endTask(token)
    }
  }

  async do_withdraw(a) {
    const name = JA[a.item] || a.item
    if (!name || !this.knownItem(name)) return `「${a.item || ''}」がわからないよ`
    const bot = this.bot
    const token = this.m.newTask('withdraw')
    const active = () => this.m.isActive(token) && this.bot === bot
    const want = Math.max(1, Math.min(2304, parseInt(a.count) || 1))
    let w = null
    try {
      w = await this.openAt(a, active)
      if (!w || typeof w === 'string') { const r = w; w = null; return r }
      const start = this.boxCount(w, true, name), inBox = this.boxCount(w, false, name)
      if (!inBox) return `チェストに${name}がないよ`
      let full = false
      this.m.step('チェストから取り出す', 0, want)
      for (let guard = 0; guard < 60 && active() && !full; guard++) {
        const left = want - (this.boxCount(w, true, name) - start)
        if (left <= 0) break
        const i = w.slots.findIndex((it, k) => it && k < w.inventoryStart && this.matchItem(it.name, name))
        if (i < 0) break
        const it = w.slots[i]
        let moved = 0
        if (it.count <= left) moved = await this.quickMove(w, i, false)
        else {
          const b = this.boxCount(w, false, it.name)
          try { await w.withdraw(it.type, null, left) } catch (e) { if (!/full/i.test(e.message)) throw e }
          await pause(120)
          moved = b - this.boxCount(w, false, it.name)
        }
        if (moved <= 0) full = true
        this.m.step('チェストから取り出す', this.boxCount(w, true, name) - start, want)
      }
      if (!active()) return null
      await pause(400)
      const got = this.boxCount(w, true, name) - start
      if (full) return w.slots.slice(w.inventoryStart, w.inventoryEnd).some(i => !i) ? `${got}個取り出したけど、残りはサーバーに断られたよ (保護されているかも)` : `持ち物がいっぱいだよ (${got}個取り出した)`
      return `${name}を${got}個取り出したよ${got < want ? ` (あと${want - got}個足りない)` : ''}`
    } finally {
      this.closeBox(w)
      this.m.endTask(token)
    }
  }

  // 近くのチェスト・ベッド・作業台・かまど (紐づけブロックの画面で選ぶため)
  nearbyPlaces() {
    const bot = this.bot
    const kindOf = b => /^(chest|trapped_chest|barrel)$|shulker_box$/.test(b.name) ? 'chest' : bot.isABed(b) ? 'bed' : b.name === 'crafting_table' ? 'table' : /^(lit_)?furnace$/.test(b.name) ? 'furnace' : null
    const out = []
    for (const p of bot.findBlocks({ matching: b => !!kindOf(b), maxDistance: 24, count: 300 })) {
      const kind = kindOf(bot.blockAt(p))
      if (out.some(q => q.kind === kind && this.samePlace(new Vec3(q.x, q.y, q.z), p))) continue
      out.push({ kind, x: p.x, y: p.y, z: p.z, far: Math.round(p.distanceTo(bot.entity.position)) })
    }
    return out.sort((a, b) => a.far - b.far).slice(0, 60)
  }

  // レシピに必要な材料を文章にする (AIが次に何を集めればいいか分かるように)
  describeIngredients(recipe) {
    if (!recipe || !recipe.delta) return ''
    return recipe.delta.filter(d => d.count < 0).map(d => {
      const name = this.mc.items[d.id] ? this.mc.items[d.id].name : String(d.id)
      const fam = name.match(/_(planks|log|wool)$/)
      return `${fam ? 'いずれかの' + fam[1] : name}x${-d.count}`
    }).join(', ')
  }

  // サーバーがクラフトに応えないとき: 材料を /clear で減らし、完成品を /give で受け取る
  // (LANワールドで「チートの許可」がONか、ボットがOPのときだけ使える)
  async craftByCommand(recipe, times, info) {
    const bot = this.bot
    const me = bot.username
    const before = bot.inventory.count(info.id, null)
    const per = recipe.result?.count || 1
    const needs = (recipe.delta || []).filter(d => d.count < 0).map(d => ({ id: d.id, count: -d.count * times }))
    // 失敗したクラフトで作業スペースに残った材料を持ち物に戻す
    if ([1, 2, 3, 4].some(i => bot.inventory.slots[i])) {
      try { bot.closeWindow(bot.inventory) } catch (_) {}
      await new Promise(r => setTimeout(r, 600))
    }
    const counts = id => bot.inventory.slots.filter((it, i) => it && it.type === id && i >= 1).reduce((a, it) => a + it.count, 0)
    for (const n of needs) {
      if (counts(n.id) < n.count) {
        this.m.log('action', `コマンドで作ろうとしたけど、材料(${this.mc.items[n.id].name})が足りません`)
        return null
      }
    }
    this.m.log('action', `${info.displayName}: 普通のクラフトに失敗したので、コマンドで代わりに作ります`)
    for (const n of needs) {
      bot.chat(`/clear ${me} minecraft:${this.mc.items[n.id].name} ${n.count}`)
      await new Promise(r => setTimeout(r, 250))
    }
    bot.chat(`/give ${me} minecraft:${info.name} ${per * times}`)
    const deadline = Date.now() + 3000
    while (Date.now() < deadline) {
      await new Promise(r => setTimeout(r, 300))
      if (bot.inventory.count(info.id, null) > before) {
        return `${info.displayName}を${per * times}個作ったよ！ (コマンドで代用) (持ち数: ${bot.inventory.count(info.id, null)})`
      }
    }
    this.m.log('error', 'コマンドでのクラフトも失敗しました。LANに公開するときに「チートの許可」をONにするか、ボットをOPにしてください')
    return null
  }

  async do_craft(a) {
    const n = String(a.item || '').toLowerCase().replace(/^minecraft:/, '').replace(/\s+/g, '_')
    const info = this.mc.itemsByName[n]
    if (!info) return `「${a.item}」というアイテムがわからないよ`
    const count = Math.max(1, parseInt(a.count) || 1)
    const bot = this.bot
    let table = null
    // 同じかそれ以上のランクの道具を持っていれば作らない
    const tm = n.match(/^(wooden|stone|golden|iron|diamond|netherite)_(pickaxe|axe|shovel|sword|hoe)$/)
    if (tm && !a.force) {
      const ranks = ['wooden', 'golden', 'stone', 'iron', 'diamond', 'netherite']
      const better = bot.inventory.items().find(i => {
        const m = i.name.match(/^(wooden|stone|golden|iron|diamond|netherite)_(pickaxe|axe|shovel|sword|hoe)$/)
        return m && m[2] === tm[2] && ranks.indexOf(m[1]) >= ranks.indexOf(tm[1])
      })
      if (better) return `${better.displayName}をもう持ってるから、${info.displayName}は作らなくていいよ (それを使う)`
    }
    let recipe = bot.recipesFor(info.id, null, 1, null)[0]
    if (!recipe && /_(planks)$/.test(n)) {
      for (const it of bot.inventory.items().filter(i => i.name.endsWith('_log') || i.name.endsWith('_stem'))) {
        const alt = this.mc.itemsByName[it.name.replace(/^stripped_/, '').replace(/_(log|stem)$/, '_planks')]
        const r = alt && bot.recipesFor(alt.id, null, 1, null)[0]
        if (r) { this.m.log('action', `${n}の代わりに${alt.name}を作ります`); return await this.do_craft({ ...a, item: alt.name }) }
      }
    }
    if (!recipe && !a._autoPlanks && !/_planks$/.test(n)) {
      const needsPlanks = bot.recipesAll(info.id, null, true).some(r => (r.delta || []).some(d => d.count < 0 && /_planks$/.test(this.mc.items[d.id]?.name || '')))
      const log = bot.inventory.items().find(i => /_(log|stem)$/.test(i.name))
      if (needsPlanks && log) {
        const planks = this.mc.itemsByName[log.name.replace(/^stripped_/, '').replace(/_(log|stem)$/, '_planks')]
        const pr = planks && bot.recipesFor(planks.id, null, 1, null)[0]
        if (pr) {
          await bot.craft(pr, Math.min(log.count, 2), null)
          this.m.log('action', `板材が足りないので${planks.name}を作りました`)
          return await this.do_craft({ ...a, _autoPlanks: true })
        }
      }
    }
    if (!recipe) {
      const small = bot.recipesAll(info.id, null, null)
      const all = bot.recipesAll(info.id, null, true)
      if (!all.length) return `${info.displayName}はクラフトでは作れないよ`
      if (small.length) {
        return `${info.displayName}の材料が足りないよ (必要: ${this.describeIngredients(small[0])})`
      }
      // 作業台が必要なレシピ
      const hasTable = this.findPlaceBlock('table', this.mc.blocksByName.crafting_table.id) ||
        bot.inventory.items().some(i => i.name === 'crafting_table')
      if (!hasTable) return `${info.displayName}は作業台が必要だけど、近くにも持ち物にもないよ (先に crafting_table を作ろう)`
      table = await this.ensureBlockNearby('crafting_table')
      recipe = bot.recipesFor(info.id, null, 1, table)[0]
      if (!recipe) return `${info.displayName}の材料が足りないよ (必要: ${this.describeIngredients(all[0])})`
      const token = this.m.newTask('craft')
      await this.gotoPos(table.position, 2)
      if (!this.m.isActive(token)) return null
      this.m.endTask(token)
    }
    const per = recipe.result?.count || 1
    const times = Math.ceil(count / per)
    const before = bot.inventory.count(info.id, null)
    for (let attempt = 1; ; attempt++) {
      try {
        if (bot.currentWindow) bot.closeWindow(bot.currentWindow)
        await withTimeout(bot.craft(recipe, times, table), 30000, 'クラフトに時間がかかりすぎました')
        break
      } catch (e) {
        // 結果が届かなくても、実はできていることがある
        if (bot.inventory.count(info.id, null) > before) break
        if (bot.currentWindow) bot.closeWindow(bot.currentWindow)
        if (attempt >= 2 && this.m.getConfig().behavior.craftByCommand !== false) {
          const done = await this.craftByCommand(recipe, times, info)
          if (done) { this.m.craftFailures = 0; return done }
        }
        if (attempt >= 2) {
          this.m.craftFailures = (this.m.craftFailures || 0) + 1
          const hint = /updateSlot|did not fire/.test(e.message)
            ? 'サーバーがクラフトの結果を返してくれない (MOD入りサーバーやプラグインが原因のことが多い)'
            : e.message
          throw new Error(`${info.displayName}のクラフトに失敗: ${hint}`)
        }
        await new Promise(r => setTimeout(r, 800))
      }
    }
    this.m.craftFailures = 0
    return `${info.displayName}を${times * per}個作ったよ！ (持ち数: ${bot.inventory.count(info.id, null)})`
  }

  // 置ける場所を探してブロックを置く
  async placeItem(item) {
    const bot = this.bot
    const base = bot.entity.position.floored()
    const offsets = []
    for (const r of [1, 2, 3]) for (let dx = -r; dx <= r; dx++) for (let dz = -r; dz <= r; dz++) {
      if (Math.max(Math.abs(dx), Math.abs(dz)) === r) offsets.push([dx, dz])
    }
    for (const [dx, dz] of offsets) {
      for (const dy of [0, -1, 1]) {
        const pos = base.offset(dx, dy, dz)
        const target = bot.blockAt(pos)
        const below = bot.blockAt(pos.offset(0, -1, 0))
        const above = bot.blockAt(pos.offset(0, 1, 0))
        if (!target || !below || target.name !== 'air' || below.boundingBox !== 'block') continue
        if (above && above.name !== 'air' && dy === 0) continue
        try {
          await bot.equip(item, 'hand')
          await bot.lookAt(pos.offset(0.5, 0.5, 0.5), true)
          await bot.placeBlock(below, new Vec3(0, 1, 0))
          return bot.blockAt(pos)
        } catch (_) { /* 次の場所を試す */ }
      }
    }
    throw new Error('ブロックを置ける場所がないよ')
  }

  async ensureBlockNearby(blockName) {
    const bot = this.bot
    const kind = { crafting_table: 'table', furnace: 'furnace' }[blockName]
    const id = this.mc.blocksByName[blockName].id
    let block = kind ? this.findPlaceBlock(kind, id) : bot.findBlock({ matching: id, maxDistance: 32 })
    if (block) return block
    const item = bot.inventory.items().find(i => i.name === blockName)
    if (!item) return null
    return await this.placeItem(item)
  }

  async do_place(a) {
    const item = this.findItem(a.item)
    if (!item) return `${a.item}を持ってないよ`
    const block = await this.placeItem(item)
    const p = block.position
    return `${item.displayName}を(${p.x}, ${p.y}, ${p.z})に置いたよ`
  }

  async do_explore(a) {
    const dist = Math.max(16, Math.min(120, parseInt(a.distance) || 40))
    const angle = Math.random() * Math.PI * 2
    const p = this.bot.entity.position
    const x = Math.round(p.x + Math.cos(angle) * dist), z = Math.round(p.z + Math.sin(angle) * dist)
    const token = this.m.newTask('explore')
    const timeout = new Promise(r => setTimeout(r, 45000, 'timeout'))
    const res = await Promise.race([this.bot.pathfinder.goto(new goals.GoalXZ(x, z)).catch(e => e), timeout])
    if (!this.m.isActive(token)) return null
    this.bot.pathfinder.setGoal(null)
    this.m.endTask(token)
    const np = this.bot.entity.position
    return `探検して(${np.x.toFixed(0)}, ${np.y.toFixed(0)}, ${np.z.toFixed(0)})に来たよ${res === 'timeout' ? ' (途中まで)' : ''}`
  }

  async do_smelt(a) {
    const bot = this.bot
    const input = this.findItem(a.item)
    if (!input) return `${a.item}を持ってないよ`
    const count = Math.min(parseInt(a.count) || input.count, bot.inventory.count(input.type, null))
    const furnaceBlock = await this.ensureBlockNearby('furnace')
    if (!furnaceBlock) return '近くにかまどがないし、持ってもいないよ'
    const token = this.m.newTask('smelt')
    await this.gotoPos(furnaceBlock.position, 2)
    if (!this.m.isActive(token)) return null
    const furnace = await bot.openFurnace(furnaceBlock)
    try {
      // 燃料: 石炭 > 木炭 > 板材 > 原木 > 棒
      const items = bot.inventory.items()
      const fuel = items.find(i => i.name === 'coal') || items.find(i => i.name === 'charcoal') ||
        items.find(i => i.name.endsWith('_planks')) || items.find(i => i.name.endsWith('_log') && i.type !== input.type) ||
        items.find(i => i.name === 'stick')
      if (!furnace.fuelItem()) {
        if (!fuel) return '燃料(石炭や木材)がないよ'
        const perItem = { coal: 8, charcoal: 8, stick: 0.5 }[fuel.name] || 1.5
        const need = Math.min(fuel.count, Math.max(1, Math.ceil(count / perItem)))
        await furnace.putFuel(fuel.type, null, need)
      }
      await furnace.putInput(input.type, null, count)
      const deadline = Date.now() + count * 10500 + 8000
      let got = 0
      while (Date.now() < deadline && this.m.isActive(token)) {
        await new Promise(r => setTimeout(r, 2000))
        const out = furnace.outputItem()
        if (out && out.count >= count - got) {
          got += out.count
          await furnace.takeOutput()
          break
        }
      }
      const out = furnace.outputItem()
      if (out) { got += out.count; await furnace.takeOutput().catch(() => {}) }
      this.m.endTask(token)
      return got ? `${input.displayName}を焼いて${got}個できたよ` : '焼けなかったよ'
    } finally {
      furnace.close()
    }
  }


  // ---------- 設計図から建てる ----------
  async do_build(a) {
    const bp = blueprints.load(a.name || a.blueprint)
    if (!bp) return `「${a.name || ''}」という設計図がないよ (保存されている設計図: ${blueprints.list().map(b => b.name).join(', ') || 'なし'})`
    const bot = this.bot
    const cfg = this.m.getConfig()
    const mode = a.mode || cfg.behavior.buildMode || 'survival'

    // 建てる場所: 指定がなければ、ボットの2マス前を左下の角にする
    let origin
    if (a.x !== undefined && a.z !== undefined) origin = new Vec3(Math.floor(a.x), Math.floor(a.y ?? bot.entity.position.y), Math.floor(a.z))
    else {
      const p = bot.entity.position.floored()
      const yaw = bot.entity.yaw
      const dx = Math.round(-Math.sin(yaw)), dz = Math.round(-Math.cos(yaw))
      origin = p.offset(dx * 2 + (dx < 0 ? -bp.size.x + 1 : 0), 0, dz * 2 + (dz < 0 ? -bp.size.z + 1 : 0))
    }
    const list = blueprints.blocksOf(bp).sort((p, q) => p.y - q.y || p.z - q.z || p.x - q.x)
    this.m.buildProgress = { name: bp.name, done: 0, total: list.length, origin: { x: origin.x, y: origin.y, z: origin.z }, mode } // 死んでも同じ場所から続けられるように
    this.m.log('action', `設計図「${bp.name}」を (${origin.x}, ${origin.y}, ${origin.z}) から建てます (${list.length}ブロック・${mode === 'command' ? 'コマンド' : 'サバイバル'})`)

    if (mode === 'command') {
      const pr = require('./protect')
      const hit = pr.overlaps(bot._protectKey, [origin.x, origin.y, origin.z], [origin.x + bp.size.x - 1, origin.y + bp.size.y - 1, origin.z + bp.size.z - 1], pr.dimOf(bot))
      if (hit.length) { this.m.buildProgress = null; return `守る範囲「${hit.map(z => z.name).join('」「')}」と重なっているので、コマンドでは建てないよ (場所を変えてね)` }
      return await this.buildByCommand(bp, list, origin, { clear: !!a.clear })
    }

    // サバイバル: まず材料を確認
    const need = blueprints.materials(bp)
    const missing = Object.entries(need).map(([item, n]) => {
      const id = this.mc.itemsByName[item]?.id
      const have = id === undefined ? 0 : bot.inventory.count(id, null)
      return have < n ? `${item}x${n - have}` : null
    }).filter(Boolean)
    if (missing.length && !a.partial) {
      this.m.buildProgress = null
      return `「${bp.name}」を建てるには材料が足りないよ。足りない物: ${missing.join(', ')} (集めてからもう一度 build、またはコマンドモードで建てられる)`
    }

    const token = this.m.newTask('build')
    let placed = 0, skipped = []
    // 建てている間の移動: 建てる場所の地面より下は壊さない (下に潜って建て始めないように)。
    // 置き終わったブロックも、道を作るために壊さない
    const want = new Map(list.map(b => [`${origin.x + b.x},${origin.y + b.y},${origin.z + b.z}`, placement.parseState(b.block).name]))
    const beforeMoves = bot.pathfinder.movements
    const bm = new Movements(bot)
    bm.allowSprinting = true
    bm.liquidCost = 15
    bm.exclusionAreasBreak.push(b => {
      if (!b.position) return 0
      if (b.position.y < origin.y) return 100
      const w = want.get(`${b.position.x},${b.position.y},${b.position.z}`)
      return w && w === b.name ? 100 : 0
    })
    bot.pathfinder.setMovements(bm)
    try {
    for (let pass = 0; pass < 2; pass++) {
      const retry = []
      for (const b of list) {
        if (!this.m.isActive(token)) return null
        const pos = origin.offset(b.x, b.y, b.z)
        const cur = bot.blockAt(pos)
        const want = placement.parseState(b.block)
        if (placement.isAutoPart(want.name, want.props) || (cur && cur.name === b.name && placement.orientationMatches(cur, want.props) && !(want.props.type === 'double' && cur.getProperties().type !== 'double'))) { this.m.buildProgress.done++; continue }
        try {
          await this.placeAt(pos, b.block)
          placed++
          this.m.buildProgress.done++
          if (placed % 20 === 0) this.m.emitState()
        } catch (e) {
          b.err = e.message
          retry.push(b)
        }
      }
      list.length = 0
      list.push(...retry)
      if (!retry.length) break
      skipped = retry
    }
    } finally { if (this.bot === bot && bot.pathfinder.movements === bm) bot.pathfinder.setMovements(beforeMoves) }
    this.m.endTask(token)
    this.m.buildProgress = null
    for (const b of skipped.slice(0, 5)) this.m.log('error', `置けなかった: ${b.block} (${origin.x + b.x}, ${origin.y + b.y}, ${origin.z + b.z}) … ${b.err || '原因不明'}`)
    return skipped.length
      ? `「${bp.name}」を建てたよ。でも${skipped.length}ブロックは置けなかった (支えがない・届かない場所など)`
      : `「${bp.name}」が完成したよ！ (${placed}ブロック置いた)`
  }

  // 1ブロック置く (邪魔なブロックがあれば先に壊す)。
  // 状態 (例: oak_stairs[facing=east,half=top]) が書いてあれば、その向きになるように
  // 「どこを向いて・どの面を・面のどの高さで」クリックするかを計算して置く (src/placement.js)
  async placeAt(pos, blockState, opts = {}) {
    const bot = this.bot
    const prevName = ((bot.blockAt(pos) || {}).name) || 'air'
    const plan = placement.plansFor(blockState)
    if (plan.skip) return 'skip' // ドアの上半分・ベッドの頭など (下を置けば自動でできる)
    const itemName = blueprints.itemFor(plan.name)
    const item = bot.inventory.items().find(i => i.name === itemName)
    if (!item) throw new Error(`${itemName}がない`)
    let lastErr = null
    let helper = null
    for (let attempt = 0; attempt < 2; attempt++) {
      // 置く場所に別の物 (または向きの違う同じ物) があれば壊す
      const cur = bot.blockAt(pos)
      if (cur && cur.name !== 'air' && !/^(water|lava|cave_air|void_air)$/.test(cur.name) &&
          !(cur.name === plan.name && placement.orientationMatches(cur, plan.props) && !plan.twice)) {
        if (cur.name === plan.name && plan.twice && cur.getProperties().type === 'bottom') {
          // 下のハーフがもうある → 2枚目を重ねるだけ
        } else {
          await bot.pathfinder.goto(new goals.GoalNear(pos.x, pos.y, pos.z, 4))
          await bot.dig(cur)
        }
      }
      const usable = plan.plans.filter(p => {
        const ref = bot.blockAt(pos.plus(placement.DIRS[p.dir]))
        return ref && ref.boundingBox === 'block'
      })
      // 向きを作るのに必要な面がない (例: 南北向きの原木なのに、北にも南にもブロックがない)
      // → 人がやるのと同じで、仮のブロックを置いてそこをクリックし、あとで壊す
      if (!usable.length && (opts.helperDepth || 0) < 2 && !helper) {
        helper = await this.placeHelper(pos, plan, opts.helperDepth || 0)
        if (helper) { attempt--; continue }
      }
      if (!usable.length) { await this.removeHelper(helper); throw new Error('支えになるブロックがない') }
      const p = usable[Math.min(attempt, usable.length - 1)]
      const refPos = pos.plus(placement.DIRS[p.dir])
      const face = placement.DIRS[p.dir].scaled(-1) // 支えのブロックの、置く場所を向いた面
      try {
        const now = bot.blockAt(pos)
        const stackSlab = plan.twice && now && now.name === plan.name && now.getProperties().type === 'bottom'
        if (!stackSlab) {
          await bot.pathfinder.goto(new goals.GoalPlaceBlock(pos, bot.world, { range: 4, faces: [placement.DIRS[p.dir]], LOS: false }))
          await this.clickPlace(bot.blockAt(refPos), face, p, item)
        }
        if (plan.twice) { // 2枚重ねのハーフブロック: 下のハーフの上の面をもう一度クリック
          await bot.pathfinder.goto(new goals.GoalNear(pos.x, pos.y, pos.z, 3))
          await this.clickPlace(bot.blockAt(pos), new Vec3(0, 1, 0), { cursorTop: true }, item, true)
        }
        const placed = bot.blockAt(pos)
        if (placed && placed.name === plan.name && placement.orientationMatches(placed, plan.props)) { this.jrPlaced(pos, prevName); await this.removeHelper(helper); return 'ok' }
        lastErr = new Error('向きが合わなかった')
      } catch (e) { lastErr = e }
    }
    await this.removeHelper(helper)
    throw lastErr || new Error('置けなかった')
  }

  // 仮のブロックを置く。置けたらその場所を返す
  async placeHelper(pos, plan, depth = 0) {
    const bot = this.bot
    const HELPERS = ['dirt', 'cobblestone', 'netherrack', 'cobbled_deepslate', 'stone', 'andesite', 'diorite', 'granite', 'coarse_dirt', 'oak_planks', 'spruce_planks', 'birch_planks']
    // 設計図に使う材料を減らさないよう、なるべく別の物を使う (1個だけなので足りなくはなりにくい)
    const item = HELPERS.map(n => bot.inventory.items().find(i => i.name === n)).find(Boolean)
    if (!item) return null
    for (const p of plan.plans) {
      const hp = pos.plus(placement.DIRS[p.dir])
      const cur = bot.blockAt(hp)
      if (!cur || cur.name !== 'air') continue
      // 仮のブロックに支えがなければ、その下にもう1つ仮のブロックを置く (2段まで)
      try {
        await this.placeAt(hp, item.name, { helperDepth: depth + 1 })
        this.m.log('action', `向きを合わせるため、仮の${item.name}を置いた`)
        return hp
      } catch (_) {}
    }
    return null
  }

  async removeHelper(hp) {
    if (!hp || !this.bot) return
    const b = this.bot.blockAt(hp)
    if (!b || b.name === 'air') return
    try {
      await this.bot.pathfinder.goto(new goals.GoalNear(hp.x, hp.y, hp.z, 4))
      await this.bot.dig(b)
    } catch (_) {}
  }

  // 実際にクリックして置く。向きが要るときは、先に体をその方向へ向けてから、向きを変えずにクリックする
  async clickPlace(ref, face, p, item, sameBlock = false) {
    const bot = this.bot
    if (!bot.heldItem || bot.heldItem.name !== item.name) {
      const it = bot.inventory.items().find(i => i.name === item.name)
      if (!it) throw new Error(`${item.name}がない`)
      await bot.equip(it, 'hand')
    }
    // クリックする点 (支えのブロックの中の 0〜1 の位置)
    const delta = new Vec3(0.5 + face.x * 0.5, 0.5 + face.y * 0.5, 0.5 + face.z * 0.5)
    if (face.y === 0 && p.cursorY !== undefined) delta.y = p.cursorY
    if (p.cursorTop) delta.y = 1
    if (p.yaw !== undefined) {
      await bot.look(p.yaw, p.pitch ?? 0, true)
      await bot.waitForTicks(2) // サーバーに向きが届くのを待つ
    }
    const opts = { swingArm: 'right', delta, forceLook: p.yaw !== undefined ? 'ignore' : true }
    if (sameBlock) {
      // 同じマスに重ねるときは、そのマスが変わるのを待つ
      const before = ref.stateId
      await bot._genericPlace(ref, face, opts)
      for (let i = 0; i < 20; i++) { await bot.waitForTicks(1); const b = bot.blockAt(ref.position); if (b && b.stateId !== before) break }
      return
    }
    await bot._placeBlockWithOptions(ref, face, opts)
  }

  // コマンドで建てる: 横に同じブロックが続くところは /fill 1回にまとめる。
  // 松明・ドア・花など、支えが要る物は最後に置く (先に置くと壊れて落ちるため)
  async buildByCommand(bp, list, origin, opts = {}) {
    const bot = this.bot
    const token = this.m.newTask('build')
    const cmds = [] // { cmd, blocks }
    if (opts.clear) {
      // 建てる範囲を、下から1段ずつ空気にする (/fill は1回 32768 ブロックまで)
      const { x: sx, y: sy, z: sz } = bp.size
      const rows = Math.max(1, Math.floor(32768 / sx))
      for (let y = 0; y < sy; y++) {
        for (let z = 0; z < sz; z += rows) {
          const z2 = Math.min(sz, z + rows) - 1
          cmds.push({ cmd: `/fill ${origin.x} ${origin.y + y} ${origin.z + z} ${origin.x + sx - 1} ${origin.y + y} ${origin.z + z2} minecraft:air`, blocks: 0 })
        }
      }
    }
    const fragile = b => FRAGILE.test(b.name)
    const liquid = b => b.name === 'water' || b.name === 'lava'
    const groupsInOrder = [list.filter(b => !fragile(b) && !liquid(b)), list.filter(fragile), list.filter(liquid)]
    // 段ごとに、同じブロックが並んでいる長方形をできるだけ大きくまとめる
    for (const part of groupsInOrder) {
      const byY = new Map()
      for (const b of part) { if (!byY.has(b.y)) byY.set(b.y, new Map()); byY.get(b.y).set(b.x + ',' + b.z, b) }
      for (const y of [...byY.keys()].sort((p, q) => p - q)) {
        const cells = byY.get(y)
        const done = new Set()
        const sorted = [...cells.values()].sort((p, q) => p.z - q.z || p.x - q.x)
        for (const b of sorted) {
          const k0 = b.x + ',' + b.z
          if (done.has(k0)) continue
          const same = (x, z) => { const c = cells.get(x + ',' + z); return c && c.block === b.block && !done.has(x + ',' + z) }
          let w = 1
          while (same(b.x + w, b.z)) w++
          let h = 1
          grow: while (true) {
            for (let dx = 0; dx < w; dx++) if (!same(b.x + dx, b.z + h)) break grow
            h++
          }
          for (let dz = 0; dz < h; dz++) for (let dx = 0; dx < w; dx++) done.add((b.x + dx) + ',' + (b.z + dz))
          const p = origin.offset(b.x, b.y, b.z)
          const cmd = w * h === 1
            ? `/setblock ${p.x} ${p.y} ${p.z} minecraft:${b.block}`
            : `/fill ${p.x} ${p.y} ${p.z} ${p.x + w - 1} ${p.y} ${p.z + h - 1} minecraft:${b.block}`
          cmds.push({ cmd, blocks: w * h })
        }
      }
    }
    this.m.log('action', `${cmds.length}回のコマンドで建てます${opts.clear ? ' (先に範囲を空気にします)' : ''}`)
    let n = 0, sent = 0
    for (const c of cmds) {
      if (!this.m.isActive(token) || !this.bot) return null
      bot.chat(c.cmd)
      n += c.blocks
      this.m.buildProgress.done = n
      if (++sent % 20 === 0) this.m.emitState()
      await new Promise(r => setTimeout(r, 50))
    }
    this.m.endTask(token)
    this.m.buildProgress = null
    await new Promise(r => setTimeout(r, 1000))
    const step = Math.max(1, Math.floor(list.length / 40))
    const check = list.filter((_, i) => i % step === 0).slice(0, 40)
    const ok = check.filter(b => (bot.blockAt(origin.offset(b.x, b.y, b.z)) || {}).name === b.name).length
    if (ok === 0) return 'コマンドで建てようとしたけど、ブロックが置かれなかった (「チートの許可」かOP権限が必要)'
    const rate = Math.round(ok / check.length * 100)
    return `「${bp.name}」をコマンドで建てたよ！ (${list.length}ブロック・コマンド${cmds.length}回)${rate < 90 ? ` ただ、確認したら${100 - rate}%くらい置けていない所がある (ボットから遠い場所は読み込まれていないことがある)` : ''}`
  }

  // 範囲のブロックを全部壊す。ふつうは手で掘る。mode が command のときだけ /fill で消す
  async do_clear(a) {
    const box = boxOf(a)
    if (!box) return '座標が足りないよ。使い方: !clear x1 y1 z1 x2 y2 z2 (ブロックを指定するときは、続けて stone,dirt)'
    const { min, max, total } = box
    const { only, unknown } = this.blockFilter(a.blocks)
    if (unknown.length) return `「${unknown.join('」「')}」というブロックがわからないよ。まちがえて壊さないように、何もしなかったよ`
    if (a.mode !== 'command') return await this.clearByHand(min, max, total, only)
    { const hit = require('./protect').overlaps(this.bot._protectKey, min, max, require('./protect').dimOf(this.bot))
      if (hit.length) return `守る範囲「${hit.map(z => z.name).join('」「')}」と重なっているので、コマンドでは消さないよ (手で掘るなら、守る範囲だけ残して掘るよ)` }
    // ここからコマンド (/fill は1回 32768 ブロックまでなので分ける)
    if (total > CLEAR_MAX) return `範囲が広すぎるよ (${total}ブロック)。1回で消せるのは${CLEAR_MAX}ブロックまで`

    if (only && only.size > 40) return 'command で一度に指定できるのは40種類までだよ'
    const flat = this.bot.supportFeature('theFlattening')
    const cmds = only
      ? [...only].flatMap(id => fillCommands(box, `minecraft:air ${flat ? '' : '0 '}replace minecraft:${this.mc.blocks[id].name}`))
      : fillCommands(box, 'minecraft:air')
    const token = this.m.newTask('clear')
    // 元に戻せるように、今のブロックを覚えておく (読み込まれている所だけ)
    for (let y = min[1]; y <= max[1]; y++) for (let x = min[0]; x <= max[0]; x++) for (let z = min[2]; z <= max[2]; z++) {
      const b = this.bot.blockAt(new Vec3(x, y, z))
      if (b && (!only || only.has(b.type))) this.jrDug(b)
    }
    this.m.log('action', `(${min.join(', ')}) から (${max.join(', ')}) まで ${total}ブロックを消します (コマンド${cmds.length}回)`)
    for (const cmd of cmds) {
      if (!this.m.isActive(token) || !this.bot) return null
      this.bot.chat(cmd)
      await new Promise(r => setTimeout(r, 50))
    }
    await new Promise(r => setTimeout(r, 1000))
    if (!this.m.isActive(token) || !this.bot) return null
    this.m.endTask(token)

    // 消えたか、範囲の中の何か所かを見て確かめる
    const points = n => { const len = max[n] - min[n]; return [...new Set([0, 1, 2, 3].map(i => min[n] + Math.round(len * i / 3)))] }
    let seen = 0, left = 0
    for (const x of points(0)) for (const y of points(1)) for (const z of points(2)) {
      const b = this.bot.blockAt(new Vec3(x, y, z))
      if (!b) continue
      seen++
      if (only ? only.has(b.type) : !/^(air|cave_air|void_air)$/.test(b.name)) left++
    }
    if (!seen) return 'コマンドは送ったけど、範囲が遠くて確認できないよ。近くに行ってもう一度試してね'
    if (left) return 'コマンドを送ったけど、まだブロックが残っているよ (ボットのOP権限、距離、流れ込む水などを確認してね)'
    return only ? '指定したブロックを消したよ！' : `${total}ブロックの範囲を空にしたよ！`
  }

  // 水の中にいたら、まず水面まで泳いで上がり、近くの陸 (しっかりした床) へ泳いで行く
  async escapeWater(active, go, near) {
    const bot = this.bot
    const wet = p => { const b = bot.blockAt(p); return b && /^(water|bubble_column|kelp|kelp_plant|seagrass|tall_seagrass)$/.test(b.name) }
    const dry = () => new GoalDry(bot).isEnd(bot.entity.position.floored())
    if (!wet(bot.entity.position.floored()) && !wet(bot.entity.position.offset(0, 1.62, 0).floored())) return true
    if (Date.now() - (this._escapeFail || 0) < 20000) return false // さっき上がれなかったばかり
    this.m.log('action', '水の中にいるので、先に水面に上がって陸へ行くよ')
    try { bot.pathfinder.setGoal(null) } catch (_) {}
    // 近くの陸を探す (目的の場所に近い方を少し優先)
    const me = bot.entity.position.floored()
    let best = null, bestD = Infinity
    for (let dx = -24; dx <= 24; dx++) for (let dz = -24; dz <= 24; dz++) for (let dy = -2; dy <= 10; dy++) {
      const p = me.offset(dx, dy, dz)
      const d = Math.abs(dx) + Math.abs(dz) + (near ? p.distanceTo(near) * 0.3 : 0)
      if (d >= bestD) continue
      if (new GoalDry(bot).isEnd(p)) { best = p; bestD = d }
    }
    // 上へ泳ぎながら (ジャンプを押したまま)、陸の方へ進む。水面から出るときも、ジャンプで岸に上がれる
    const end = Date.now() + 15000
    let stuckSince = 0
    bot.setControlState('jump', true)
    try {
      while (active() && Date.now() < end && !dry()) {
        // 岸が高くて上がれないまま2秒たったら、あきらめる (水面に浮いたまま置く)
        if (bot.entity.isCollidedHorizontally) { stuckSince = stuckSince || Date.now(); if (Date.now() - stuckSince > 2500) break } else stuckSince = 0
        if (best) {
          const t = best.offset(0.5, 0, 0.5), p = bot.entity.position
          const surfaced = !wet(p.offset(0, 1.62, 0).floored()) || p.y >= best.y - 1.2
          await bot.look(Math.atan2(-(t.x - p.x), -(t.z - p.z)), 0, true)
          bot.setControlState('forward', surfaced && Math.hypot(t.x - p.x, t.z - p.z) > 0.3)
          bot.setControlState('sprint', false)
        }
        await pause(100)
      }
    } finally { if (this.bot === bot) { bot.setControlState('jump', false); bot.setControlState('forward', false) } }
    if (!active()) return false
    if (dry()) return true
    if (!best) this.m.log('action', '近くに上がれる陸が見つからなかったよ')
    this._escapeFail = Date.now()
    return false
  }

  // 水面に上がっている間は、次の移動を待つ
  async waitSurface() { for (let i = 0; i < 60 && this.m.surfacing; i++) await pause(150) }

  // 目的地まで歩く関数を作る。着けなければエラーになる
  walker(active) {
    const bot = this.bot
    let none = false // 道が1つもないとき、部品は「着いた」と答えるので、別に覚えておく
    const seen = r => { none = r.status === 'noPath' }
    return (goal, ms = 30000) => this.waitSurface().then(() => withTimeout((this.m.going = goal, none = false, bot.on('path_update', seen), bot.pathfinder.goto(goal)), ms, '移動に時間がかかりすぎた'))
      // 道がないのに「着いた」ことになる場合があるので、本当に着いたか確かめる (0.2 は、少し低い畑の上に立っているとき用)
      .then(() => { if (active() && !goal.isEnd(bot.entity.position.offset(0, 0.2, 0).floored())) throw new Error(none ? NO_WAY : 'たどり着けなかった') })
      .catch(e => { if (active()) try { bot.pathfinder.setGoal(null) } catch (_) {} ; throw e.name === 'NoPath' ? new Error(NO_WAY) : e })
      .finally(() => { bot.removeListener('path_update', seen); if (this.m.going === goal) this.m.going = null })
  }

  // 範囲を手で掘る: 上の段から順に、近いブロックから。範囲の外のブロックは壊さない・置かない
  // only: 壊す種類 (ブロックidの集まり)。null なら全部
  async clearByHand(min, max, total, only = null) {
    if (total > CLEAR_HAND_MAX) return `範囲が広すぎるよ (${total}マス)。手で掘るのは1回${CLEAR_HAND_MAX}マスまで。分けて頼んでね`
    const bot = this.bot
    const inside = p => p.x >= min[0] && p.x <= max[0] && p.y >= min[1] && p.y <= max[1] && p.z >= min[2] && p.z <= max[2]
    const isLiquid = b => /^(water|lava|bubble_column)$/.test(b.name)
    const isAir = b => /^(air|cave_air|void_air)$/.test(b.name)
    const SIDES = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]]
    const nearLava = p => SIDES.some(d => (bot.blockAt(p.offset(...d)) || {}).name === 'lava')
    const guard = p => require('./protect').why(bot, p)

    const token = this.m.newTask('clear')
    const active = () => this.m.isActive(token) && this.bot === bot
    const before = bot.pathfinder.movements
    const moves = new Movements(bot)
    // 今掘っている段より下は、道を作るためにも壊さない (下に潜って掘り始めないように)
    let layer = max[1]
    moves.exclusionAreasBreak.push(b => (b.position && inside(b.position) && b.position.y >= layer && (!only || only.has(b.type)) ? 0 : 100))
    moves.exclusionAreasPlace.push(b => (b.position && inside(b.position) ? 0 : 100))
    // 水の中は通りにくくする (溺れないように)
    moves.liquidCost = 15
    // 種類を指定したときは、置いた足場が残ってしまうので、覚えておいて片付ける
    const track = this.trackScaffold(['dirt', 'cobblestone'], () => !!only && bot.pathfinder.movements === moves)
    bot.pathfinder.setMovements(moves)
    const go = this.walker(active)

    let dug = 0, failsInRow = 0, blocked = false
    const skipped = new Map() // "x,y,z" -> 理由
    const tried = new Map()
    const key = p => `${p.x},${p.y},${p.z}`
    const skip = (p, why) => skipped.set(key(p), why)

    try {
      // まず範囲の近くへ行く (遠いとブロックが読み込まれていない)
      const c = [0, 1, 2].map(i => Math.max(min[i], Math.min(max[i], Math.floor(bot.entity.position.toArray()[i]))))
      const start = new goals.GoalNear(c[0], c[1], c[2], 3)
      try { await go(start, 120000) } catch (e) {
        if (!active()) return null
        // 穴の中などで行けないときは、ふだんの移動 (足場を置く・掘って進む) で向かう
        this.m.log('action', 'そのままでは行けないので、足場を置いたり掘ったりして向かいます')
        if (before) bot.pathfinder.setMovements(before)
        try { await go(start, 120000) } catch (e2) { if (!active()) return null }
        bot.pathfinder.setMovements(moves)
      }
      this.m.log('action', `(${min.join(', ')}) から (${max.join(', ')}) までを手で掘ります`)

      layer = max[1]
      // 足場に置いたブロックや落ちてきた砂が残ることがあるので、最大3周する
      for (let pass = 0; pass < 3 && !blocked; pass++) {
        const dugBefore = dug
        for (let y = max[1]; y >= min[1] && !blocked; y--) {
          layer = y
          while (active() && !blocked) {
            const me = bot.entity.position
            const feet = me.floored()
            let best = null, bestScore = Infinity
            for (let x = min[0]; x <= max[0]; x++) for (let z = min[2]; z <= max[2]; z++) {
              const p = new Vec3(x, y, z)
              if (skipped.has(key(p))) continue
              const b = bot.blockAt(p)
              if (b && (isAir(b) || isLiquid(b))) continue
              if (b && only && !only.has(b.type)) continue
              if (track.list.some(q => q.equals(p))) continue
              if (guard(p)) { skip(p, guard(p) + 'なので残した'); continue }
              // 自分の足元は最後にする
              const under = x === feet.x && z === feet.z && y < me.y ? 1000 : 0
              const score = me.distanceTo(p.offset(0.5, 0.5, 0.5)) + under
              if (score < bestScore) { bestScore = score; best = p }
            }
            if (!best) break
            this.m.step('ブロックを壊す', dug)
            // 掘る段の少し下〜上に立って掘る (深く潜らない)
            const result = await this.digOne(best, { go, active, nearLava, goal: new goals.GoalCompositeAll([new goals.GoalNear(best.x, best.y, best.z, 3), new GoalMinY(best.y - 2)]) })
            if (!active()) return null
            if (result === 'ok') {
              dug++
              failsInRow = 0
              if (dug % 16 === 0) this.m.log('action', `${dug}ブロック掘りました`)
              if (dug % 32 === 0) await this.pickUpDrops(min, max, go, active)
            } else if (result === 'refused') {
              if (++failsInRow >= 4) blocked = true
              const n = (tried.get(key(best)) || 0) + 1
              tried.set(key(best), n)
              if (n >= 2) skip(best, '掘っても元に戻る')
            } else if (result !== 'gone') skip(best, result)
          }
          if (!active()) return null
        }
        if (dug === dugBefore) break
        // 掘り進んだら届くようになった所があるかもしれないので、届かなかった分だけもう一度試す
        for (const [k, why] of skipped) if (why === '届かない') skipped.delete(k)
      }
      await this.pickUpDrops(min, max, go, active)
      if (!active()) return null
      await this.removeScaffold(track.list, moves, go, active)
      if (!active()) return null
    } finally {
      track.stop()
      if (this.bot === bot && bot.pathfinder.movements === moves) bot.pathfinder.setMovements(before)
      this.m.endTask(token)
    }

    if (blocked) return `掘ってもブロックが元に戻っちゃう。サーバーの保護エリア (スポーン地点の周りなど) かもしれないよ (${dug}ブロックは掘れた)`
    // 本当に残っている物だけ数える
    const reasons = {}
    for (const [k, why] of skipped) {
      const b = bot.blockAt(new Vec3(...k.split(',').map(Number)))
      if (!b || !isAir(b)) reasons[why] = (reasons[why] || 0) + 1
    }
    const left = Object.entries(reasons).map(([w, n]) => `${w}: ${n}`).join(', ')
    if (!dug && !left) return only ? 'その範囲には、指定したブロックがないよ' : 'その範囲には、掘るブロックがないよ'
    return left ? `${dug}ブロック掘ったよ。でも残った所もある (${left})` : `${dug}ブロック、全部手で掘ったよ！`
  }

  // 1ブロック掘る。'ok' | 'gone'(もうない) | 'refused'(サーバーが認めない) | 掘れない理由
  // goal: どこまで近づくか (省略すると、3ブロック以内)
  async digOne(pos, opts) {
    const before = this._jr && !this._jrPause && this.bot.blockAt(pos)
    const r = await this.digOneRaw(pos, opts)
    if (r === 'ok' && before && this._jr) this.jrDug(before)
    return r
  }
  jrDug(b) { if (this._jr && this._jr.dug.length < 20000 && !/^(air|cave_air|void_air|water|lava)$/.test(b.name)) this._jr.dug.push({ p: [b.position.x, b.position.y, b.position.z], s: stateText(b) }) }
  jrPlaced(pos, prev) { if (this._jr && !this._jrPause && this._jr.placed.length < 20000) { const b = this.bot.blockAt(pos); this._jr.placed.push({ p: [pos.x, pos.y, pos.z], name: b ? b.name : '', prev: prev || 'air' }) } }

  async digOneRaw(pos, { go, active, nearLava, goal, far = 4.3, floorCheck = true }) {
    const bot = this.bot
    const center = pos.offset(0.5, 0.5, 0.5)
    const eye = () => bot.entity.position.offset(0, 1.62, 0)
    // 足元の床を抜いて、深い穴や溶岩に落ちないようにする
    const unsafeFloor = () => {
      const f = bot.entity.position.floored()
      if (f.x !== pos.x || f.z !== pos.z || pos.y >= bot.entity.position.y) return false
      for (let d = 1; d <= 4; d++) {
        const b = bot.blockAt(pos.offset(0, -d, 0))
        if (!b || b.name === 'lava') return true
        if (b.boundingBox === 'block' || b.name === 'water') return false
      }
      return true
    }
    if (nearLava(pos)) return '溶岩のとなりで危ない'
    const guard = require('./protect').why(bot, pos)
    if (guard) return guard + 'なので残した'
    if (!bot.blockAt(pos) || eye().distanceTo(center) > far) {
      try { await go(goal || new goals.GoalNear(pos.x, pos.y, pos.z, 3)) } catch (_) { if (!active()) return 'gone' }
    }
    if (floorCheck && unsafeFloor()) {
      // となりの、掘るブロックの真上ではない所へどく
      try { await go(new goals.GoalCompositeAll([new goals.GoalNear(pos.x, pos.y + 1, pos.z, 3), new goals.GoalInvert(new goals.GoalNear(pos.x, pos.y + 1, pos.z, 0))]), 10000) } catch (_) { if (!active()) return 'gone' }
      if (unsafeFloor()) return '足元が深くて危ない'
    }
    const block = bot.blockAt(pos)
    if (!block) return '遠くて見えない'
    if (/^(air|cave_air|void_air|water|lava|bubble_column)$/.test(block.name)) return 'gone'
    if (eye().distanceTo(center) > 5) return '届かない'
    if (!block.diggable || block.hardness === null || block.hardness < 0) return '壊せないブロック'

    // 素手より速く掘れる道具があれば持つ
    const tool = this.pickTool(block)
    try {
      if (tool && (!bot.heldItem || bot.heldItem.type !== tool.type)) await bot.equip(tool, 'hand')
      if (!active()) return 'gone'
      // 落ちている最中に掘ると5倍遅いので、着地を待つ
      for (let i = 0; i < 20 && !bot.entity.onGround && active(); i++) await new Promise(r => setTimeout(r, 50))
      if (!active()) return 'gone'
      const ms = bot.digTime(block)
      if (ms > this.digLimit()) return '今の道具では硬すぎる'
      // 前にゆっくり掘ってうまくいったサーバーでは、はじめからその速さで掘る
      if ((this.m.digFactor || 1) > 1 && ms > 0) {
        const r = await this.digSlow(block, ms * this.m.digFactor, active)
        if (r !== 'refused') return r
      } else {
        await withTimeout(bot.dig(block, true), ms + 5000, '掘るのに時間がかかりすぎた')
      }
    } catch (e) {
      if (!active()) return 'gone'
      try { bot.stopDigging() } catch (_) {}
      this.digNote('掘る途中で止まった: ' + (e && e.message))
      await new Promise(r => setTimeout(r, 250))
    }
    // サーバーに取り消されると、元のブロックに戻る
    await new Promise(r => setTimeout(r, 150))
    if (!active()) return 'gone'
    const now = bot.blockAt(pos)
    const back = now && now.type === block.type && !/sand$|gravel$|concrete_powder$/.test(now.name)
    if (!back) return 'ok'
    // 断られたら、ゆっくり掘り直す (サーバーが重いときや、持っている道具がずれているとき)
    const base = Math.max(bot.digTime(block), 50)
    const hand = (() => { try { return block.digTime(null, false, false, false, [], bot.entity.effects) } catch (_) { return base * 3 } })()
    for (const f of [1.7, Math.max(2.5, hand * 1.2 / base)]) {
      if (!active() || base * f > Math.max(this.digLimit(), 20000)) break
      const r = await this.digSlow(block, base * f, active)
      if (r === 'ok') {
        if (f > (this.m.digFactor || 1)) {
          this.m.digFactor = Math.min(f, 8)
          this.m.log('system', `サーバーに断られたので、ゆっくり掘るようにしたよ (${f.toFixed(1)}倍)。サーバーが重いか、持っている道具がずれているのかも`)
        }
        return 'ok'
      }
      if (r !== 'refused') return r
    }
    this.digNote(`${block.name} を掘っても元に戻る (道具: ${bot.heldItem ? bot.heldItem.name : '素手'}, ${Math.round(base)}ミリ秒)`)
    return 'refused'
  }

  // 同じ理由は1回だけ画面に出す (なぜ掘れないかを調べやすくする)
  digNote(text) {
    this._digNotes = this._digNotes || new Set()
    if (this._digNotes.has(text) || this._digNotes.size > 20) return
    this._digNotes.add(text)
    this.m.log('system', '掘れなかった理由: ' + text)
  }

  // 決めた時間だけ叩いてから「掘り終わった」と送り、サーバーが本当に壊したかを確かめる
  async digSlow(block, ms, active) {
    const bot = this.bot
    const pos = block.position
    try { await bot.lookAt(pos.offset(0.5, 0.5, 0.5), true) } catch (_) {}
    if (!active()) return 'gone'
    try { bot.stopDigging() } catch (_) {}
    const seq = () => (typeof bot._nextSequence === 'function' ? bot._nextSequence() : 0)
    const broken = () => { const b = bot.blockAt(pos); return !b || b.type !== block.type }
    bot._client.write('block_dig', { status: 0, location: pos, face: 1, sequence: seq() })
    const end = Date.now() + ms
    while (Date.now() < end) {
      if (!active()) { bot._client.write('block_dig', { status: 1, location: pos, face: 1, sequence: 0 }); return 'gone' }
      bot.swingArm()
      await new Promise(r => setTimeout(r, Math.min(300, Math.max(10, end - Date.now()))))
    }
    bot._client.write('block_dig', { status: 2, location: pos, face: 1, sequence: seq() })
    // サーバーからの返事を待つ (ここでは自分で空気にしない)
    for (let i = 0; i < 15; i++) {
      await new Promise(r => setTimeout(r, 100))
      if (broken()) return 'ok'
    }
    return 'refused'
  }

  // 範囲の近くに落ちているアイテムを拾う
  async pickUpDrops(min, max, go, active) {
    const bot = this.bot
    const seen = new Set()
    for (let i = 0; i < 24 && active(); i++) {
      if (bot.inventory.emptySlotCount() === 0) return
      const near = p => [p.x, p.y, p.z].every((v, n) => v >= min[n] - 3 && v <= max[n] + 4)
      const item = bot.nearestEntity(e => e.name === 'item' && !seen.has(e.id) && near(e.position))
      if (!item) return
      seen.add(item.id)
      const p = item.position.floored()
      try { await go(new goals.GoalNear(p.x, p.y, p.z, 0), 6000) } catch (_) {}
    }
  }

  // ---------- 畑 ----------
  // 育った作物を収穫して、同じ種を植え直す。種があれば空いている畑にも植える
  async do_farm(a) {
    const bot = this.bot
    const token = this.m.newTask('farm')
    const active = () => this.m.isActive(token) && this.bot === bot
    const before = bot.pathfinder.movements
    // ブロックを壊さず、畑を踏み荒らさないように、ジャンプで飛びこえたり走ったりしない
    const setup = moves => { moves.allowParkour = false; moves.allowSprinting = false; moves.liquidCost = 20; return moves }
    const moves = setup(new DoorMoves(bot))
    moves.canDig = false
    moves.allow1by1towers = false
    moves.scafoldingBlocks = []
    // それでは行けないとき: 土を積んだり、自然の土や葉っぱを掘ったりしてよい。柵・畑・作物・水のとなりはさわらない
    const rough = setup(new DoorMoves(bot))
    const natural = b => /^(dirt|coarse_dirt|grass_block|podzol|stone|andesite|diorite|granite|deepslate|sand|gravel|snow|cobblestone)$|leaves$/.test(b.name)
    const nearFarm = p => { for (let x = -1; x <= 1; x++) for (let y = -1; y <= 1; y++) for (let z = -1; z <= 1; z++) { const n = (bot.blockAt(p.offset(x, y, z)) || {}).name; if (n === 'farmland' || CROPS[n] || n === 'water') return true } return false }
    rough.exclusionAreasBreak.push(b => (b.position && natural(b) && !nearFarm(b.position) ? 0 : 100))
    rough.exclusionAreasPlace.push(b => { const n = b.position && (bot.blockAt(b.position.offset(0, -1, 0)) || {}).name; return CROPS[b.name] || n === 'farmland' ? 100 : 0 })
    const track = this.trackScaffold(['dirt', 'cobblestone'], () => bot.pathfinder.movements === rough)
    bot.pathfinder.setMovements(moves)
    const keeper = doorKeeper(bot, active)
    const walk = this.walker(active)
    let roughFails = 0
    const go = async (goal, ms) => {
      try { return await walk(goal, ms) } catch (e) {
        if (!active() || roughFails >= 2 || !(goal instanceof goals.GoalNear) || goal.rangeSq < 4) throw e
        this.m.log('action', `畑へ${e.message}ので、土を積んだりして向かいます`)
        bot.pathfinder.setMovements(rough)
        try { await walk(goal, 40000); roughFails = 0 } catch (e2) { roughFails++; throw e } finally { if (this.bot === bot && bot.pathfinder.movements === rough) bot.pathfinder.setMovements(moves) }
      }
    }
    const sum = { cut: 0, planted: 0 }
    try {
      while (active()) {
        const r = await this.farmOnce(go, active)
        if (!active()) return null
        sum.cut += r.cut
        sum.planted += r.planted
        if (!a.loop) {
          if (!r.farm) return '近くに畑が見つからないよ (32マス以内)'
          const at = p => `(${p.x}, ${p.y}, ${p.z})`
          if (!r.cut && !r.planted && r.denied) return `作物を壊せなかったよ (${r.denied}か所。例: ${at(r.where)})。サーバーに断られている: ワールドの初期スポーンの近くか、保護エリアかも。${bot.username} をOPにするか、server.properties の spawn-protection を 0 にしてみてね`
          if (!r.cut && !r.planted && r.missed) return `作物に近づけなかったよ (${r.missed}か所。例: ${at(r.where)})。${r.why}。ボットは今 ${at(bot.entity.position.floored())} にいるよ` + this.farmHint(r.where)
          if (!r.cut && !r.planted) return 'まだ育った作物がないよ。もう少し待ってね'
          return `作物を${r.cut}個収穫して、${r.planted}か所に植えたよ！${r.missed ? ` (近づけなかった所: ${r.missed})` : ''}`
        }
        if (r.cut || r.planted) this.m.log('action', `畑: 収穫${r.cut}・植えた${r.planted} (合計 収穫${sum.cut})`)
        // 次に育つまで待つ (止められたらすぐ終わる)
        for (let i = 0; i < 60 && active(); i++) await pause(500)
      }
      return null
    } finally {
      track.stop()
      setTimeout(() => keeper.stop(), 1500)
      if (track.list.length) this.m.log('action', `仮の足場が${track.list.length}個残っています: ${track.list.slice(0, 5).map(p => `(${p.x}, ${p.y}, ${p.z})`).join(' ')}`)
      if (this.bot === bot && [moves, rough].includes(bot.pathfinder.movements)) bot.pathfinder.setMovements(before)
      this.m.endTask(token)
    }
  }
  // 行けないときの手がかり: 畑の近くにある、通れない物
  farmHint(pos) {
    const n = new Set(this.bot.findBlocks({ point: pos, matching: b => /_fence$|_wall$|iron_door|trapdoor$/.test(b.name), maxDistance: 10, count: 200 }).map(p => this.bot.blockAt(p).name))
    const gate = this.bot.findBlocks({ point: pos, matching: b => DOOR.test(b.name), maxDistance: 12, count: 1 }).length
    return n.size ? `。畑の近くに ${[...n].slice(0, 3).join('・')} がある${gate ? '' : ' (開けられる扉は見つからない)'}` : ''
  }

  async farmOnce(go, active) {
    const bot = this.bot
    const ids = Object.keys(CROPS).map(n => this.mc.blocksByName[n]?.id).filter(id => id !== undefined)
    const soils = ['farmland', 'soul_sand'].map(n => this.mc.blocksByName[n]?.id).filter(id => id !== undefined)
    const key = p => `${p.x},${p.y},${p.z}`
    const all = bot.findBlocks({ matching: ids, maxDistance: 32, count: 2000 })
    const ripe = all.filter(p => { const b = bot.blockAt(p); return b && CROPS[b.name] && cropAge(b) >= CROPS[b.name].age })
    const out = { farm: all.length > 0, cut: 0, planted: 0, missed: 0, denied: 0, where: null, why: '' }
    let inRow = 0 // 続けて行けなかった数
    const want = new Map() // 植える場所 -> 種の名前
    let sinceMove = 0

    // 近い順に収穫する
    const rest = new Map(ripe.map(p => [key(p), p]))
    while (rest.size && active()) {
      await this.waitFight(active)
      const me = bot.entity.position
      const pos = [...rest.values()].reduce((x, y) => me.distanceTo(y) < me.distanceTo(x) ? y : x)
      rest.delete(key(pos))
      const block = bot.blockAt(pos)
      const crop = block && CROPS[block.name]
      if (!crop || cropAge(block) < crop.age) continue
      this.m.step('収穫する', out.cut)
      try {
        if (me.distanceTo(pos.offset(0.5, 0, 0.5)) > 3) await go(new goals.GoalNear(pos.x, pos.y, pos.z, 2), 20000)
        if (!active()) return out
        let err = null
        try { await withTimeout(bot.dig(bot.blockAt(pos), true), 5000, '収穫できなかった') } catch (e) { err = e }
        if (!active()) return out
        await pause(120) // 断られると、すぐ元に戻る
        const now = bot.blockAt(pos)
        if (now && CROPS[now.name] && cropAge(now) >= crop.age) {
          out.denied++; out.where = pos
          if (out.denied >= 4 && !out.cut) return out // 全部ためしても同じなので、やめる
          throw err || new Error('壊したのに元に戻る')
        }
        inRow = 0
        out.cut++
        want.set(key(pos), crop.seed)
        // 種を持っていれば、その場で植え直す
        if (await this.plantAt(pos, crop.seed, go, active)) { out.planted++; want.delete(key(pos)) }
      } catch (e) {
        if (!active()) return out
        if (!out.denied) { out.missed++; out.where = pos; out.why = e.message; if (++inRow >= 8 && !out.cut) { out.missed += rest.size; return out } }
        if (out.missed + out.denied <= 3) this.m.log('action', `収穫できなかった所: (${pos.x}, ${pos.y}, ${pos.z}) … ${e.message}`)
      }
      if (++sinceMove % 24 === 0) await this.pickUpAround(ripe, go, active)
    }
    if (!active()) return out
    if (out.cut) { await pause(600); await this.pickUpAround(ripe, go, active) }

    // 空いている畑。種は、すぐ近くで育てている作物に合わせる
    for (const s of bot.findBlocks({ matching: soils, maxDistance: 32, count: 2000 })) {
      const p = s.offset(0, 1, 0)
      const soil = bot.blockAt(s), up = bot.blockAt(p)
      if (!soil || !up || up.name !== 'air') continue
      if (soil.name === 'farmland') out.farm = true
      if (want.has(key(p))) continue
      const near = all.filter(c => c.distanceTo(p) <= 3).map(c => bot.blockAt(c)).filter(b => b && CROPS[b.name]).map(b => CROPS[b.name].seed)
      // ソウルサンドは、ネザーウォートのとなりだけ (ふつうの床には植えない)
      if (soil.name === 'soul_sand') { if (near.includes('nether_wart')) want.set(key(p), 'nether_wart'); continue }
      const seeds = Object.values(CROPS).map(c => c.seed).filter(n => n !== 'nether_wart')
      const has = n => bot.inventory.items().some(i => i.name === n)
      const seed = near.find(n => n !== 'nether_wart' && has(n)) || seeds.find(has)
      if (seed) want.set(key(p), seed)
    }
    const todo = [...want].map(([k, seed]) => ({ pos: new Vec3(...k.split(',').map(Number)), seed }))
    while (todo.length && active()) {
      await this.waitFight(active)
      const me = bot.entity.position
      let n = 0
      todo.forEach((t, i) => { if (me.distanceTo(t.pos) < me.distanceTo(todo[n].pos)) n = i })
      const [t] = todo.splice(n, 1)
      if (await this.plantAt(t.pos, t.seed, go, active)) out.planted++
    }
    return out
  }

  // 1か所に植える。種がない・近づけないときは false
  async plantAt(pos, seedName, go, active) {
    const bot = this.bot
    const find = () => bot.inventory.items().find(i => i.name === seedName)
    if (!find()) return false
    try {
      if (bot.entity.position.distanceTo(pos.offset(0.5, 0, 0.5)) > 3.5) await go(new goals.GoalNear(pos.x, pos.y, pos.z, 2), 20000)
      const soil = bot.blockAt(pos.offset(0, -1, 0))
      const seed = find()
      if (!active() || !seed || !soil || !/^(farmland|soul_sand)$/.test(soil.name)) return false
      if (!bot.heldItem || bot.heldItem.name !== seedName) await bot.equip(seed, 'hand')
      await bot.placeBlock(soil, new Vec3(0, 1, 0))
    } catch (_) {}
    const now = active() && bot.blockAt(pos)
    return !!(now && CROPS[now.name])
  }

  async pickUpAround(list, go, active) {
    if (!list.length) return
    const r = f => [Math[f](...list.map(p => p.x)), Math[f](...list.map(p => p.y)), Math[f](...list.map(p => p.z))]
    await this.pickUpDrops(r('min'), r('max'), go, active)
  }

  // ---------- アイテム回収 ----------
  // まわりに落ちているアイテムを拾いに行く。range: 探す距離 (初期16、最大48)。names: 拾う種類 (なければ全部)
  async do_pickup(a) {
    const bot = this.bot
    const range = Math.max(3, Math.min(48, parseInt(a.range) || 16))
    const want = (a.items || []).map(n => String(n).toLowerCase()).filter(Boolean)
    const nameOf = e => { try { const it = e.getDroppedItem && e.getDroppedItem(); return it ? it.name : '' } catch (_) { return '' } }
    const match = n => !want.length || want.some(w => n === w || (w === 'log' && /_(log|stem)$/.test(n)) || (w.length > 2 && n.includes(w)))
    const center = bot.entity.position.clone()
    const isTarget = e => e.name === 'item' && e.position.distanceTo(center) <= range && Math.abs(e.position.y - center.y) < 12 && match(nameOf(e))
    if (!bot.nearestEntity(isTarget)) return `${range}マス以内に${want.length ? want.join(',') + 'は' : '拾える物は'}落ちていないよ`
    const token = this.m.newTask('pickup')
    const active = () => this.m.isActive(token) && this.bot === bot
    const before = bot.pathfinder.movements
    const moves = new DoorMoves(bot)
    moves.canDig = false
    moves.allow1by1towers = false
    moves.scafoldingBlocks = []
    moves.liquidCost = 10
    bot.pathfinder.setMovements(moves)
    const go = this.walker(active)
    const count = () => { const c = {}; for (const i of bot.inventory.items()) c[i.name] = (c[i.name] || 0) + i.count; return c }
    const start = count()
    const failed = new Set()
    let why = ''
    try {
      for (let i = 0; i < 200 && active(); i++) {
        await this.waitFight(active)
        if (!active()) return null
        if (bot.inventory.emptySlotCount() === 0 && !bot.nearestEntity(e => isTarget(e) && bot.inventory.items().some(it => it.name === nameOf(e) && it.count < it.stackSize))) { why = '持ち物がいっぱい'; break }
        const item = bot.nearestEntity(e => isTarget(e) && !failed.has(e.id))
        if (!item) break
        this.m.step('アイテムを拾う', i + 1)
        const p = item.position
        try { await go(new goals.GoalNear(p.x, p.y, p.z, 0.8), 15000) } catch (_) { if (!active()) return null }
        // 拾えるまで少し待つ (足元に来てから拾われるまでに少し時間がかかる)
        for (let w = 0; w < 6 && active() && bot.entities[item.id]; w++) await pause(100)
        if (bot.entities[item.id]) failed.add(item.id)
      }
      if (!active()) return null
    } finally {
      if (this.bot === bot && bot.pathfinder.movements === moves) bot.pathfinder.setMovements(before)
      this.m.endTask(token)
    }
    const after = count()
    const got = Object.keys(after).map(n => [n, after[n] - (start[n] || 0)]).filter(([, d]) => d > 0)
    const total = got.reduce((t, [, d]) => t + d, 0)
    const list = got.slice(0, 6).map(([n, d]) => `${n}×${d}`).join(', ')
    const left = failed.size ? ` (届かなかった物が${failed.size}つ)` : ''
    if (!total) return `アイテムを拾えなかったよ${why ? ` (${why})` : ''}${left}`
    return `${total}個拾ったよ: ${list}${got.length > 6 ? ' など' : ''}${why ? ` (${why})` : ''}${left}`
  }

  // 近づいてきた敵と戦っている間は待つ
  async waitFight(active) {
    for (let i = 0; i < 120 && active() && this.bot.pvp && this.bot.pvp.target; i++) await pause(500)
  }

  // ---------- 釣り ----------
  async do_fish(a) {
    const bot = this.bot
    const rod = () => bot.inventory.items().find(i => i.name === 'fishing_rod')
    if (!rod()) return '釣りざおがないよ。渡してくれるか、棒3本と糸2本でクラフトしてね'
    const max = a.loop ? Infinity : Math.max(1, Math.min(256, parseInt(a.count) || 10))
    const token = this.m.newTask('fish')
    const active = () => this.m.isActive(token) && this.bot === bot
    const before = bot.pathfinder.movements
    const moves = new DoorMoves(bot)
    moves.canDig = false
    moves.allow1by1towers = false
    moves.scafoldingBlocks = []
    moves.liquidCost = 20
    bot.pathfinder.setMovements(moves)
    const go = this.walker(active), keeper = doorKeeper(bot, active)
    const bobber = () => bot.nearestEntity(e => /^fishing_(bobber|float|hook)$/i.test(e.name || '') && e.position.distanceTo(bot.entity.position) < 12)
    const count = () => { const c = {}; for (const i of bot.inventory.items()) if (i.name !== 'fishing_rod') c[i.name] = (c[i.name] || 0) + i.count; return c }
    const caught = {}
    let casts = 0, misses = 0, why = ''
    let out = false // 糸を垂らしているか
    const reel = () => { if (out && this.bot === bot && bot.heldItem && bot.heldItem.name === 'fishing_rod') bot.activateItem(); out = false }

    try {
      const spots = this.fishingSpots()
      if (!spots.length) return '近くに釣りができる水辺が見つからないよ (24マス以内・3×3マス以上の水)'
      let spot = null
      const next = async () => {
        while (spots.length && active()) {
          const s = spots.shift()
          try { await go(new goals.GoalBlock(s.stand.x, s.stand.y, s.stand.z), 40000); spot = s; return true } catch (_) {}
        }
        return false
      }
      this.m.step('釣り場へ向かう', 0, max === Infinity ? 0 : max)
      if (!await next()) return active() ? '水辺まで行けなかったよ' : null
      this.m.log('action', `釣りを始めます (${max === Infinity ? '止めるまで' : max + '回'})`)

      while (casts < max && active()) {
        await this.waitFight(active)
        while (this.m.eating && active()) await pause(300)
        if (!active()) return null
        const r = rod()
        if (!r) { why = '釣りざおがこわれた'; break }
        if (bot.inventory.emptySlotCount() === 0) { why = '持ち物がいっぱい'; break }
        // 戦ったり押されたりして場所がずれたら戻る
        if (bot.entity.position.distanceTo(spot.stand.offset(0.5, 0, 0.5)) > 1.2) {
          try { await go(new goals.GoalBlock(spot.stand.x, spot.stand.y, spot.stand.z), 20000) } catch (_) { if (!active()) return null; if (!await next()) { why = '釣り場に戻れなかった'; break } }
        }
        const had = count()
        this.m.step(misses ? `釣りをやり直す (${misses}回失敗)` : '釣れるのを待つ', casts, max === Infinity ? 0 : max)
        try {
          if (!bot.heldItem || bot.heldItem.name !== 'fishing_rod') await bot.equip(r, 'hand')
          await bot.lookAt(spot.water.offset(0.5, 0.9, 0.5), true)
          await pause(300)
          if (!active()) return null
          out = true
          const bite = bot.fish()
          bite.catch(() => {})
          // うきが水に落ちたか確かめる
          await Promise.race([bite, pause(2500)])
          const b = bobber()
          if (b && active()) {
            const at = bot.blockAt(b.position), under = bot.blockAt(b.position.offset(0, -0.6, 0))
            if (![at, under].some(x => x && /water|bubble_column/.test(x.name))) throw new Error('うきが水に入らなかった')
          }
          // 止められたらすぐやめる
          let done = false
          bite.then(() => { done = true }, () => { done = true })
          for (let i = 0; i < 260 && !done && active(); i++) await pause(250)
          if (!active()) return null
          if (!done) throw new Error('なかなか釣れない')
          await bite
          out = false // 釣れたときは、もう引き上げている
          casts++
          misses = 0
          await pause(1200) // 釣れた物が飛んでくるのを待つ
          if (!active()) return null
          const now = count()
          for (const [n, c] of Object.entries(now)) if (c > (had[n] || 0)) caught[n] = (caught[n] || 0) + c - (had[n] || 0)
          if (casts % 5 === 0) this.m.log('action', `${casts}回釣りました`)
        } catch (e) {
          if (!active()) return null
          reel()
          this.m.log('action', `釣りをやり直します (${e.message})`)
          await pause(800)
          if (++misses % 3 === 0 && !await next()) { why = 'ここではうまく釣れない'; break }
          if (misses >= 9) { why = 'うまく釣れない'; break }
        }
      }
      if (!active()) return null
      const got = Object.entries(caught).map(([n, c]) => `${n}x${c}`).join(', ')
      if (!casts) return `釣れなかったよ${why ? ` (${why})` : ''}`
      return `${casts}回釣ったよ！${got ? ` 釣れた物: ${got}` : ''}${why ? ` (${why}からやめたよ)` : ''}`
    } finally {
      keeper.stop()
      try { reel() } catch (_) {}
      if (this.bot === bot && bot.pathfinder.movements === moves) bot.pathfinder.setMovements(before)
      this.m.endTask(token)
    }
  }

  // 釣り場をさがす: まわり3×3マスが水の所と、そこへ糸を投げられる岸
  fishingSpots() {
    const bot = this.bot
    const id = this.mc.blocksByName.water?.id
    if (id === undefined) return []
    const name = (p, x, y, z) => (bot.blockAt(p.offset(x, y, z)) || {}).name
    const air = n => /^(air|cave_air)$/.test(n || '')
    const waters = bot.findBlocks({ matching: id, maxDistance: 24, count: 3000 }).filter(p => {
      for (let x = -1; x <= 1; x++) for (let z = -1; z <= 1; z++) if (name(p, x, 0, z) !== 'water' || !air(name(p, x, 1, z)) || !air(name(p, x, 2, z))) return false
      return true
    })
    const best = new Map()
    for (const w of waters.slice(0, 400)) {
      for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        for (let d = 2; d <= 4; d++) {
          for (const dy of [1, 0, 2]) { // 足の高さ
            const stand = w.offset(dx * d, dy, dz * d)
            const floor = bot.blockAt(stand.offset(0, -1, 0))
            if (!floor || floor.boundingBox !== 'block' || floor.name === 'farmland') continue
            if (!air(name(stand, 0, 0, 0)) || !air(name(stand, 0, 1, 0))) continue
            // 間に壁がないか
            let clear = true
            for (let i = 1; i < d; i++) for (let h = 0; h <= 1; h++) if (!air(name(stand, -dx * i, h, -dz * i)) && name(stand, -dx * i, h, -dz * i) !== 'water') clear = false
            if (!clear) continue
            const k = `${stand.x},${stand.y},${stand.z}`
            const score = bot.entity.position.distanceTo(stand) + Math.abs(d - 3)
            if (!best.has(k) || best.get(k).score > score) best.set(k, { stand, water: w, score })
          }
        }
      }
    }
    return [...best.values()].sort((p, q) => p.score - q.score).slice(0, 12)
  }

  // ---------- ブロックを置く ----------
  // 名前から、置くアイテムを決める
  findPlaceItem(name) {
    let n = String(name || '').toLowerCase().replace(/^minecraft:/, '').replace(/\[.*$/, '').trim()
    if (!n) return null
    n = JA[n] || n
    const placeable = i => this.mc.blocksByName[i] || i === 'redstone' || i === 'string'
    if (this.mc.itemsByName[n] && placeable(n)) return n
    // 「planks」のような途中までの名前なら、持っている物から選ぶ
    const it = this.bot.inventory.items().find(i => i.name.includes(n) && placeable(i.name))
    return it ? it.name : null
  }

  countItem(name) { return this.bot.inventory.items().filter(i => i.name === name).reduce((n, i) => n + i.count, 0) }

  // 1ブロックを手で置く。'ok' か、置けない理由を返す
  // floorOnly: 床の上にだけ置く (松明など)
  async putBlock(pos, itemName, { go, active, floorOnly = false, meta }) {
    const bot = this.bot
    const center = pos.offset(0.5, 0.5, 0.5)
    const eye = () => bot.entity.position.offset(0, 1.62, 0)
    // 苗木などは体と重なっても置けるが、上からどいたほうが確実
    const solidItem = floorOnly || (this.mc.blocksByName[itemName] || {}).boundingBox !== 'empty'
    // 自分の体が、置く場所に重なっているか
    const inWay = () => {
      const p = bot.entity.position
      return solidItem && p.x > pos.x - 0.3 && p.x < pos.x + 1.3 && p.z > pos.z - 0.3 && p.z < pos.z + 1.3 && p.y < pos.y + 1 - 0.01 && p.y + 1.8 > pos.y
    }
    const near = r => new goals.GoalNear(pos.x, pos.y, pos.z, r)
    const not = g => new goals.GoalInvert(g)
    // 水の近くに置くときは、水の中ではなく床の上に立って置く (溺れないように)
    const WET = /^(water|bubble_column|kelp|kelp_plant|seagrass|tall_seagrass)$/
    const wetAround = [[0, 0, 0], [1, 0, 0], [-1, 0, 0], [0, 0, 1], [0, 0, -1], [0, 1, 0], [0, -1, 0]].some(d => { const b = bot.blockAt(pos.offset(...d)); return b && WET.test(b.name) })
    const dryNow = () => new GoalDry(bot).isEnd(bot.entity.position.floored())
    let floating = false
    if (!bot.blockAt(pos) || eye().distanceTo(center) > 4.3 || inWay() || (wetAround && !dryNow())) {
      const block = p => new goals.GoalBlock(p.x, p.y, p.z)
      let tries = solidItem
        ? [new goals.GoalCompositeAll([near(3), not(near(1))]), new goals.GoalCompositeAll([near(3), not(block(pos)), not(block(pos.offset(0, -1, 0)))])]
        : [near(3)]
      if (wetAround) tries = tries.map(g => new goals.GoalCompositeAll([g, new GoalDry(bot)]))
      let there = false
      for (const g of tries) {
        try { await go(g); there = true; break } catch (_) { if (!active()) return '中断' }
      }
      if (!there && wetAround && await this.escapeWater(active, go, pos)) {
        for (const g of tries) { try { await go(g); there = true; break } catch (_) { if (!active()) return '中断' } }
      }
      // 陸に上がれないときは、水面に浮いて (顔は水の上に出して) 届く所に置く。置いたブロックが足場になる
      if (!there && wetAround) {
        const headWet = () => { const h = bot.blockAt(bot.entity.position.offset(0, 1.62, 0).floored()); return h && WET.test(h.name) }
        if (eye().distanceTo(center) > 4.5) return '水の中で、立てる所がない'
        floating = true
        bot.setControlState('jump', true)
        for (let i = 0; i < 20 && headWet() && active(); i++) await pause(100)
        if (headWet()) { bot.setControlState('jump', false); return '水の中で、立てる所がない' }
      }
      if (!there && !floating && eye().distanceTo(center) > 5) return '届かない'
    }
    const quit = r => { if (floating && this.bot === bot) bot.setControlState('jump', false); return r }
    const cur = bot.blockAt(pos)
    if (!cur) return quit('遠くて見えない')
    if (!REPLACEABLE.test(cur.name)) return quit('もうブロックがある')
    if (inWay()) return quit('ボットがどけない')

    // どのブロックにくっつけて置くか。開いたりする物は、なるべく避ける
    const sides = [[0, -1, 0], [1, 0, 0], [-1, 0, 0], [0, 0, 1], [0, 0, -1], [0, 1, 0]].slice(0, floorOnly ? 1 : 6)
      .map(d => ({ d: new Vec3(...d), b: bot.blockAt(pos.offset(...d)) }))
      .filter(x => x.b && x.b.boundingBox === 'block')
      .sort((p, q) => CLICKABLE.test(p.b.name) - CLICKABLE.test(q.b.name))
    if (!sides.length) return quit('支えになるブロックがない')
    const item = bot.inventory.items().find(i => i.name === itemName && (meta === undefined || i.metadata === meta))
    if (!item) return quit('ブロックが足りない')
    const { d, b } = sides[0]
    const sneak = CLICKABLE.test(b.name)
    try {
      if (!bot.heldItem || bot.heldItem.name !== itemName || (meta !== undefined && bot.heldItem.metadata !== meta)) await bot.equip(item, 'hand')
      if (!active()) return '中断'
      if (sneak) { bot.setControlState('sneak', true); await pause(100) }
      await withTimeout(bot.placeBlock(b, d.scaled(-1)), 6000, '置けなかった')
    } catch (_) {
      if (!active()) return '中断'
    } finally {
      if (sneak && this.bot === bot) bot.setControlState('sneak', false)
      if (floating && this.bot === bot) bot.setControlState('jump', false)
    }
    const now = bot.blockAt(pos)
    if (now && !REPLACEABLE.test(now.name)) { this.jrPlaced(pos, cur.name === 'water' ? 'water' : 'air'); return 'ok' }
    return 'サーバーに断られた'
  }

  // 範囲の空いている所を、ブロックで埋める
  async do_fill(a) {
    const bot = this.bot
    const box = boxOf(a)
    if (!box || !a.block) return '使い方: !fill x1 y1 z1 x2 y2 z2 ブロック (例: !fill 5 63 111 15 63 122 stone)'
    const { min, max, total } = box
    const name = this.findPlaceItem(a.block)
    if (!name) return `「${a.block}」というブロックがわからないよ。英語の名前で書いてね (例: stone, oak_planks)`
    if (a.mode === 'command') return await this.fillByCommand(box, name)
    if (total > CLEAR_HAND_MAX) return `範囲が広すぎるよ (${total}マス)。手で置くのは1回${CLEAR_HAND_MAX}マスまで。分けて頼んでね`

    // 埋める前に、いくつ要るか数える。足りなければ言って、集められる物は集めてくる
    {
      let want = 0
      for (let y = min[1]; y <= max[1]; y++) for (let x = min[0]; x <= max[0]; x++) for (let z = min[2]; z <= max[2]; z++) {
        const b = bot.blockAt(new Vec3(x, y, z))
        if (!b || REPLACEABLE.test(b.name)) want++
      }
      const have = this.countItem(name)
      if (want && have < want) {
        const src = GATHER[name]
        this.m.log('action', `${name}が${want}個要るけど、${have}個しか持っていないよ (あと${want - have}個)` + (src ? `。先に${src}を掘って集めてくるね` : ''))
        if (src) {
          for (let left = want - have, round = 0; left > 0 && round < 8; round++) {
            const before = this.countItem(name)
            this._jrPause = true // 集めるために掘った物は、元に戻す物に入れない
            let r
            try { r = await this.do_collect({ block: src, count: Math.min(64, left) }) } finally { this._jrPause = false }
            if (r === null) return null // 止められた
            const got = this.countItem(name) - before
            if (got <= 0) { this.m.log('action', `${src}を集められなかったよ (${r})。持っている分だけ埋めるね`); break }
            left -= got
          }
        }
      }
      if (!this.countItem(name)) return `${name}を持っていないよ。先に渡してね${want ? ` (${want}個要る)` : ''}`
    }

    const token = this.m.newTask('fill')
    const active = () => this.m.isActive(token) && this.bot === bot
    const inside = p => p.x >= min[0] && p.x <= max[0] && p.y >= min[1] && p.y <= max[1] && p.z >= min[2] && p.z <= max[2]
    const before = bot.pathfinder.movements
    const blockInfo = this.mc.blocksByName[name]
    const falls = /(^|_)(sand|gravel|concrete_powder)$/.test(name)
    const fullCube = blockInfo && blockInfo.boundingBox === 'block' && !falls && !/slab|stairs|fence|wall|pane|door|bars|chest|anvil|bed$/.test(name)
    const slabState = a.half && /_slab$/.test(name) ? `${name}[type=${a.half}]` : null
    // ふだんの移動: 壊さない。足場に使うのは、範囲の中に、埋めるブロックを置くときだけ
    const walk = new Movements(bot)
    walk.canDig = false
    walk.allowParkour = false
    walk.liquidCost = 60 // 泳ぐ道は、なるべく通らない (溺れないように)
    walk.scafoldingBlocks = fullCube ? [this.mc.itemsByName[name].id] : []
    walk.allow1by1towers = fullCube
    walk.exclusionAreasPlace.push(b => (b.position && inside(b.position) ? 0 : 100))
    // 高くて届かないとき: 範囲の外に仮の足場を積む (あとで片付ける)
    const climb = new Movements(bot)
    climb.canDig = false
    climb.allowParkour = false
    climb.liquidCost = 60
    if (fullCube) climb.scafoldingBlocks.push(this.mc.itemsByName[name].id)
    climb.exclusionAreasPlace.push(b => (b.position && inside(b.position) ? 100 : 0))
    const track = this.trackScaffold(['dirt', 'cobblestone', name], () => bot.pathfinder.movements === climb, inside)
    const scaffold = track.list
    bot.pathfinder.setMovements(walk)
    const step = this.walker(active)

    const key = p => `${p.x},${p.y},${p.z}`
    const tries = new Map(), skipped = new Map()
    let put = 0, refused = 0, kept = 0, why = ''
    const wetWait = new Set()
    const empty = p => { const b = bot.blockAt(p); return !b || REPLACEABLE.test(b.name) }
    const SIDES = [[0, -1, 0], [1, 0, 0], [-1, 0, 0], [0, 0, 1], [0, 0, -1], [0, 1, 0]]
    try {
      const c = [0, 1, 2].map(i => Math.max(min[i], Math.min(max[i], Math.floor(bot.entity.position.toArray()[i]))))
      // 水の中から始めたときは、先に陸へ上がる
      await this.escapeWater(active, step, new Vec3(...c))
      if (!active()) return null
      if (bot.entity.position.distanceTo(new Vec3(...c)) > 6) {
        // 海などの上を埋めるときは、水の中ではなく岸や床の上まで行く
        try { await step(new goals.GoalCompositeAll([new goals.GoalNear(c[0], min[1], c[2], 8), new GoalDry(bot)]), 120000) } catch (_) {
          if (!active()) return null
          try { await step(new goals.GoalNear(c[0], min[1], c[2], 4), 120000) } catch (_) { if (!active()) return null }
        }
      }
      let need = 0
      for (let y = min[1]; y <= max[1]; y++) for (let x = min[0]; x <= max[0]; x++) for (let z = min[2]; z <= max[2]; z++) empty(new Vec3(x, y, z)) ? need++ : kept++
      if (!need) return 'その範囲は、もう全部うまっているよ'
      this.m.log('action', `${need}か所に${name}${slabState && a.half === 'top' ? 'を上付きで' : 'を'}置きます (持っている数: ${this.countItem(name)})`)

      while (active()) {
        await this.waitFight(active)
        if (!active()) return null
        if (!this.countItem(name)) { why = 'ブロックが足りない'; break }
        // 下の段から順に、くっつける所があって、いちばん近い所
        const me = bot.entity.position
        let best = null, bestD = Infinity, left = 0
        for (let y = min[1]; y <= max[1] && !best; y++) {
          for (let x = min[0]; x <= max[0]; x++) for (let z = min[2]; z <= max[2]; z++) {
            const p = new Vec3(x, y, z)
            if (skipped.has(key(p)) || !empty(p)) continue
            left++
            if (bot.blockAt(p) && !SIDES.some(d => { const b = bot.blockAt(p.offset(...d)); return b && b.boundingBox === 'block' })) continue
            // 自分のいる所は後回し
            const d = me.distanceTo(p.offset(0.5, 0.5, 0.5)) + (x === Math.floor(me.x) && z === Math.floor(me.z) ? 50 : 0)
            if (d < bestD) { bestD = d; best = p }
          }
        }
        if (!best) { if (left) why = '支えになるブロックがない'; break }

        bot.pathfinder.setMovements(walk)
        // ハーフブロックを上付きで置くときは、向きを合わせて置く (src/placement.js)
        const put1 = async () => {
          if (!slabState) return this.putBlock(best, name, { go: step, active })
          try { return await this.placeAt(best, slabState) === 'ok' ? 'ok' : 'サーバーに断られた' } catch (e) { return active() ? (/支え/.test(e.message) ? '支えになるブロックがない' : 'サーバーに断られた') : '中断' }
        }
        let r = await put1()
        if (active() && r === '届かない') {
          if (!scaffold.length) this.m.log('action', '高くて届かないので、仮の足場を積みます')
          bot.pathfinder.setMovements(climb)
          r = await put1()
          if (active()) bot.pathfinder.setMovements(walk)
        }
        if (!active()) return null
        if (r === 'ok') {
          put++
          for (const w of wetWait) skipped.delete(w)
          wetWait.clear()
          this.m.step('ブロックを置く', put)
          refused = 0
          if (put % 32 === 0) this.m.log('action', `${put}ブロック置きました`)
          continue
        }
        if (r === 'サーバーに断られた' && ++refused >= 5) { why = 'サーバーに断られた (保護エリアかも)'; break }
        if (r === 'もうブロックがある') continue
        // 水の中で立てなかった所は、まわりが埋まると立てるようになるので、置けたらもう一度試す
        if (r === '水の中で、立てる所がない') { skipped.set(key(best), r); wetWait.add(key(best)); continue }
        const n = (tries.get(key(best)) || 0) + 1
        tries.set(key(best), n)
        if (n >= 2) skipped.set(key(best), r)
      }
      if (!active()) return null
      await this.removeScaffold(scaffold, climb, step, active)
      if (!active()) return null
    } finally {
      if (scaffold.length) this.m.log('action', `仮の足場が${scaffold.length}個残っています: ${scaffold.slice(0, 5).map(p => `(${p.x}, ${p.y}, ${p.z})`).join(' ')}`)
      track.stop()
      if (this.bot === bot && [walk, climb].includes(bot.pathfinder.movements)) bot.pathfinder.setMovements(before)
      this.m.endTask(token)
    }
    let left = 0
    const reasons = new Set(why ? [why] : [])
    for (let y = min[1]; y <= max[1]; y++) for (let x = min[0]; x <= max[0]; x++) for (let z = min[2]; z <= max[2]; z++) {
      const p = new Vec3(x, y, z)
      if (empty(p)) { left++; if (skipped.has(key(p))) reasons.add(skipped.get(key(p))) }
    }
    const note = kept ? ` もとからあった${kept}ブロックはそのままだよ` : ''
    if (left && !put) return `1つも置けなかったよ (${[...reasons].join('、') || '原因不明'})`
    if (left) return `${name}を${put}個置いたけど、あと${left}か所残っているよ (${[...reasons].join('、') || '原因不明'})`
    return `${name}で全部埋めたよ！${note}`
  }

  // 仮の足場を、新しい順 (上から) に片付ける
  async removeScaffold(scaffold, moves, go, active) {
    if (!scaffold.length) return
    this._jrPause = true // 仮の足場は、元に戻す物に入れない
    try { return await this.removeScaffoldRaw(scaffold, moves, go, active) } finally { this._jrPause = false }
  }
  async removeScaffoldRaw(scaffold, moves, go, active) {
    const bot = this.bot
    this.m.log('action', `仮の足場を${scaffold.length}個片付けます`)
    let flat = moves // 片付け中は、新しく置かない
    if (moves.scafoldingBlocks.length) {
      flat = new Movements(bot)
      flat.canDig = false
      flat.allow1by1towers = false
      flat.scafoldingBlocks = []
    }
    const all = [...scaffold]
    for (let pass = 0; pass < 3 && scaffold.length && active(); pass++) {
      for (const p of [...scaffold].sort((a, b) => b.y - a.y)) {
        if (!active()) return
        const cur = bot.pathfinder.movements
        bot.pathfinder.setMovements(flat)
        const r = await this.digOne(p, { go, active, nearLava: () => false })
        if (active()) bot.pathfinder.setMovements(cur)
        const now = bot.blockAt(p)
        if (r === 'ok' || (r === 'gone' && now && REPLACEABLE.test(now.name))) scaffold.splice(scaffold.findIndex(q => q.equals(p)), 1)
      }
    }
    if (active()) await this.pickUpAround(all, go, active)
  }

  // /fill で一瞬で埋める (OP権限が必要)。空いている所だけ
  async fillByCommand(box, name) {
    if (box.total > CLEAR_MAX) return `範囲が広すぎるよ (${box.total}ブロック)。1回で埋めるのは${CLEAR_MAX}ブロックまで`
    if (this._jr) {
      const { min, max } = box
      for (let y = min[1]; y <= max[1]; y++) for (let x = min[0]; x <= max[0]; x++) for (let z = min[2]; z <= max[2]; z++) {
        const b = this.bot.blockAt(new Vec3(x, y, z))
        if (b && REPLACEABLE.test(b.name) && this._jr.placed.length < 20000) this._jr.placed.push({ p: [x, y, z], name, prev: b.name === 'water' ? 'water' : 'air' })
      }
    }
    const token = this.m.newTask('fill')
    const flat = this.bot.supportFeature('theFlattening')
    for (const cmd of fillCommands(box, `minecraft:${name}${flat ? '' : ' 0'} keep`)) {
      if (!this.m.isActive(token)) return null
      this.bot.chat(cmd)
      await pause(50)
    }
    await pause(1000)
    if (!this.m.isActive(token)) return null
    this.m.endTask(token)
    const corners = [box.min, box.max].map(p => this.bot.blockAt(new Vec3(...p))).filter(Boolean)
    if (!corners.length) return 'コマンドは送ったけど、範囲が遠くて確認できないよ'
    if (corners.some(b => /^(air|cave_air|void_air)$/.test(b.name))) return 'コマンドを送ったけど、まだ空いているよ (ボットのOP権限を確認してね)'
    return `${name}で埋めたよ！`
  }

  // 範囲の床に、松明を同じ間隔で置く
  async do_torch(a) {
    const bot = this.bot
    const box = boxOf(a)
    const interval = Math.floor(Number(a.interval))
    if (!box || !(interval >= 1)) return '使い方: !torch x1 y1 z1 x2 y2 z2 間隔 (例: !torch 0 63 0 30 63 30 6)'
    const { min, max } = box
    if (max[1] - min[1] > 64) return '高さの差が大きすぎるよ (64まで)。分けて頼んでね'
    const name = this.findPlaceItem(a.item || 'torch')
    if (!name) return `「${a.item}」がわからないよ`
    const xs = spread(min[0], max[0], interval), zs = spread(min[2], max[2], interval)
    if (xs.length * zs.length > 1024) return `数が多すぎるよ (${xs.length * zs.length}か所)。間隔を広くするか、範囲を分けてね`
    if (!this.countItem(name)) return `${name}を持っていないよ。${xs.length * zs.length}本くらい必要だよ`

    const token = this.m.newTask('torch')
    const active = () => this.m.isActive(token) && this.bot === bot
    const before = bot.pathfinder.movements
    const moves = new Movements(bot)
    moves.canDig = false
    moves.allow1by1towers = false
    moves.scafoldingBlocks = []
    moves.liquidCost = 20
    bot.pathfinder.setMovements(moves)
    const go = this.walker(active)
    const same = b => b && b.name.replace('wall_', '') === name
    // その列の床の上をさがす (上から)。座標は、床のブロックでも足の高さでもよい
    // 戻り値: Vec3 | 'far'(まだ読み込まれていない) | 'lit'(もうある) | null(床がない)
    const spotAt = (x, z) => {
      for (let y = max[1] + 1; y >= min[1]; y--) {
        const p = new Vec3(x, y, z)
        const b = bot.blockAt(p), f = bot.blockAt(p.offset(0, -1, 0))
        if (!b || !f) return 'far'
        if (same(b)) return 'lit'
        if (REPLACEABLE.test(b.name) && !/water|lava|bubble|seagrass|fire/.test(b.name) && f.boundingBox === 'block' && topIsFlat(f)) return p
      }
      return null
    }
    let put = 0, lit = 0, noFloor = 0, why = ''
    const failed = []
    try {
      const todo = []
      for (const x of xs) for (const z of zs) todo.push({ x, z, n: 0 })
      const total = todo.length
      this.m.log('action', `${total}か所に、${interval}ブロックごとに${name}を置きます (持っている数: ${this.countItem(name)})`)
      while (todo.length && active()) {
        await this.waitFight(active)
        if (!active()) return null
        const me = bot.entity.position
        let i = 0
        const far = t => Math.hypot(t.x + 0.5 - me.x, t.z + 0.5 - me.z) + t.n * 1000 // 失敗した所は最後にもう一度
        todo.forEach((t, k) => { if (far(t) < far(todo[i])) i = k })
        const [t] = todo.splice(i, 1)
        let spot = spotAt(t.x, t.z)
        if (spot === 'far') {
          try { await go(new goals.GoalNearXZ(t.x, t.z, 12), 60000) } catch (_) { if (!active()) return null }
          spot = spotAt(t.x, t.z)
          if (spot === 'far') { failed.push([t, '遠くて行けない']); continue }
        }
        if (spot === 'lit') { lit++; continue }
        if (!spot) { noFloor++; continue }
        if (!this.countItem(name)) { why = `${name}が足りない`; failed.push([t, why]); break }
        const r = await this.putBlock(spot, name, { go, active, floorOnly: true })
        if (!active()) return null
        if (r === 'ok') { put++; this.m.step('松明を置く', put) }
        else if (t.n++ < 1) todo.push(t)
        else failed.push([t, r])
      }
      if (!active()) return null
      const rest = failed.length + todo.length
      const reasons = [...new Set(failed.map(f => f[1]))].join('、')
      return `${name}を${put}か所に置いたよ！ (${interval}ブロックごと)` +
        (lit ? ` もうあった所: ${lit}` : '') + (noFloor ? ` 床がない所: ${noFloor}` : '') + (rest ? ` 置けなかった所: ${rest} (${reasons})` : '')
    } finally {
      if (this.bot === bot && bot.pathfinder.movements === moves) bot.pathfinder.setMovements(before)
      this.m.endTask(token)
    }
  }

  // ---------- 同じ場所を掘り続ける (丸石製造機など) ----------
  async do_mine(a) {
    const bot = this.bot
    const v = [a.x, a.y, a.z].map(n => (n === undefined || n === null || String(n).trim() === '') ? NaN : Math.floor(Number(n)))
    if (!v.every(Number.isFinite)) return '使い方: !mine x y z 数 (例: !mine 10 64 20 64)。ずっと掘るときは !mine x y z loop'
    const pos = new Vec3(...v)
    const { only, unknown } = this.blockFilter(a.blocks)
    if (unknown.length) return `「${unknown.join('」「')}」というブロックがわからないよ。英語の名前で書いてね (例: stone,cobblestone)`
    const max = a.loop ? Infinity : Math.max(1, Math.min(10000, parseInt(a.count) || 64))
    const token = this.m.newTask('mine')
    const active = () => this.m.isActive(token) && this.bot === bot
    const before = bot.pathfinder.movements
    // 製造機をこわさないように、移動中は何も壊さない・置かない
    const moves = new Movements(bot)
    moves.canDig = false
    moves.allow1by1towers = false
    moves.scafoldingBlocks = []
    moves.allowParkour = false
    moves.allowSprinting = false
    moves.liquidCost = 50
    bot.pathfinder.setMovements(moves)
    const go = this.walker(active)

    const center = pos.offset(0.5, 0.5, 0.5)
    const canReach = () => bot.entity.position.offset(0, 1.62, 0).distanceTo(center) <= 4.3
    const isLava = p => (bot.blockAt(p) || {}).name === 'lava'
    // 立っても安全か: 溶岩のとなり・水の中・掘る場所とその真上を避ける
    const safe = n => {
      const p = new Vec3(n.x, n.y, n.z)
      if (p.x === pos.x && p.z === pos.z && p.y >= pos.y - 1 && p.y <= pos.y + 2) return false
      const here = bot.blockAt(p)
      if (!here || /water|lava|bubble/.test(here.name)) return false
      for (let x = -1; x <= 1; x++) for (let y = -1; y <= 1; y++) for (let z = -1; z <= 1; z++) if (isLava(p.offset(x, y, z))) return false
      return true
    }
    const safeGoal = (p, r) => {
      const g = new goals.GoalNear(p.x, p.y, p.z, r)
      const isEnd = g.isEnd.bind(g)
      g.isEnd = n => isEnd(n) && safe(n)
      return g
    }
    // 掘れる所へ行く。もう届くなら動かない (人が立たせた場所をそのまま使う)
    const approach = async () => {
      if (bot.blockAt(pos) && canReach()) return true
      for (const r of [2, 3, 4]) {
        try { await go(safeGoal(pos, r), 60000); if (canReach()) return true } catch (_) { if (!active()) return false }
      }
      return false
    }
    // 落ちた物のうち、安全に取りに行ける物だけ拾って、元の場所に戻る
    const collect = async home => {
      const seen = new Set()
      let moved = false
      for (let i = 0; i < 8 && active(); i++) {
        const item = bot.nearestEntity(e => e.name === 'item' && !seen.has(e.id) && e.position.distanceTo(center) < 6)
        if (!item) break
        seen.add(item.id)
        const p = item.position.offset(0, 0.2, 0).floored()
        if (item.position.distanceTo(bot.entity.position) < 1.2) continue // もうすぐ勝手に拾える
        try { moved = true; await go(safeGoal(p, 1), 6000); await pause(200) } catch (_) {}
      }
      if (moved && active() && bot.entity.position.distanceTo(home) > 0.8) {
        const h = home.offset(0, 0.2, 0).floored()
        try { await go(new goals.GoalBlock(h.x, h.y, h.z), 15000) } catch (_) {}
      }
    }

    let dug = 0, refused = 0, why = '', name = '', told = false
    let emptySince = Date.now()
    try {
      if (!await approach()) return active() ? `(${v.join(', ')}) を安全に掘れる所まで行けなかったよ。ボットを近くに立たせてから、もう一度試してね` : null
      let home = bot.entity.position.clone()
      this.m.log('action', `(${v.join(', ')}) を${max === Infinity ? '止めるまで' : max + '個'}掘ります`)
      while (dug < max && active()) {
        await this.waitFight(active)
        while (this.m.eating && active()) await pause(200)
        if (!active()) return null
        if (!canReach()) {
          if (!await approach()) { if (!active()) return null; why = '元の場所に戻れなかった'; break }
          home = bot.entity.position.clone()
        }
        const block = bot.blockAt(pos)
        const other = !!(block && only && !REPLACEABLE.test(block.name) && !only.has(block.type))
        if (!block || REPLACEABLE.test(block.name) || other) {
          // 次のブロックができるのを待つ
          if (Date.now() - emptySince > 3000) this.m.step(other ? `指定していないブロック (${block.name}) が変わるのを待つ` : 'ブロックができるのを待つ', dug, max === Infinity ? 0 : max)
          if (Date.now() - emptySince > 20000) {
            if (!a.loop) { why = other ? `指定していないブロック (${block.name}) がある` : '次のブロックができない'; break }
            if (!told) { told = true; this.m.log('action', other ? `指定していないブロック (${block.name}) があるので、変わるのを待っています…` : 'ブロックができるのを待っています…') }
          }
          await pause(100)
          continue
        }
        if (CLICKABLE.test(block.name)) { why = `${block.name}は掘らないようにしているよ`; break }
        if (!block.diggable || block.hardness === null || block.hardness < 0) { why = `${block.name}は壊せない`; break }

        // 道具: 落ちた物がちゃんと手に入る物の中で、いちばん速い物
        const no = this.lackTool(block)
        if (no) { why = (dug ? '道具がこわれたか、なくなった。' : '') + no; break }
        const tool = this.pickTool(block)
        this.m.step(`${block.name}を掘る`, dug, max === Infinity ? 0 : max)
        if (block.digTime(tool ? tool.type : null, false, false, false, [], bot.entity.effects) > this.digLimit()) { why = `${block.name}は今の道具では硬すぎる`; break }
        // 持ち物がいっぱいだと、掘っても溶岩に落ちたり消えたりするので止める
        if (bot.inventory.emptySlotCount() === 0) {
          const drops = (block.drops || []).map(d => typeof d === 'number' ? d : (d.drop && d.drop.id !== undefined ? d.drop.id : d.drop))
          if (!bot.inventory.items().some(i => drops.includes(i.type) && i.count < i.stackSize)) { why = '持ち物がいっぱい'; break }
        }

        let ok = false
        try {
          if (tool && (!bot.heldItem || bot.heldItem.type !== tool.type)) await bot.equip(tool, 'hand')
          if (!active()) return null
          const r = await this.digOne(pos, { go: async () => {}, active, nearLava: () => false, far: 5, floorCheck: false })
          if (r === 'gone' && !active()) return null
          ok = r === 'ok' || r === 'gone'
        } catch (_) {
          if (!active()) return null
          try { bot.stopDigging() } catch (_) {}
          await pause(250)
        }
        if (!active()) return null
        if (!ok) {
          if (++refused >= 5) { why = '掘っても元に戻る (保護エリアかも)'; break }
          continue
        }
        refused = 0
        told = false
        name = block.name
        dug++
        emptySince = Date.now()
        if (dug % 64 === 0) this.m.log('action', `${dug}個掘りました`)
        if (dug % 16 === 0) { await collect(home); emptySince = Date.now() }
      }
      if (!active()) return null
      if (dug) { await pause(500); await collect(home) }
      if (!active()) return null
      if (!dug) return `掘れなかったよ (${why || '原因不明'})`
      return `${name}を${dug}個掘ったよ！${why ? ` 止めた理由: ${why}` : ''}`
    } finally {
      if (this.bot === bot && bot.pathfinder.movements === moves) bot.pathfinder.setMovements(before)
      this.m.endTask(token)
    }
  }

  // ---------- 伐採 ----------
  // 近くの原木を木ごとにまとめ、自然に生えた木だけを返す (近い順)
  findTrees({ kinds, inArea, skip }) {
    const bot = this.bot
    const key = p => `${p.x},${p.y},${p.z}`
    const isLog = b => b && LOG.test(b.name)
    const ids = Object.values(this.mc.blocksByName).filter(b => LOG.test(b.name)).map(b => b.id)
    const found = bot.findBlocks({ matching: ids, maxDistance: 48, count: 4000 })
    const seen = new Set()
    const trees = []
    const near = []
    for (let x = -1; x <= 1; x++) for (let y = -1; y <= 1; y++) for (let z = -1; z <= 1; z++) if (x || y || z) near.push([x, y, z])
    for (const start of found) {
      if (seen.has(key(start))) continue
      const kind = woodKind(bot.blockAt(start))
      // つながっている同じ種類の原木を集める
      const logs = [], queue = [start]
      seen.add(key(start))
      while (queue.length && logs.length < 600) {
        const p = queue.pop()
        logs.push(p)
        for (const d of near) {
          const q = p.offset(...d)
          if (seen.has(key(q))) continue
          const b = bot.blockAt(q)
          if (isLog(b) && woodKind(b) === kind) { seen.add(key(q)); queue.push(q) }
        }
      }
      if (kinds && !kinds.has(kind)) continue
      if (skip.has(key(logs.reduce((a, b) => b.y < a.y ? b : a)))) continue
      if (inArea && !logs.some(inArea)) continue

      // 前に切りかけた木の残りは、もう確かめてあるので、そのまま切る
      const now = Date.now()
      const resumed = logs.every(p => (this.treeLogs.get(key(p)) || 0) > now)
      let natural = 0, placed = 0, manMade = false
      const leaves = new Map()
      for (const p of logs) {
        for (const d of near) {
          const q = p.offset(...d)
          const b = bot.blockAt(q)
          if (!b) continue
          if (LEAVES.test(b.name)) {
            if (leaves.has(key(q))) continue
            leaves.set(key(q), q)
            isNaturalLeaf(b) ? natural++ : placed++
          } else if (Math.abs(d[0]) + Math.abs(d[1]) + Math.abs(d[2]) === 1 && MAN_MADE.test(b.name)) manMade = true
        }
      }
      // 根元: 土の上に立っている原木。1本か2×2の太さまで
      const base = logs.filter(p => SOIL.test((bot.blockAt(p.offset(0, -1, 0)) || {}).name || ''))
      const clusters = []
      for (const p of base) {
        const c = clusters.find(c => c.some(q => Math.abs(q.x - p.x) <= 1 && Math.abs(q.z - p.z) <= 1 && Math.abs(q.y - p.y) <= 1))
        c ? c.push(p) : clusters.push([p])
      }
      const thin = clusters.every(c => { const w = f => Math.max(...c.map(f)) - Math.min(...c.map(f)); return c.length <= 5 && w(p => p.x) <= 1 && w(p => p.z) <= 1 })
      if (!resumed && (logs.length < 2 || !base.length || !thin || manMade || natural < 5 || placed > 0)) continue
      trees.push({ kind, logs, base, clusters, leaves: [...leaves.values()], id: key(logs.reduce((a, b) => b.y < a.y ? b : a)) })
    }
    const me = bot.entity.position
    const dist = t => Math.min(...(t.base.length ? t.base : t.logs).map(p => me.distanceTo(p)))
    return trees.sort((a, b) => dist(a) - dist(b))
  }

  async do_chop(a) {
    const bot = this.bot
    if (!this.treeLogs) this.treeLogs = new Map() // 切っている途中の木の原木 -> いつまで覚えておくか
    // 木の種類
    const known = new Set(Object.values(this.mc.blocksByName).filter(b => LOG.test(b.name)).map(b => b.name.replace(/_(log|stem)$/, '')))
    if (this.mc.blocksByName.log) for (const k of OLD_WOOD) known.add(k)
    const names = (Array.isArray(a.kinds) ? a.kinds : a.kinds ? String(a.kinds).split(/[\s,、]+/) : []).filter(Boolean)
      .map(n => (JA[n] || String(n).toLowerCase()).replace(/_(log|wood|stem|sapling|tree|leaves)$/, '')).filter(n => n !== 'log' && n !== 'all')
    const unknown = names.filter(n => !known.has(n))
    if (unknown.length) return `「${unknown.join('」「')}」という木がわからないよ (例: oak, birch, spruce)`
    const kinds = names.length ? new Set(names) : null
    const box = boxOf(a)
    const inArea = box ? p => p.x >= box.min[0] && p.x <= box.max[0] && p.z >= box.min[2] && p.z <= box.max[2] : null
    const plant = a.plant === undefined ? true : !/^(false|off|no|0)$/i.test(String(a.plant))
    const max = a.loop ? Infinity : Math.max(1, Math.min(200, parseInt(a.count) || 5))

    const token = this.m.newTask('chop')
    const active = () => this.m.isActive(token) && this.bot === bot
    const before = bot.pathfinder.movements
    const key = p => `${p.x},${p.y},${p.z}`
    let mine = new Set() // 今切っている木の原木
    const mayBreak = b => !!b.position && (mine.has(key(b.position)) || (LEAVES.test(b.name) && isNaturalLeaf(b)))
    // ふだんの移動: 壊すのは、切っている木と自然の葉っぱだけ
    const walk = new Movements(bot)
    walk.exclusionAreasBreak.push(b => mayBreak(b) ? 0 : 100)
    walk.allow1by1towers = false
    walk.scafoldingBlocks = []
    walk.allowParkour = false
    walk.liquidCost = 10
    // 高い所: 土・丸石か、切った原木で足場を積む (あとで片付ける)
    const climb = new Movements(bot)
    climb.exclusionAreasBreak.push(b => mayBreak(b) ? 0 : 100)
    climb.allowParkour = false
    const logItems = Object.values(this.mc.itemsByName).filter(i => LOG.test(i.name))
    climb.scafoldingBlocks.push(...logItems.map(i => i.id))
    const track = this.trackScaffold(['dirt', 'cobblestone', ...logItems.map(i => i.name)], () => bot.pathfinder.movements === climb)
    bot.pathfinder.setMovements(walk)
    const go = this.walker(active)
    // 目から4.7ブロック以内なら手が届く
    const reach = p => {
      const g = new goals.GoalNear(p.x, p.y, p.z, 3)
      g.isEnd = n => Math.hypot(n.x - p.x, n.y + 1.62 - (p.y + 0.5), n.z - p.z) <= 4.7
      return g
    }
    const dig = p => this.digOne(p, { go, active, nearLava: () => false, goal: reach(p), far: 4.9 })

    const skip = new Set()
    const pending = [] // まだ植えていない所
    let done = 0, cut = 0, planted = 0, leftLogs = 0, why = '', told = false
    const inv0 = this.countLogs()
    try {
      while (done < max && active()) {
        await this.waitFight(active)
        if (!active()) return null
        if (bot.inventory.emptySlotCount() === 0) { why = '持ち物がいっぱい'; break }
        this.m.step('切る木をさがす', done, max === Infinity ? 0 : max)
        const tree = this.findTrees({ kinds, inArea, skip })[0]
        if (!tree) {
          if (!a.loop) break
          if (!told) { told = true; this.m.log('action', '切れる木がないので、育つのを待っています…') }
          await this.plantPending(pending, { go, active, onPlant: () => planted++ })
          for (let i = 0; i < 20 && active(); i++) await pause(500)
          skip.clear() // 行けなかった木も、もう一度ためす
          continue
        }
        told = false
        this.m.step(`${tree.kind}の木を切る`, done, max === Infinity ? 0 : max)
        this.m.log('action', `${tree.kind}の木を切ります (原木${tree.logs.length}個)`)
        for (const p of tree.logs) this.treeLogs.set(key(p), Date.now() + 30 * 60000)
        mine = new Set(tree.logs.map(key))
        const rest = new Map(tree.logs.map(p => [key(p), p]))
        const tries = new Map()
        let got = 0, stuck = 0, refused = 0
        track.list.length = 0
        while (rest.size && active()) {
          await this.waitFight(active)
          if (!active()) return null
          // 下から順に、近い原木から
          const me = bot.entity.position
          const score = p => me.distanceTo(p) + Math.max(0, p.y - me.y) * 0.7
          const p = [...rest.values()].reduce((x, y) => score(y) < score(x) ? y : x)
          const b = bot.blockAt(p)
          if (b && !LOG.test(b.name)) { rest.delete(key(p)); continue }
          // ずっと上にある原木は、歩いては届かないので、最初から足場を積む
          const high = p.y - me.y > 5
          bot.pathfinder.setMovements(high ? climb : walk)
          let r = await dig(p)
          if (high && active()) bot.pathfinder.setMovements(walk)
          if (active() && r === '届かない' && !high) {
            bot.pathfinder.setMovements(climb)
            r = await dig(p)
            if (active()) bot.pathfinder.setMovements(walk)
          }
          if (!active()) return null
          if (r === 'ok') { got++; cut++; refused = 0; rest.delete(key(p)); this.treeLogs.delete(key(p)); continue }
          if (r === 'gone') { rest.delete(key(p)); continue }
          if (r === 'refused' && ++refused >= 4) { why = 'サーバーに断られた (保護エリアかも)'; break }
          const n = (tries.get(key(p)) || 0) + 1
          tries.set(key(p), n)
          if (n >= 2) { rest.delete(key(p)); stuck++ }
        }
        if (!active()) return null
        await this.removeScaffold(track.list, walk, go, active)
        if (!active()) return null
        if (track.list.length) this.m.log('action', `仮の足場が${track.list.length}個残りました: ${track.list.slice(0, 5).map(p => `(${p.x}, ${p.y}, ${p.z})`).join(' ')}`)
        leftLogs += stuck
        if (stuck || why) skip.add(tree.id)
        if (got) done++
        await pause(400)
        await this.pickUpAround(tree.logs, go, active)
        if (!active()) return null
        // 根元がなくなった所に、苗木を植える
        if (plant && got) {
          this.m.step('苗木を植える', done, max === Infinity ? 0 : max)
          for (const c of tree.clusters) pending.push({ kind: tree.kind, spots: c.filter(p => p.y === Math.min(...c.map(q => q.y))), until: Date.now() + 20 * 60000 })
          await this.gatherSaplings(tree, pending, { dig, go, active })
          await this.plantPending(pending, { go, active, onPlant: () => planted++ })
        }
        if (!active()) return null
        if (why) break
      }
      // 葉っぱが枯れて落ちた苗木を少し待って、残りを植える
      if (plant && pending.length && active() && !why) {
        for (let i = 0; i < 3 && pending.length && active(); i++) {
          for (let k = 0; k < 10 && active(); k++) await pause(500)
          await this.pickUpAround(pending.flatMap(t => t.spots), go, active)
          await this.plantPending(pending, { go, active, onPlant: () => planted++ })
        }
      }
      if (!active()) return null
    } finally {
      track.stop()
      if (track.list.length) this.m.log('action', `仮の足場が${track.list.length}個残っています: ${track.list.slice(0, 5).map(p => `(${p.x}, ${p.y}, ${p.z})`).join(' ')}`)
      if (this.bot === bot && [walk, climb].includes(bot.pathfinder.movements)) bot.pathfinder.setMovements(before)
      this.m.endTask(token)
    }
    if (!done) return why ? `切れなかったよ (${why})` : skip.size ? '木はあったけど、近づけなかったよ' : `${names.length ? names.join('・') + 'の' : ''}自然の木が近くに見つからないよ (48マス以内)`
    return `木を${done}本切ったよ！ 原木${cut}個` + (this.countLogs() > inv0 ? ` (拾えた数: ${this.countLogs() - inv0})` : '') +
      (plant ? ` 苗木を${planted}本植えたよ` : '') + (plant && pending.length ? ` (苗木が足りなくて植えられなかった所: ${pending.length})` : '') +
      (leftLogs ? ` 届かなかった原木: ${leftLogs}` : '') + (why ? ` 止めた理由: ${why}` : '')
  }

  countLogs() { return this.bot.inventory.items().filter(i => LOG.test(i.name)).reduce((n, i) => n + i.count, 0) }

  // その木の苗木のアイテム
  saplings(kind) {
    const old = OLD_WOOD.indexOf(kind)
    const name = kind === 'mangrove' ? 'mangrove_propagule' : /^(crimson|warped)$/.test(kind) ? kind + '_fungus' : kind + '_sapling'
    return this.bot.inventory.items().filter(i => i.name === name || (i.name === 'sapling' && i.metadata === old))
  }

  // 何本植えればよいか。ダークオークなどは2×2で4本ないと育たない
  saplingNeed(t) {
    if (t.spots.length < 4) return /^(dark_oak|pale_oak)$/.test(t.kind) ? 0 : 1
    return 4
  }

  // 苗木が足りなければ、切った木の葉っぱを手で壊して集める
  async gatherSaplings(tree, pending, { dig, go, active }) {
    const have = () => this.saplings(tree.kind).reduce((n, i) => n + i.count, 0)
    const need = pending.filter(t => t.kind === tree.kind).reduce((n, t) => n + this.saplingNeed(t), 0)
    if (have() >= need) return
    const bot = this.bot
    const eye = bot.entity.position.offset(0, 1.62, 0)
    const list = bot.findBlocks({ matching: Object.values(this.mc.blocksByName).filter(b => LEAVES.test(b.name)).map(b => b.id), maxDistance: 7, count: 300 })
      .filter(p => { const b = bot.blockAt(p); return b && isNaturalLeaf(b) && woodKind(b) === tree.kind })
      .sort((p, q) => eye.distanceTo(p) - eye.distanceTo(q))
    let n = 0
    for (const p of list) {
      if (!active() || n >= 40 || have() >= need) return
      if (bot.entity.position.offset(0, 1.62, 0).distanceTo(p.offset(0.5, 0.5, 0.5)) > 4.3 && n > 25) continue
      if (await dig(p) === 'ok') n++
      if (n && n % 8 === 0) await this.pickUpAround([p, ...tree.base], go, active)
    }
    if (n && active()) await this.pickUpAround(tree.base.length ? tree.base : tree.logs, go, active)
  }

  async plantPending(pending, { go, active, onPlant }) {
    for (const t of [...pending]) {
      if (!active()) return
      const drop = () => pending.splice(pending.indexOf(t), 1)
      const free = t.spots.filter(p => { const b = this.bot.blockAt(p); return b && REPLACEABLE.test(b.name) && SOIL.test((this.bot.blockAt(p.offset(0, -1, 0)) || {}).name || '') })
      const need = Math.min(this.saplingNeed(t), 4)
      if (Date.now() > t.until || !need || !free.length) { drop(); continue }
      const items = this.saplings(t.kind)
      const have = items.reduce((n, i) => n + i.count, 0)
      if (!have) continue
      // 2×2の木で4本なければ、1本でも育つ種類は1本だけ植える
      if (need === 4 && have < 4 && !/^(spruce|jungle)$/.test(t.kind)) continue
      let ok = 0
      for (const p of free.slice(0, have >= need ? need : 1)) {
        const item = this.saplings(t.kind)[0]
        if (!item || !active()) break
        if (await this.putBlock(p, item.name, { go, active, floorOnly: true, meta: item.name === 'sapling' ? item.metadata : undefined }) === 'ok') { ok++; onPlant() }
      }
      if (ok) drop()
    }
  }

  async do_look(a, requester) {
    const target = this.findPlayer(a.player || requester)
    if (!target) return null
    await this.bot.lookAt(target.position.offset(0, target.height, 0))
    return null
  }

  async do_jump() {
    this.bot.setControlState('jump', true)
    setTimeout(() => this.bot && this.bot.setControlState('jump', false), 400)
    return null
  }
}

// 作物 -> 育ちきったときの age と、植える種
const CROPS = {
  wheat: { age: 7, seed: 'wheat_seeds' },
  carrots: { age: 7, seed: 'carrot' },
  potatoes: { age: 7, seed: 'potato' },
  beetroots: { age: 3, seed: 'beetroot_seeds' },
  nether_wart: { age: 3, seed: 'nether_wart' }
}
function cropAge(b) {
  const age = b.getProperties().age
  return Number(age !== undefined ? age : b.metadata) || 0
}
const NO_WAY = '歩いて行ける道がない'
const pause = ms => new Promise(r => setTimeout(r, ms))

// ---- 木 ----
const LOG = /^(?!stripped_)[a-z_]+_log$|^(crimson|warped)_stem$|^log2?$/
const LEAVES = /_leaves$|^leaves2?$|^(nether|warped)_wart_block$|^shroomlight$/
const SOIL = /^(dirt|grass_block|grass|podzol|coarse_dirt|rooted_dirt|mycelium|mud|muddy_mangrove_roots|mangrove_roots|moss_block|pale_moss_block|(crimson|warped)_nylium|clay|farmland)$/
// 人が置いた物。原木にこれがくっついていたら、建物とみなして切らない
const MAN_MADE = /planks|stairs|_slab|_door$|trapdoor|fence|glass|brick|cobblestone|stripped_|torch|lantern|_wool$|^wool$|carpet|_bed$|^bed$|chest|barrel|crafting_table|furnace|smoker|ladder|_sign$|bookshelf|concrete|terracotta|rail$|button|lever|polished|smooth_|banner|flower_pot|potted|campfire|scaffolding|_wall$|_wood$|iron_bars|hopper|pressure_plate|^chain$|item_frame/
const OLD_WOOD = ['oak', 'spruce', 'birch', 'jungle', 'acacia', 'dark_oak'] // 1.12 以前の番号
function woodKind(b) {
  if (!b) return ''
  if (b.name === 'log' || b.name === 'leaves') return OLD_WOOD[b.metadata & 3]
  if (b.name === 'log2' || b.name === 'leaves2') return OLD_WOOD[4 + (b.metadata & 1)]
  if (b.name === 'nether_wart_block') return 'crimson'
  if (b.name === 'warped_wart_block') return 'warped'
  if (/^(azalea|flowering_azalea)_leaves$/.test(b.name)) return 'oak'
  return b.name.replace(/_(log|stem|leaves)$/, '')
}
// 自然の葉っぱは、木がなくなると枯れる。人が置いた葉っぱは枯れない印 (persistent) が付いている
function isNaturalLeaf(b) {
  if (/wart_block|shroomlight/.test(b.name)) return true
  if (/^leaves2?$/.test(b.name)) return !(b.metadata & 4)
  const v = b.getProperties().persistent
  return v === false || v === 'false'
}

// x1..z2 の6つの数字を、小さい角と大きい角にする。足りなければ null
function boxOf(a) {
  const v = ['x1', 'y1', 'z1', 'x2', 'y2', 'z2'].map(k => (a[k] === undefined || a[k] === null || String(a[k]).trim() === '') ? NaN : Math.floor(Number(a[k])))
  if (!v.every(Number.isFinite)) return null
  const min = [0, 1, 2].map(i => Math.min(v[i], v[i + 3]))
  const max = [0, 1, 2].map(i => Math.max(v[i], v[i + 3]))
  return { min, max, total: [0, 1, 2].reduce((n, i) => n * (max[i] - min[i] + 1), 1) }
}

// 範囲を /fill の文にする (1回 32768 ブロックまでなので分ける)。消すときに砂が落ちてこないよう、上から順
function fillCommands({ min, max }, what) {
  const [dx, dy, dz] = [0, 1, 2].map(i => max[i] - min[i] + 1)
  const sx = Math.min(dx, 32768)
  const sz = Math.min(dz, Math.floor(32768 / sx))
  const sy = Math.min(dy, Math.floor(32768 / (sx * sz)))
  const cmds = []
  for (let y2 = max[1]; y2 >= min[1]; y2 -= sy) {
    const y1 = Math.max(min[1], y2 - sy + 1)
    for (let x = min[0]; x <= max[0]; x += sx) {
      for (let z = min[2]; z <= max[2]; z += sz) {
        cmds.push(`/fill ${x} ${y1} ${z} ${Math.min(max[0], x + sx - 1)} ${y2} ${Math.min(max[2], z + sz - 1)} ${what}`)
      }
    }
  }
  return cmds
}

// 上の面が平らで、松明を立てられるブロックか
function topIsFlat(b) {
  if (/leaves$|_door$|trapdoor$|ice$|farmland|dirt_path|grass_path/.test(b.name) && !/packed_ice|blue_ice/.test(b.name)) return false
  return (b.shapes || []).some(s => s[4] === 1 && s[0] === 0 && s[2] === 0 && s[3] === 1 && s[5] === 1)
}

// 長さ len の中に、step ブロックごとに置く位置 (両はしの余りが同じくらいになるようにずらす)
function spread(from, to, step) {
  const len = to - from
  const n = Math.floor(len / step)
  const start = from + Math.floor((len - n * step) / 2)
  return Array.from({ length: n + 1 }, (_, i) => start + i * step)
}

// 上に重ねて置ける (置くと消える) もの
const REPLACEABLE = /^(air|cave_air|void_air|water|lava|bubble_column|grass|short_grass|tall_grass|fern|large_fern|dead_bush|seagrass|tall_seagrass|snow|fire|vine)$/
// 右クリックすると画面が開いたり動いたりするもの (しゃがんで置く)
const CLICKABLE = /chest|shulker|barrel|furnace|smoker|crafting_table|anvil|table$|loom|stonecutter|grindstone|_door$|_trapdoor$|_gate$|lever|button|_bed$|hopper|dispenser|dropper|beacon|brewing|enchant|repeater|comparator|note_block|jukebox|bell|cauldron|composter|lectern|cake|daylight/

// !clear をコマンドでするとき、1回に消せる最大のブロック数 (打ち間違いで広く消さないため)
const CLEAR_MAX = 1000000
const CLEAR_HAND_MAX = 10000 // 手で掘るとき

// 支えが要るブロック (最後に置く)
const FRAGILE = /torch|lantern|_door$|_bed$|sign$|banner$|_button$|pressure_plate|rail$|carpet$|ladder|vine|sapling|^(short_)?grass$|^tall_grass$|fern$|^dandelion$|^poppy$|orchid|allium|azure_bluet|tulip|oxeye|cornflower|lily_of|wither_rose|sunflower|lilac|rose_bush|peony|torchflower|pitcher|lever|redstone_wire|repeater|comparator|tripwire|candle|flower_pot|^potted_|_head$|_skull$|coral|kelp|seagrass|lily_pad|mushroom$|dead_bush|^snow$|scaffolding|^chain$|^bell$|sugar_cane|cactus|bamboo|wheat|carrots|potatoes|beetroots|sweet_berry|cocoa|nether_wart|amethyst_(cluster|bud)|_amethyst_bud|pointed_dripstone|hanging_roots|glow_lichen|sculk_vein|spore_blossom|moss_carpet|_trapdoor$|frogspawn|pink_petals|cobweb|item_frame|end_rod|lightning_rod|^fire$|soul_fire|cave_vines|weeping_vines|twisting_vines|small_dripleaf|big_dripleaf/

function withTimeout(promise, ms, message) {
  let t
  return Promise.race([promise, new Promise((_, rej) => { t = setTimeout(() => rej(new Error(message)), ms) })]).finally(() => clearTimeout(t))
}

module.exports = { Actions, ACTION_DOCS }
