// プログラム: 組み立て画面で並べたブロックを、上から順に動かす
// 形: { name, scripts: [{ on: 'start'|'night'|'morning'|'item', item, n, body: [ブロック...] }] }
// 友達からもらったコードも読み込むので、知らないブロックや変な値は受け付けない (check)
const fs = require('fs')
const { data } = require('./paths')
const { Vec3 } = require('vec3')

const FILE = data('programs.json')
const sleep = ms => new Promise(r => setTimeout(r, ms))
const EACH_MAX = 4096 // 「範囲の中のすべてのマスで」で回るマスの数の上限

// ---------- 形のチェック ----------
let lax = false // つながっていないブロックは動かさないので、まだ空の欄があってもよい
const int = (v, lo, hi, what) => {
  const n = Number(v)
  if (lax && (v === '' || v === null || v === undefined || !Number.isFinite(n))) return ''
  if (v === '' || v === null || v === undefined || !Number.isFinite(n)) throw new Error(`${what}が入っていません`)
  return Math.max(lo, Math.min(hi, Math.floor(n)))
}
// 「範囲の中のすべてのマスで」の中では、座標に ~ (そのマス) や ~2 (そのマスから2つずれた所) を書ける
let inEach = 0
const TILDE = /^~(-?\d{1,3})?$/
const co = (v, lo, hi) => {
  const t = String(v ?? '').normalize('NFKC').trim()
  if (TILDE.test(t)) {
    if (!inEach && !lax) throw new Error('座標の ~ は「範囲の中のすべてのマスで」の中だけで使えます')
    return t
  }
  return int(v, lo, hi, '座標')
}
const xyz = (b, s = '') => ({ ['x' + s]: co(b['x' + s], -3e7, 3e7), ['y' + s]: co(b['y' + s], -2048, 2048), ['z' + s]: co(b['z' + s], -3e7, 3e7) })
const nameOf = (v, what) => {
  const n = String(v || '').trim().toLowerCase().replace(/^minecraft:/, '')
  if (lax && !n) return ''
  if (!/^[a-z0-9_]{1,60}$/.test(n)) throw new Error(`${what}を選んでください`)
  return n
}
const names = (v, what, need) => {
  const l = (Array.isArray(v) ? v : []).slice(0, 40).map(n => nameOf(n, what))
  if (need && !l.length && !lax) throw new Error(`${what}を選んでください`)
  return l
}
const BLOCKS = {
  chop: b => ({ kinds: names(b.kinds, '木の種類'), n: int(b.n, 1, 200, '本数'), plant: b.plant !== false }),
  mine: b => ({ ...xyz(b), blocks: names(b.blocks, 'ブロック'), n: int(b.n, 1, 10000, '数') }),
  collect: b => ({ item: nameOf(b.item, '集める物'), n: int(b.n, 1, 256, '数') }),
  farm: () => ({}),
  fish: b => ({ n: int(b.n, 1, 256, '回数') }),
  clear: b => ({ ...xyz(b, 1), ...xyz(b, 2), blocks: names(b.blocks, 'ブロック') }),
  fill: b => ({ ...xyz(b, 1), ...xyz(b, 2), item: nameOf(b.item, '置くブロック') }),
  torch: b => ({ ...xyz(b, 1), ...xyz(b, 2), n: int(b.n, 1, 64, '間隔') }),
  goto: b => xyz(b),
  deposit: b => ({ ...xyz(b), items: names(b.items, 'しまう物', true), keep: int(b.keep || 0, 0, 2304, '残す数') }),
  withdraw: b => ({ ...xyz(b), item: nameOf(b.item, '取り出す物'), n: int(b.n, 1, 2304, '数') }),
  craft: b => ({ item: nameOf(b.item, '作る物'), n: int(b.n, 1, 256, '数') }),
  equip: b => ({ item: nameOf(b.item, '持つ物') }),
  eat: () => ({}),
  sleep: () => ({}),
  // 「/op」や「!clear」のようなコマンドを、ボットに打たせない
  say: b => {
    const text = String(b.text || '').replace(/[\u0000-\u001f\u007f§]+/g, ' ').replace(/^[\s/!！／.#]+/, '').trim().slice(0, 100)
    if (!text && !lax) throw new Error('話す言葉が入っていません')
    return { text }
  },
  wait: b => ({ n: int(b.n, 1, 3600, '秒数') }),
  stop: () => ({})
}
function cond(c) {
  c = c || {}
  if (c.k === 'item') return { k: 'item', item: nameOf(c.item, '「もし」の物'), op: c.op === '<' ? '<' : '>=', n: int(c.n, 0, 100000, '「もし」の数') }
  if (c.k === 'health' || c.k === 'food') return { k: c.k, op: c.op === '<' ? '<' : '>=', n: int(c.n, 0, 20, '「もし」の数') }
  if (c.k === 'night' || c.k === 'day' || c.k === 'full') return { k: c.k }
  throw new Error('「もし」の条件を選んでください')
}
function check(p) {
  if (!p || typeof p !== 'object' || !Array.isArray(p.scripts)) throw new Error('プログラムの形がちがいます')
  let total = 0
  const body = (list, depth) => {
    if (depth > 10) throw new Error('ブロックの重なりが深すぎます')
    return (Array.isArray(list) ? list : []).map(b => {
      if (++total > 300) throw new Error('ブロックが多すぎます (300個まで)')
      const t = b && String(b.t)
      if (t === 'repeat') return { t, n: int(b.n, 1, 10000, 'くり返す回数'), body: body(b.body, depth + 1) }
      if (t === 'forever') return { t, body: body(b.body, depth + 1) }
      if (t === 'until') return { t, c: cond(b.c), body: body(b.body, depth + 1) }
      if (t === 'if') return { t, c: cond(b.c), body: body(b.body, depth + 1), else: body(b.else, depth + 1) }
      if (t === 'each' || t === 'eachnear') {
        const area = t === 'each'
          ? { ...xyz(b, 1), ...xyz(b, 2) }
          : { w: int(b.w, 1, 64, '横の大きさ'), d: int(b.d, 1, 64, '奥の大きさ'), h: int(b.h, 1, 64, '高さ'), dy: int(b.dy ?? 0, -64, 64, '足元からの段') }
        if (t === 'each' && Object.values(area).some(v => typeof v === 'string')) throw new Error('範囲の座標に ~ は使えません (中のブロックで使ってください)')
        if (t === 'each' && !lax) {
          const n = (Math.abs(area.x2 - area.x1) + 1) * (Math.abs(area.y2 - area.y1) + 1) * (Math.abs(area.z2 - area.z1) + 1)
          if (n > EACH_MAX) throw new Error(`範囲が広すぎます (${n}マス。${EACH_MAX}マスまで)`)
        }
        if (t === 'eachnear' && area.w * area.d * area.h > EACH_MAX) throw new Error(`範囲が広すぎます (${area.w * area.d * area.h}マス。${EACH_MAX}マスまで)`)
        inEach++
        try {
          return { t, ...area, only: ['all', 'air', 'solid'].includes(b.only) ? b.only : 'all', order: b.order === 'up' ? 'up' : 'down', body: body(b.body, depth + 1) }
        } finally { inEach-- }
      }
      if (!Object.prototype.hasOwnProperty.call(BLOCKS, t)) throw new Error('知らないブロックが入っています')
      return { t, ...BLOCKS[t](b) }
    })
  }
  const at = s => ({ x: Math.max(0, Math.min(20000, Math.round(Number(s.x)) || 0)), y: Math.max(0, Math.min(20000, Math.round(Number(s.y)) || 0)) })
  const scripts = p.scripts.slice(0, 20).map(s => {
    if (!s || !['start', 'night', 'morning', 'item'].includes(s.on)) throw new Error('きっかけの種類がちがいます')
    return { on: s.on, ...(s.on === 'item' ? { item: nameOf(s.item, 'きっかけの物'), n: int(s.n, 1, 100000, 'きっかけの数') } : {}), ...at(s), body: body(s.body, 1) }
  })
  if (!total) throw new Error('ブロックがまだ1つもありません')
  // どこにもつながっていないブロック (動かさないが、置いた場所ごと残しておく)
  let loose = []
  lax = true
  try { loose = (Array.isArray(p.loose) ? p.loose : []).slice(0, 30).map(s => ({ ...at(s || {}), body: body(s && s.body, 1) })).filter(s => s.body.length) } finally { lax = false }
  return { name: String(p.name || '').replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, 40) || '名前のないプログラム', scripts, ...(loose.length ? { loose } : {}) }
}

// 1つのブロックだけを、決まった形に作り直す (友達の命令用)
function cleanBlock(b) {
  const t = b && String(b.t)
  if (!Object.prototype.hasOwnProperty.call(BLOCKS, t)) throw new Error('知らない命令です')
  return { t, ...BLOCKS[t](b) }
}

// ブロック1つを、読める文章にする
function label(b) { return describe({ scripts: [{ on: 'start', body: [b] }] })[1].t }
// うまくいかなかった結果か (行動は、できなかった理由も文で返すので)
const TROUBLE = /ない(よ|の|ん|$|\s|\(|。|、)|なかった|見つから|足りな|いっぱい|失敗|断られた|開かな|止めた理由|がおかしい|使い方:|わからない|広すぎ/
// できなくても、ふつうのこと (しまう物がない、まだ育っていない など)
const FINE = /手元に残す設定|^しまう物を持っていない|育った作物|まだ育|^木を\d+本切ったよ(?!.*止めた理由)|^\d+個しまったよ$/
const isTrouble = r => !r.ok || (TROUBLE.test(r.result) && !FINE.test(r.result))

function eachText(b) {
  const what = { all: 'すべてのマス', air: '空いているマス', solid: 'ブロックがあるマス' }[b.only || 'all']
  const where = b.t === 'each'
    ? `(${b.x1}, ${b.y1}, ${b.z1}) から (${b.x2}, ${b.y2}, ${b.z2}) の`
    : `今いる所から 横${b.w}×奥${b.d}×高さ${b.h} (足元から${b.dy}段) の`
  return `${where}${what}で、${b.order === 'up' ? '下' : '上'}から1つずつ`
}

// 中身を、読める文章にする (許可する前に確かめるため)
function describe(p) {
  const out = []
  const xy = (b, s = '') => `(${b['x' + s]}, ${b['y' + s]}, ${b['z' + s]})`
  const l = a => a && a.length ? a.join('・') : ''
  const c = q => q.k === 'item' ? `${q.item} が ${q.n}個${q.op === '<' ? 'より少ない' : '以上'}` : q.k === 'health' || q.k === 'food' ? `${q.k === 'health' ? '体力' : '満腹度'}が ${q.n}${q.op === '<' ? 'より少ない' : '以上'}` : { night: '夜', day: '昼', full: '持ち物がいっぱい' }[q.k]
  const T = {
    chop: b => `木 (${l(b.kinds) || '全部'}) を${b.n}本切る${b.plant ? '。苗木を植える' : ''}`, mine: b => `${xy(b)} で ${l(b.blocks) || '何でも'} を${b.n}個掘る`, collect: b => `${b.item} を${b.n}個集める`, farm: () => '畑の世話をする', fish: b => `魚を${b.n}回釣る`,
    clear: b => `${xy(b, 1)} から ${xy(b, 2)} の ${l(b.blocks) || '全部のブロック'} を壊す`, fill: b => `${xy(b, 1)} から ${xy(b, 2)} を ${b.item} で埋める`, torch: b => `${xy(b, 1)} から ${xy(b, 2)} に松明を${b.n}ブロックごとに置く`,
    goto: b => `${xy(b)} へ行く`, deposit: b => `チェスト ${xy(b)} に ${l(b.items)} をしまう (${b.keep}個残す)`, withdraw: b => `チェスト ${xy(b)} から ${b.item} を${b.n}個取り出す`, craft: b => `${b.item} を${b.n}個作る`, equip: b => `${b.item} を持つ`,
    eat: () => '食べる', sleep: () => '朝まで寝る', say: b => `「${b.text}」と話す`, wait: b => `${b.n}秒待つ`, stop: () => 'プログラムを終わる'
  }
  const walk = (list, d) => list.forEach(b => {
    if (b.t === 'each' || b.t === 'eachnear') { out.push({ d, t: eachText(b) }); walk(b.body, d + 1) } else if (b.t === 'if') { out.push({ d, t: `もし ${c(b.c)} なら` }); walk(b.body, d + 1); if (b.else.length) { out.push({ d, t: 'ちがうなら' }); walk(b.else, d + 1) } } else if (b.body) { out.push({ d, t: b.t === 'repeat' ? `${b.n}回くり返す` : b.t === 'until' ? `${c(b.c)} になるまでくり返す` : 'ずっとくり返す' }); walk(b.body, d + 1) } else out.push({ d, t: T[b.t](b) })
  })
  for (const s of p.scripts) { out.push({ d: 0, t: { start: '始めたら', night: '夜になったら', morning: '朝になったら' }[s.on] || `${s.item} が${s.n}個以上になったら` }); walk(s.body, 1) }
  return out
}

// ---------- 保存 ----------
function load() { try { const l = JSON.parse(fs.readFileSync(FILE, 'utf8')); return Array.isArray(l) ? l : [] } catch (_) { return [] } }
function store(l) { fs.writeFileSync(FILE + '.tmp', JSON.stringify(l, null, 2), 'utf8'); fs.renameSync(FILE + '.tmp', FILE) }
function save(p, id) {
  const clean = check(p)
  const l = load()
  const i = l.findIndex(x => x.id === id)
  const entry = { id: i >= 0 ? id : 'p' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6), ...clean }
  if (i >= 0) l[i] = entry
  else { if (l.length >= 100) throw new Error('保存できるのは100個までです'); l.push(entry) }
  store(l)
  return entry
}
function remove(id) { store(load().filter(x => x.id !== id)) }
const find = q => { const l = load(); return l.find(x => x.id === q) || l.find(x => x.name === q) || l.find(x => x.name.includes(q)) }

// ---------- 動かす ----------
// ブロック -> ボットの行動
function toAction(b) {
  const { t, n, item, ...rest } = b
  switch (t) {
    case 'torch': return { type: t, ...rest, interval: n }
    case 'collect': case 'fill': return { type: t, ...rest, block: item, count: n }
    case 'sleep': return { type: t, wait: true }
    default: return { type: t, ...rest, ...(item !== undefined ? { item } : {}), ...(n !== undefined ? { count: n } : {}) }
  }
}
class Stopped extends Error {}
const STUCK = 45000 // これより長く何も変わらなければ「詰まっている」と出す

class ProgramRunner {
  constructor(manager) { this.m = manager; this.run = null; this.last = null }
  get running() { return !!this.run }
  state() {
    const r = this.run
    return r ? { name: r.program.name, id: r.id || null, path: r.path, waiting: r.waiting, startedAt: r.startedAt, loops: r.loops, now: this.nowView(r), trouble: r.trouble, log: r.log.slice(-30) } : null
  }
  // 今やっていること: 何を・どこで・何回目か・止まっていないか
  nowView(r) {
    if (r.waiting && !r.handling) return { text: r.waiting, since: r.since }
    if (!r.block) return null
    const m = this.m, bot = m.bot, w = m.work
    const out = { text: label(r.block), since: r.since }
    if (!bot || !bot.entity) return { ...out, detail: 'サーバーにつながるのを待っています' }
    if (m.deathInfo || m.recovering) return { ...out, detail: '死んだので、落とした物を拾いに戻っています' }
    const d = []
    if (r.pauseWhy) d.push(r.pauseWhy)
    if (w) { d.push(w.text); if (w.done !== undefined) { out.done = w.done; out.total = w.total || 0 } }
    const g = m.going
    if (bot.pvp && bot.pvp.target) d.push('敵と戦っている')
    else if (m.eating) d.push('食べている')
    else if (bot.targetDigBlock) d.push(`${bot.targetDigBlock.name} を掘っている`)
    else if (g && g.x !== undefined) d.push(`(${g.x}, ${g.y}, ${g.z}) へ移動中`)
    if (d.length) out.detail = d.join('・')
    if (r.still > STUCK) out.stuck = `${Math.floor(r.still / 1000)}秒動いていません` + (g && g.x !== undefined ? `。(${g.x}, ${g.y}, ${g.z}) への道がないのかもしれません` : '')
    return out
  }
  // 止まっていないかを見はる: 場所・掘っている物・進み具合のどれかが変わればよい
  watch(run) {
    const bot = this.m.bot, now = Date.now()
    if (!bot || !bot.entity || !run.block || ['sleep', 'wait', 'say'].includes(run.block.t) || run.pauseWhy) { run.still = 0; run.sign = ''; return }
    const p = bot.entity.position, w = this.m.work
    const sign = [run.path, p.x.toFixed(0), p.y.toFixed(0), p.z.toFixed(0), bot.targetDigBlock ? bot.targetDigBlock.position : '', w ? w.text + w.done : '', bot.inventory.items().reduce((n, i) => n + i.count, 0)].join()
    if (sign !== run.sign) { run.sign = sign; run.stillAt = now }
    run.still = now - run.stillAt
    if (run.block.t === 'fish') run.still = Math.max(0, run.still - 45000) // 釣りは、じっと待つのがふつう
  }
  note(run, path, b, text, ok) {
    const l = run.log[run.log.length - 1]
    if (l && l.path === path && l.text === text && l.ok === ok) { l.times++; l.at = Date.now() } else run.log.push({ at: Date.now(), path, name: label(b), text: String(text).slice(0, 300), ok, times: 1 })
    if (run.log.length > 60) run.log.shift()
    if (!ok) {
      const same = run.trouble && run.trouble.path === path
      run.trouble = { path, name: label(b), text: String(text).slice(0, 300), times: same ? run.trouble.times + 1 : 1 }
    } else if (run.trouble && run.trouble.path === path) run.trouble = null
  }

  // area: 友達のプログラムのとき、伐採する木をこの範囲に限る
  start(program, { id, by, area, friend, acc } = {}) {
    const p = check(program)
    this.stop()
    if (!this.m.bot) throw new Error('ボットが接続されていません')
    if (!friend && this.m.registry && this.m.registry.onTaken) this.m.registry.onTaken(this.m.id) // 友達が使っていたら、持ち主を優先する
    this.m.goalRunner.stop()
    this.m.cancelAll()
    const run = this.run = { program: p, id, by, area, path: '', waiting: '', handling: false, startedAt: Date.now(), since: Date.now(), block: null, loops: {}, log: [], trouble: null, still: 0, sign: '', stillAt: Date.now(), pauseWhy: '', acc, seq: 0, seen: new Map(), queue: [], last: '' }
    this.last = null
    this.m.log('system', `プログラム「${p.name}」を始めます`)
    run.timer = setInterval(() => this.tick(run), 500)
    this.main(run).catch(e => { if (!(e instanceof Stopped)) { this.m.log('error', `プログラムが止まりました: ${e.message}`); this.stop('', `エラー: ${e.message}`) } })
    this.m.emitState()
  }

  stop(why = '止められた', end = '') {
    const run = this.run
    if (!run) return false
    this.run = null
    clearInterval(run.timer)
    // 終わったあとも、なぜ止まったかを見られるように残す
    this.last = { name: run.program.name, id: run.id || null, at: Date.now(), acc: run.acc, why: end || why || '終わりました', bad: /^エラー/.test(end || why), path: run.path, trouble: run.trouble, log: run.log.slice(-30) }
    if (why) this.m.log('system', `プログラム「${run.program.name}」を止めました (${why})`)
    this.m.emitState()
    return true
  }

  alive(run) { if (this.run !== run) throw new Stopped() }
  mark(run, path, b) { if (run.path !== path || b !== run.block) run.since = Date.now(); run.path = path; run.block = b || null; this.m.emitState() }

  async main(run) {
    for (let i = 0; i < run.program.scripts.length; i++) {
      if (run.program.scripts[i].on === 'start') await this.body(run, run.program.scripts[i].body, `${i}`, true)
    }
    this.alive(run)
    // 夜や朝などのきっかけがあれば、待ち続ける
    if (run.program.scripts.some(s => s.on !== 'start')) { run.waiting = 'きっかけを待っています'; if (!run.handling) this.mark(run, ''); return }
    this.stop('', '最後まで終わりました')
    this.m.log('system', `プログラム「${run.program.name}」が終わりました`)
  }

  // きっかけを見はる
  tick(run) {
    if (this.run !== run) return
    this.watch(run)
    if (this.m.manualDisconnect && !this.m.bot) return void this.stop('ボットを切断した')
    if (!this.m.bot || !this.m.bot.entity || this.m.deathInfo || this.m.recovering) return
    run.program.scripts.forEach((s, i) => {
      if (s.on === 'start') return
      const now = s.on === 'item' ? this.count(s.item) >= s.n : s.on === 'night' ? this.isNight() : !this.isNight()
      const was = run.seen.get(i)
      run.seen.set(i, now)
      // 朝は「夜から変わったとき」だけ。夜と数は、始めたときにもうそうなら、すぐ動く
      if (now && (was === false || (was === undefined && s.on !== 'morning')) && !run.queue.includes(i)) run.queue.push(i)
    })
    if (run.queue.length && !run.handling) this.handle(run).catch(e => { if (!(e instanceof Stopped)) { this.m.log('error', e.message); this.stop('', `エラー: ${e.message}`) } })
  }

  // きっかけの中身を動かす。今の仕事は中断して、終わったら続きからやり直す
  async handle(run) {
    run.handling = true
    run.seq++
    this.m.cancelAll()
    try {
      while (run.queue.length) {
        const i = run.queue.shift()
        const s = run.program.scripts[i]
        this.m.log('system', { night: '夜になりました', morning: '朝になりました', item: `${s.item}が${s.n}個になりました` }[s.on])
        await this.body(run, s.body, `${i}`, false)
      }
    } finally { run.handling = false }
    this.alive(run)
    if (run.waiting) this.mark(run, '')
  }

  // 動いてよくなるまで待つ (きっかけの処理中・死んだとき・切断中)
  async gate(run, isMain) {
    for (;;) {
      this.alive(run)
      const m = this.m
      if (m.bot && m.bot.entity && !m.deathInfo && !m.recovering && !(isMain && run.handling)) return
      await sleep(200)
    }
  }

  async body(run, list, path, isMain) {
    for (let i = 0; i < list.length; i++) {
      const b = list[i], at = `${path}.${i}`
      await this.gate(run, isMain)
      this.mark(run, at, b)
      if (b.t === 'repeat') for (let k = 0; k < b.n; k++) { run.loops[at] = [k + 1, b.n]; await this.body(run, b.body, at + '.body', isMain); await this.pause(run, 50) }
      else if (b.t === 'forever') for (let k = 1; ; k++) { run.loops[at] = [k, 0]; await this.body(run, b.body, at + '.body', isMain); await this.pause(run, 250) }
      else if (b.t === 'until') for (let k = 1; !this.test(b.c); k++) { run.loops[at] = [k, 0]; await this.body(run, b.body, at + '.body', isMain); await this.pause(run, 250); await this.gate(run, isMain) }
      else if (b.t === 'if') { const yes = this.test(b.c); await this.body(run, yes ? b.body : b.else, at + (yes ? '.body' : '.else'), isMain) }
      else if (b.t === 'each' || b.t === 'eachnear') await this.each(run, b, at, isMain)
      else if (b.t === 'stop') { this.stop('「終わる」ブロック'); this.m.cancelAll(); throw new Stopped() }
      else if (b.t === 'wait') { const end = Date.now() + b.n * 1000; while (Date.now() < end) await this.pause(run, Math.min(500, end - Date.now())); await this.gate(run, isMain) }
      else if (b.t === 'say') this.m.say(b.text)
      else await this.act(run, b, isMain, at)
    }
  }

  async pause(run, ms) { await sleep(Math.max(10, ms)); this.alive(run) }

  // 範囲の中のマスを、1つずつ順に回る。中のブロックの ~ はそのマスになる
  cellsOf(b) {
    const bot = this.m.bot
    let min, max
    if (b.t === 'each') {
      min = [Math.min(b.x1, b.x2), Math.min(b.y1, b.y2), Math.min(b.z1, b.z2)]
      max = [Math.max(b.x1, b.x2), Math.max(b.y1, b.y2), Math.max(b.z1, b.z2)]
    } else {
      const p = bot.entity.position.floored()
      const x0 = p.x - Math.floor((b.w - 1) / 2), z0 = p.z - Math.floor((b.d - 1) / 2), y0 = p.y + b.dy
      min = [x0, y0, z0]; max = [x0 + b.w - 1, y0 + b.h - 1, z0 + b.d - 1]
    }
    const ys = []
    for (let y = min[1]; y <= max[1]; y++) ys.push(y)
    if (b.order !== 'up') ys.reverse()
    const out = []
    for (const y of ys) for (let x = min[0]; x <= max[0]; x++) for (let z = min[2]; z <= max[2]; z++) out.push({ x, y, z })
    return { cells: out.slice(0, EACH_MAX), min, max }
  }

  async each(run, b, at, isMain) {
    const bot = this.m.bot
    if (!bot || !bot.entity) return
    const { cells, min, max } = this.cellsOf(b)
    this.m.log('system', `(${min.join(', ')}) から (${max.join(', ')}) の${cells.length}マスを順に回ります`)
    run.cells = run.cells || []
    const AIR = /^(air|cave_air|void_air|water|lava|short_grass|tall_grass|grass|fern|snow|fire|bubble_column)$/
    let k = 0
    for (const c of cells) {
      k++
      if (b.only !== 'all') {
        const now = this.m.bot && this.m.bot.blockAt(new Vec3(c.x, c.y, c.z))
        const empty = !now || AIR.test(now.name)
        if (b.only === 'air' ? !empty : empty) continue
      }
      run.loops[at] = [k, cells.length]
      run.cells.push(c)
      try { await this.body(run, b.body, at + '.body', isMain) } finally { run.cells.pop() }
      await this.pause(run, 30)
    }
  }

  async act(run, b, isMain, at) {
    for (;;) {
      await this.gate(run, isMain)
      const seq = run.seq, t0 = Date.now(), bot = this.m.bot
      const action = toAction(this.atCell(run, b))
      if (b.t === 'chop' && run.area) Object.assign(action, { x1: run.area.x1, y1: 0, z1: run.area.z1, x2: run.area.x2, y2: 0, z2: run.area.z2 })
      const res = await this.m.runActions([action], run.by, { fromProgram: true, announce: false })
      this.alive(run)
      // きっかけ・死亡・切断で中断されたら、同じブロックをもう一度
      if ((isMain && run.seq !== seq) || this.m.bot !== bot || this.m.deathInfo || this.m.recovering) { this.note(run, at, b, this.m.deathInfo || this.m.recovering ? '途中で死んだので、あとでやり直します' : this.m.bot !== bot ? '切断されたので、つながったらやり直します' : 'きっかけの仕事を先にするので、あとで続けます', true); await sleep(300); continue }
      // すぐ終わって同じ結果なら (木がない、道具がないなど)、少し待つ
      const r = res[0] || { ok: false, result: '始められませんでした' }
      this.note(run, at, b, r.result, !isTrouble(r))
      const text = b.t + r.result
      if (Date.now() - t0 < 1500 && text === run.last) { run.pauseWhy = '同じ結果が続いたので、5秒待っています'; this.m.emitState(); try { await this.pause(run, 5000) } finally { run.pauseWhy = '' } }
      run.last = text
      return
    }
  }

  // ~ を、今回っているマスの座標に置きかえる
  atCell(run, b) {
    const c = run.cells && run.cells[run.cells.length - 1]
    const out = { ...b }
    for (const k of Object.keys(out)) {
      const m = /^([xyz])[12]?$/.exec(k)
      if (!m || typeof out[k] !== 'string') continue
      const t = TILDE.exec(out[k])
      if (!t) continue
      if (!c) throw new Error('座標の ~ は「範囲の中のすべてのマスで」の中だけで使えます')
      out[k] = c[m[1]] + Number(t[1] || 0)
    }
    return out
  }

  // ---------- 条件 ----------
  isNight() { const t = this.m.bot.time.timeOfDay; return t >= 12542 && t < 23460 }
  count(name) { return this.m.actions.countMatch(name) }
  test(c) {
    const bot = this.m.bot
    if (!bot) return false
    const cmp = v => c.op === '<' ? v < c.n : v >= c.n
    switch (c.k) {
      case 'item': return cmp(this.count(c.item))
      case 'health': return cmp(bot.health)
      case 'food': return cmp(bot.food)
      case 'night': return this.isNight()
      case 'day': return !this.isNight()
      case 'full': return bot.inventory.emptySlotCount() === 0
    }
    return false
  }
}

module.exports = { ProgramRunner, cleanBlock, toAction, describe, label, isTrouble, check, list: load, save, remove, find }
