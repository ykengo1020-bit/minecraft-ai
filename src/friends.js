// 友達に、ボットの一部だけを使ってもらう仕組み
// ・友達は「使いたい」と申し込むだけ。パスワードは作らない (許可した端末に、合いかぎのクッキーを渡す)
// ・友達の通信は /friend という別の窓口だけ。設定・APIキー・ほかの人の会話には一切さわれない
// ・友達からの命令は、必ず allow() を通す。書いていない命令は全部ことわる
const crypto = require('crypto')
const fs = require('fs')
const { data } = require('./paths')
const programs = require('./program')

const FILE = data('friends.json')
const COOKIE = 'mcai_friend'
const sha = s => crypto.createHash('sha256').update(String(s)).digest('hex')

// 友達に許可できる命令。roam: 座標がなく、自分で歩き回るもの
const CMDS = {
  come: { name: 'こっちに来る', roam: true }, follow: { name: 'ついてくる', roam: true }, jump: { name: 'ジャンプ' }, goto: { name: '座標へ移動' },
  say: { name: 'ボットに話させる' }, eat: { name: '食べる' }, sleep: { name: '寝る', roam: true }, give: { name: 'アイテムをもらう', roam: true },
  collect: { name: '集める', roam: true }, chop: { name: '伐採', roam: true }, farm: { name: '畑の世話', roam: true }, fish: { name: '釣り', roam: true }, pickup: { name: 'アイテム回収', roam: true },
  craft: { name: 'クラフト', roam: true }, equip: { name: '持つ・着る' }, mine: { name: '同じ場所を掘る' }, deposit: { name: 'チェストにしまう' }, withdraw: { name: 'チェストから取り出す' },
  torch: { name: '松明を並べる' }, fill: { name: '範囲を埋める', risky: true }, clear: { name: '範囲を壊す', risky: true }
}
const DEFAULT_CMDS = ['come', 'follow', 'jump', 'collect', 'chop', 'farm', 'fish', 'eat', 'sleep']

const num = (v, lo, hi, d) => { const n = Math.floor(Number(v)); return v !== '' && v !== null && v !== undefined && Number.isFinite(n) ? Math.max(lo, Math.min(hi, n)) : d }
function cleanArea(a) {
  if (!a) return null
  const v = ['x1', 'z1', 'x2', 'z2'].map(k => num(a[k], -3e7, 3e7, NaN))
  if (v.some(Number.isNaN)) throw new Error('動いていい範囲の数字が足りません')
  return { x1: Math.min(v[0], v[2]), z1: Math.min(v[1], v[3]), x2: Math.max(v[0], v[2]), z2: Math.max(v[1], v[3]) }
}
// 本当に動いていい範囲: 持ち主が決めた範囲と、友達が自分で決めた範囲の、重なった所
function areaOf(acc) {
  const a = acc.perm.area, b = acc.own
  if (!a || !b) return a || b || null
  const r = { x1: Math.max(a.x1, b.x1), z1: Math.max(a.z1, b.z1), x2: Math.min(a.x2, b.x2), z2: Math.min(a.z2, b.z2) }
  return r.x1 <= r.x2 && r.z1 <= r.z2 ? r : a
}
const areaText = a => `(${a.x1}, ${a.z1})〜(${a.x2}, ${a.z2})`
function cleanPerm(p) {
  p = p || {}
  const area = cleanArea(p.area)
  const time = s => /^([01]\d|2[0-3]):[0-5]\d$/.test(String(s)) ? String(s) : null
  let hours = null
  if (p.hours) {
    if (!time(p.hours.from) || !time(p.hours.to)) throw new Error('使える時間を入れてください')
    hours = { from: p.hours.from, to: p.hours.to }
  }
  return {
    bots: [...new Set((Array.isArray(p.bots) ? p.bots : []).map(String))].slice(0, 100),
    cmds: Object.keys(CMDS).filter(c => (Array.isArray(p.cmds) ? p.cmds : []).includes(c)),
    max: num(p.max, 1, 10000, 64),
    minutes: num(p.minutes, 1, 1440, 30),
    area, hours,
    program: ['no', 'ask', 'yes'].includes(p.program) ? p.program : 'ask'
  }
}
function inHours(h, now = new Date()) {
  if (!h) return true
  const t = now.getHours() * 60 + now.getMinutes()
  const m = s => Number(s.slice(0, 2)) * 60 + Number(s.slice(3))
  const a = m(h.from), b = m(h.to)
  return a === b ? true : a < b ? t >= a && t < b : t >= a || t < b // 22:00〜6:00 のような、日をまたぐ時間もよい
}
const inArea = (a, x, z, pad = 0) => x >= a.x1 - pad && x <= a.x2 + 1 + pad && z >= a.z1 - pad && z <= a.z2 + 1 + pad
const label = s => String(s || '').normalize('NFKC').replace(/[\u0000-\u001f\u007f<>"'&]/g, '').replace(/[\u200b-\u200f\u202a-\u202e\u2066-\u2069]/g, '').trim().slice(0, 20)
const mcName = s => /^[A-Za-z0-9_]{3,16}$/.test(String(s || '')) ? String(s) : ''

// 友達の送ってきた命令を、決まった形に作り直す (よけいな項目は捨てる)
function cleanAction(d) {
  const t = d && String(d.t)
  if (!Object.prototype.hasOwnProperty.call(CMDS, t)) throw new Error('その命令は使えません')
  if (t === 'come' || t === 'follow' || t === 'jump') return { t }
  if (t === 'give') { const c = programs.cleanBlock({ t: 'equip', item: d.item }); return { t, item: c.item, n: num(d.n, 1, 2304, 1) } }
  return programs.cleanBlock({ ...d, t })
}

// 記録に残す細かい内容。どこで何をしたかを、あとで見て分かる形にする
function detail(b) {
  const s = [], at = f => `(${b['x' + f]}, ${b['y' + f]}, ${b['z' + f]})`
  if (b.x !== undefined) s.push(at('')); if (b.x1 !== undefined) s.push(at('1') + '〜' + at('2'))
  for (const k of ['item', 'items', 'blocks', 'kinds', 'text', 'n']) { const v = Array.isArray(b[k]) ? b[k].join('・') : b[k]; if (v !== undefined && v !== '') s.push(k === 'n' ? `${v}` : v) }
  return s.length ? ' ' + s.join(' ') : ''
}

class Friends {
  constructor({ io, bots, getConfig, log }) {
    this.io = io // 自分の画面 (/) に知らせるため
    this.bots = bots
    this.getConfig = getConfig
    this.logOut = log || (() => {})
    this.runs = new Map() // botId -> { acc, what, at, inside, done }
    this.asks = [] // 許可を待っているプログラム { id, acc, bot, program, at }
    this.joins = new Map() // ip -> [時刻]
    this.last = new Map() // accId -> 最後に命令した時刻
    this.load()
    this.ns = io.of('/friend')
    this.ns.use((s, next) => this.guard(s, next))
    this.ns.on('connection', s => this.connect(s))
    this.timer = setInterval(() => this.tick(), 500)
    if (this.timer.unref) this.timer.unref()
  }

  // ---------- 保存 ----------
  load() {
    let d = {}
    try { d = JSON.parse(fs.readFileSync(FILE, 'utf8')) || {} } catch (_) {}
    this.enabled = !!d.enabled
    this.paused = !!d.paused
    this.accounts = (Array.isArray(d.accounts) ? d.accounts : []).filter(a => a && a.id && a.hash)
    this.history = (Array.isArray(d.history) ? d.history : []).slice(-300)
  }
  save() {
    try {
      fs.writeFileSync(FILE + '.tmp', JSON.stringify({ enabled: this.enabled, paused: this.paused, accounts: this.accounts, history: this.history.slice(-300) }, null, 1))
      fs.renameSync(FILE + '.tmp', FILE)
    } catch (e) { this.logOut('error', `友達の設定を保存できませんでした: ${e.message}`) }
  }
  note(acc, text) {
    this.history.push({ at: Date.now(), name: acc ? acc.name : '', text: String(text).slice(0, 200) })
    if (this.history.length > 300) this.history.shift()
    this.save()
    this.changed()
  }
  changed() {
    clearTimeout(this._c)
    this._c = setTimeout(() => this.io.emit('friends', this.state()), 60)
  }

  // ---------- 申し込み ----------
  tokenOf(req) {
    const m = String(req.headers.cookie || '').match(new RegExp(`(?:^|;\\s*)${COOKIE}=([\\w-]{40,60})`))
    return m ? m[1] : null
  }
  accountOf(req) {
    const t = this.tokenOf(req)
    if (!t) return null
    const h = sha(t)
    return this.accounts.find(a => a.hash === h && !a.far) || null
  }

  // POST /friend-join { name, mc } (同じWi-Fiから)
  join(req, res, body) {
    if (this.accountOf(req)) return res.json({ ok: true })
    const token = crypto.randomBytes(32).toString('base64url')
    try { this.enroll({ ip: req.socket.remoteAddress, ua: req.headers['user-agent'], hash: sha(token), name: body && body.name, mc: body && body.mc }) } catch (e) { return res.status(e.status || 400).json({ ok: false, error: e.message }) }
    res.set('Set-Cookie', `${COOKIE}=${token}; Path=/; Max-Age=${180 * 86400}; HttpOnly; SameSite=Strict`)
    res.json({ ok: true })
  }
  // 申し込みを受け取る。far: 中継役から (別のWi-Fi)。そのときは招待リンクが必要
  enroll({ ip, ua, hash, old, name, mc, far = false, invited = false }) {
    const no = (status, m) => { throw Object.assign(new Error(m), { status }) }
    if (!this.enabled) no(403, '今は受付していません')
    if (old && this.accounts.some(a => a.hash === old && !!a.far === far)) return { ok: true, have: true }
    const now = Date.now()
    const recent = (this.joins.get(ip) || []).filter(t => now - t < 10 * 60000)
    if (recent.length >= 5) no(429, '何度も申し込んだので、10分ほど待ってください')
    const count = () => { recent.push(now); if (this.joins.size > 2000) this.joins.clear(); this.joins.set(ip, recent) }
    if (far && !invited) { count(); no(403, '招待リンクがちがうか、古くなっています。持ち主から新しいリンクをもらって開いてください') }
    if (!/^[0-9a-f]{64}$/.test(String(hash))) no(400, '申し込めませんでした')
    name = label(name)
    if (!name) no(400, '名前を入れてください')
    if (mc && !mcName(mc)) no(400, 'マイクラの名前は、英数字と _ で3〜16文字です')
    if (this.accounts.filter(a => a.status === 'pending').length >= 20) no(429, '今は申し込みがいっぱいです')
    count()
    const acc = { id: 'f' + crypto.randomBytes(6).toString('hex'), name, mc: mcName(mc), hash, far, status: 'pending', created: now, lastSeen: now, agent: require('./remote').deviceName(ua), perm: cleanPerm({ cmds: DEFAULT_CMDS }) }
    this.accounts.push(acc)
    this.note(acc, far ? '別のWi-Fiから、使いたいと申し込みました' : '使いたいと申し込みました')
    this.io.emit('friends:new', { name })
    return { ok: true }
  }

  // ---------- 友達の通信 ----------
  guard(socket, next) {
    if (!this.enabled) return next(new Error('off'))
    const req = socket.request
    // 同じページからの最初の通信には Origin が付かないことがある。ほかのサイトからなら必ず付くので、付いていて違うときだけ断る
    if (req.headers.origin) { let host = ''; try { host = new URL(req.headers.origin).host } catch (_) {} if (host !== req.headers.host) return next(new Error('origin')) }
    const acc = this.accountOf(req)
    if (!acc) return next(new Error('join'))
    socket.data.acc = acc.id
    next()
  }
  find(id) { return this.accounts.find(a => a.id === id) }
  // つながっている友達の全部 (同じWi-Fi + 中継役)
  sockets() { return [...this.ns.sockets.values(), ...(this.relay ? this.relay.links.values() : [])] }

  connect(socket) {
    const me = () => this.find(socket.data.acc)
    const a = me()
    if (a) { a.lastSeen = Date.now(); this.save(); this.changed() }
    socket.on('disconnect', () => this.changed())
    // どの命令も、ここで断られたら何も起きない
    const on = (ev, fn) => socket.on(ev, (d, cb) => {
      const reply = typeof cb === 'function' ? cb : () => {}
      try {
        const acc = me()
        if (!acc) throw new Error('もう一度申し込んでください')
        const now = Date.now()
        if (now - (this.last.get(acc.id) || 0) < 400) throw new Error('少し待ってから、もう一度押してください')
        this.last.set(acc.id, now)
        reply({ ok: true, ...(fn(acc, d && typeof d === 'object' ? d : {}) || {}) })
      } catch (e) { reply({ ok: false, error: e.message }) }
    })
    on('do', (acc, d) => this.act(acc, String(d.botId), cleanAction(d.action)))
    // アイテムの絵。使っていいボットが今持っている物だけ
    socket.on('icons', (d, cb) => {
      if (typeof cb !== 'function') return
      const acc = me()
      if (!acc || acc.status !== 'ok' || !this.icons || !Array.isArray(d)) return cb({})
      const have = new Set(acc.perm.bots.map(id => this.bots.get(id)).filter(m => m && m.bot && m.bot.inventory).flatMap(m => m.bot.inventory.slots.filter(Boolean).map(i => i.name)))
      cb(this.icons(d.slice(0, 50).map(String).filter(n => have.has(n))))
    })
    on('stop', (acc, d) => {
      const m = this.usable(acc, String(d.botId), true)
      const r = this.runs.get(m.id)
      if (!r || r.acc !== acc.id) throw new Error('自分が頼んだ仕事だけ止められます')
      this.stopRun(m.id, '友達が止めた')
      this.note(acc, `${m.name} を止めた`)
    })
    // 友達が、自分で範囲を決める。持ち主が決めた範囲より外には広げられない
    on('area', (acc, d) => {
      if (acc.status !== 'ok') throw new Error('まだ許可されていません')
      const a = cleanArea(d.area), lim = acc.perm.area
      if (a && lim && (a.x1 < lim.x1 || a.z1 < lim.z1 || a.x2 > lim.x2 || a.z2 > lim.z2)) throw new Error(`持ち主が決めた範囲 ${areaText(lim)} の中にしてください`)
      this.stopAll(r => r.acc === acc.id, '範囲を変えた')
      acc.own = a
      this.note(acc, a ? `動く範囲を ${areaText(a)} にした` : '自分で決めた範囲をなくした')
    })
    on('program', (acc, d) => {
      const m = this.usable(acc, String(d.botId))
      if (acc.perm.program === 'no') throw new Error('プログラムは使えない設定です')
      const p = programs.check(d.program)
      this.allowProgram(acc, m, p)
      if (acc.perm.program === 'yes') { this.startProgram(acc, m, p); return { started: true } }
      if (this.asks.filter(q => q.acc === acc.id).length >= 3) throw new Error('許可待ちのプログラムは3つまでです')
      this.asks.push({ id: 'q' + crypto.randomBytes(6).toString('hex'), acc: acc.id, bot: m.id, program: p, at: Date.now() })
      this.note(acc, `プログラム「${p.name}」を ${m.name} で動かしたい`)
      this.io.emit('friends:new', { name: acc.name, program: p.name })
      return { started: false }
    })
    this.push(socket)
  }

  // ---------- 許可の判定 ----------
  usable(acc, botId, stopping = false) {
    if (!this.enabled || acc.status !== 'ok') throw new Error('まだ許可されていません')
    if (!stopping && this.paused) throw new Error('今は全員おやすみ中です')
    if (!stopping && !inHours(acc.perm.hours)) throw new Error(`使えるのは ${acc.perm.hours.from}〜${acc.perm.hours.to} です`)
    if (!acc.perm.bots.includes(botId)) throw new Error('そのボットは使えません')
    const m = this.bots.get(botId)
    if (!m) throw new Error('そのボットは今いません')
    if (!m.bot || !m.bot.entity) throw new Error('ボットが今つながっていません')
    return m
  }

  // 1つの命令が、許可の中におさまっているか
  allow(acc, b) {
    const p = acc.perm
    if (!Object.prototype.hasOwnProperty.call(CMDS, b.t) || !p.cmds.includes(b.t)) throw new Error(`「${(CMDS[b.t] || { name: b.t }).name}」は使えない設定です`)
    const over = n => { if (n > p.max) throw new Error(`一度にできるのは${p.max}までです`) }
    if (['chop', 'mine', 'collect', 'fish', 'craft', 'withdraw', 'give'].includes(b.t)) over(b.n)
    if (b.t === 'clear' || b.t === 'fill') over([['x1', 'x2'], ['y1', 'y2'], ['z1', 'z2']].reduce((n, [i, j]) => n * (Math.abs(b[i] - b[j]) + 1), 1))
    if (b.t === 'torch') over((Math.floor(Math.abs(b.x1 - b.x2) / b.n) + 1) * (Math.floor(Math.abs(b.z1 - b.z2) / b.n) + 1))
    const area = areaOf(acc)
    if (area) {
      const pts = b.x1 !== undefined ? [[b.x1, b.z1], [b.x2, b.z2]] : b.x !== undefined ? [[b.x, b.z]] : []
      if (pts.some(([x, z]) => x < area.x1 || x > area.x2 || z < area.z1 || z > area.z2)) throw new Error(`動いていい範囲 ${areaText(area)} の外です`)
    }
  }
  allowProgram(acc, m, p) {
    let roam = false
    const walk = l => l.forEach(b => {
      if (b.body) { walk(b.body); if (b.else) walk(b.else); return }
      if (b.t === 'wait' || b.t === 'stop') return
      this.allow(acc, b)
      if (CMDS[b.t].roam) roam = true
    })
    p.scripts.forEach(s => walk(s.body))
    if (roam) this.needInside(acc, m)
  }
  needInside(acc, m) {
    const pos = m.bot.entity.position
    if (areaOf(acc) && !inArea(areaOf(acc), pos.x, pos.z)) throw new Error('ボットが、動いていい範囲の外にいます')
  }
  // ほかの人の仕事をじゃましない
  free(acc, m) {
    const r = this.runs.get(m.id)
    if (r && r.acc === acc.id) return
    if (r || m.program.running || m.goalRunner.active || m.teamBusy() || (m.mode && m.mode.name !== 'idle')) throw new Error('ボットは今、別の仕事をしています')
  }

  // ---------- 動かす ----------
  act(acc, botId, b) {
    const m = this.usable(acc, botId)
    this.allow(acc, b)
    if (b.t === 'say') { m.say(`友達の${acc.name}「${b.text}」`) /* 名前から始めると「/op」のような名前がコマンドになるので */; this.note(acc, `${m.name} に話させた: ${b.text}`); return }
    if (CMDS[b.t].roam) this.needInside(acc, m)
    this.free(acc, m)
    const a = { ...programs.toAction(b) }
    if (b.t === 'come' || b.t === 'follow' || b.t === 'give') {
      if (!acc.mc) throw new Error('マイクラの名前が登録されていません')
      a.player = acc.mc
      if (!m.actions.findPlayer(acc.mc)) throw new Error(`ボットの近くに ${acc.mc} がいません`)
    }
    // 伐採は、範囲の中の木だけに限る
    if (b.t === 'chop' && areaOf(acc)) Object.assign(a, { x1: areaOf(acc).x1, y1: 0, z1: areaOf(acc).z1, x2: areaOf(acc).x2, y2: 0, z2: areaOf(acc).z2 })
    const what = CMDS[b.t].name
    const run = this.begin(acc, m, what)
    this.note(acc, `${m.name} に「${what}」${detail(b)}`)
    m.runActions([a], acc.mc || acc.name, { fromFriend: true, announce: false }).then(res => {
      run.done = true
      if (res && res[0]) this.tell(acc.id, res[0].result, res[0].ok)
    }, e => { run.done = true; this.tell(acc.id, e.message, false) })
  }
  startProgram(acc, m, p) {
    this.free(acc, m)
    const run = this.begin(acc, m, `プログラム「${p.name}」`)
    try { m.program.start(p, { by: acc.mc || acc.name, area: areaOf(acc), friend: true, acc: acc.id }) } catch (e) { this.runs.delete(m.id); throw e }
    run.program = m.program.run
    run.done = true
    this.note(acc, `${m.name} でプログラム「${p.name}」を始めた`)
  }
  begin(acc, m, what) {
    const pos = m.bot.entity.position
    const run = { acc: acc.id, what, at: Date.now(), done: false, inside: !!areaOf(acc) && inArea(areaOf(acc), pos.x, pos.z) }
    this.runs.set(m.id, run)
    return run
  }
  stopRun(botId, why) {
    const r = this.runs.get(botId)
    if (!r) return
    this.runs.delete(botId)
    this.changed()
    const m = this.bots.get(botId)
    if (m) { m.program.stop(why); m.runId++; m.cancelAll() }
    this.tell(r.acc, `止まりました (${why})`, false)
  }
  stopAll(filter = () => true, why = '持ち主が止めた') { for (const [id, r] of [...this.runs]) if (filter(r)) this.stopRun(id, why) }
  // 持ち主やAIが別の命令を出したら、友達の仕事ではなくなる
  taken(botId) { const r = this.runs.get(botId); if (r) { this.runs.delete(botId); this.changed(); this.tell(r.acc, 'ボットの持ち主が、別の命令を出しました', false) } }

  // 見はり: 許可・時間・範囲から外れたら止める
  tick() {
    for (const [id, r] of [...this.runs]) {
      const m = this.bots.get(id), acc = this.find(r.acc)
      if (!m || !m.bot || !m.bot.entity) { if (!m || (m.manualDisconnect && !m.bot)) this.runs.delete(id); continue }
      if (r.done && !m.program.running && (!m.mode || m.mode.name === 'idle')) { this.runs.delete(id); this.changed(); continue }
      if (!acc || acc.status !== 'ok' || this.paused || !this.enabled) { this.stopRun(id, '許可がなくなった'); continue }
      if (!inHours(acc.perm.hours)) { this.stopRun(id, '使える時間が終わった'); continue }
      if (Date.now() - r.at > acc.perm.minutes * 60000) { this.stopRun(id, `1回は${acc.perm.minutes}分まで`); continue }
      if (areaOf(acc)) {
        const p = m.bot.entity.position
        if (inArea(areaOf(acc), p.x, p.z)) r.inside = true
        else if (r.inside && !inArea(areaOf(acc), p.x, p.z, 2)) this.stopRun(id, '動いていい範囲から出た')
      }
    }
    for (const s of this.sockets()) this.push(s)
  }

  tell(accId, text, ok) { for (const s of this.sockets()) if (s.data.acc === accId) s.emit('result', { text: String(text), ok: !!ok, at: Date.now() }) }

  // 友達に見せる物だけを選んで送る
  view(acc) {
    const base = { name: acc.name, mc: acc.mc, status: acc.status, paused: this.paused }
    if (acc.status !== 'ok') return base
    const p = acc.perm
    return {
      ...base,
      perm: { cmds: p.cmds.map(c => ({ id: c, name: CMDS[c].name })), max: p.max, minutes: p.minutes, area: areaOf(acc), hours: p.hours, program: p.program },
      limit: p.area, own: acc.own || null,
      now: inHours(p.hours),
      asks: this.asks.filter(q => q.acc === acc.id).map(q => ({ name: q.program.name, bot: q.bot })),
      bots: p.bots.map(id => this.bots.get(id)).filter(Boolean).map(m => {
        const st = m.getState(), r = this.runs.get(m.id), on = st.status === 'connected' && !!m.bot && !!m.bot.entity
        const busy = !!r || m.program.running || m.goalRunner.active || m.teamBusy() || (m.mode && m.mode.name !== 'idle')
        return {
          id: m.id, username: m.botCfg.username, on, mine: !!r && r.acc === acc.id, busy: on && !!busy, what: r && r.acc === acc.id ? r.what : '',
          ...(on ? {
            health: Math.round(m.bot.health), food: Math.round(m.bot.food), pos: { x: Math.floor(m.bot.entity.position.x), y: Math.floor(m.bot.entity.position.y), z: Math.floor(m.bot.entity.position.z) },
            night: m.program.isNight(), inv: this.invView(m),
            prog: r && r.acc === acc.id && m.program.running ? m.program.state() : null,
            progEnd: !m.program.running && m.program.last && m.program.last.acc === acc.id ? m.program.last : null
          } : {}),
          places: { chests: m.places('chest'), beds: m.places('bed') }
        }
      })
    }
  }
  // 持ち物。マイクラの画面と同じ並び (上の27マス + 手元の9マス) で渡す
  invView(m) {
    const s = m.bot.inventory.slots, one = i => { const it = s[i]; if (!it) return null; const v = m.itemView(it); return { ...v, displayName: (this.names && this.names()[v.name]) || v.displayName } }
    return { slots: Array.from({ length: 36 }, (_, i) => one(i + 9)), armor: [5, 6, 7, 8].map(one), off: one(45), hand: m.bot.quickBarSlot }
  }
  push(socket) {
    // 中継役は使える量に限りがあるので、1秒に1回まで
    if (socket.data.relay && socket.data.sent && Date.now() - socket.data.at < 1000) return
    const acc = this.find(socket.data.acc)
    if (!acc) { socket.emit('gone'); return void socket.disconnect(true) }
    const v = this.view(acc)
    // 前の版の画面のための形 (中継役を置き直すまで)
    if (socket.data.old && v.bots) for (const b of v.bots) if (b.on) { b.items = b.inv.slots.filter(Boolean).map(i => ({ name: i.name, count: i.count })); b.path = b.prog ? b.prog.path : '' }
    const key = JSON.stringify(v)
    if (socket.data.sent !== key) { socket.data.sent = key; socket.data.at = Date.now(); socket.emit('me', v) }
  }

  // ---------- 持ち主の操作 ----------
  decide(id, ok, perm) {
    const acc = this.find(id)
    if (!acc) throw new Error('その友達は見つかりません')
    if (ok) {
      const p = cleanPerm(perm)
      if (!p.bots.length) throw new Error('使っていいボットを1つ以上選んでください')
      if (!p.cmds.length) throw new Error('使っていい命令を1つ以上選んでください')
      const first = acc.status !== 'ok'
      acc.perm = p
      const w = p.area, o = acc.own
      if (o && w && (o.x1 > w.x2 || o.x2 < w.x1 || o.z1 > w.z2 || o.z2 < w.z1)) acc.own = null // 重なる所がなくなった
      acc.status = 'ok'
      this.stopAll(r => r.acc === id, '許可の内容が変わった')
      this.asks = this.asks.filter(q => q.acc !== id || p.bots.includes(q.bot))
      this.note(acc, first ? '許可しました' : '許可の内容を変えました')
    } else {
      acc.status = 'blocked'
      this.stopAll(r => r.acc === id, '許可がなくなった')
      this.asks = this.asks.filter(q => q.acc !== id)
      this.note(acc, '使えないようにしました')
    }
  }
  remove(id) {
    const acc = this.find(id)
    if (!acc) return
    this.stopAll(r => r.acc === id, '許可がなくなった')
    this.accounts = this.accounts.filter(a => a.id !== id)
    this.asks = this.asks.filter(q => q.acc !== id)
    this.note(acc, '一覧から消しました')
  }
  answer(askId, ok) {
    const q = this.asks.find(x => x.id === askId)
    if (!q) throw new Error('そのプログラムは、もうありません')
    const acc = this.find(q.acc)
    if (ok) {
      const m = this.usable(acc, q.bot)
      this.allowProgram(acc, m, q.program)
      this.startProgram(acc, m, q.program)
      this.tell(acc.id, `プログラム「${q.program.name}」が許可されました`, true)
    } else { this.note(acc, `プログラム「${q.program.name}」をことわりました`); this.tell(acc.id, `プログラム「${q.program.name}」はことわられました`, false) }
    this.asks = this.asks.filter(x => x !== q)
    this.changed()
  }
  pause(on) {
    this.paused = !!on
    if (on) this.stopAll()
    this.note(null, on ? '全員を止めました' : '全員の停止を解除しました')
  }
  setEnabled(on) {
    this.enabled = !!on
    if (!on) { this.stopAll(); for (const s of this.sockets()) s.disconnect(true, 'off') }
    this.save(); this.changed()
  }

  state() {
    const online = new Set(this.sockets().map(s => s.data.acc))
    const nameOf = id => { const m = this.bots.get(id); return m ? m.botCfg.username : '(いないボット)' }
    return {
      enabled: this.enabled, paused: this.paused,
      cmds: Object.entries(CMDS).map(([id, c]) => ({ id, name: c.name, risky: !!c.risky })), defaults: cleanPerm({ cmds: DEFAULT_CMDS }),
      accounts: this.accounts.map(a => ({ id: a.id, name: a.name, mc: a.mc, status: a.status, far: !!a.far, agent: a.agent, created: a.created, lastSeen: a.lastSeen, online: online.has(a.id), perm: a.perm, own: a.own || null })),
      asks: this.asks.map(q => ({ id: q.id, name: (this.find(q.acc) || {}).name, bot: nameOf(q.bot), title: q.program.name, at: q.at, lines: programs.describe(q.program) })),
      runs: [...this.runs].map(([id, r]) => ({ bot: nameOf(id), name: (this.find(r.acc) || {}).name, what: r.what })),
      history: this.history.slice(-60).reverse()
    }
  }
}

module.exports = { Friends, CMDS, cleanPerm, cleanAction, inHours }
