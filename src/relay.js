// 別のWi-Fiの友達とつなぐ: 自分のCloudflareに置いた中継役へ、このアプリの方からつなぎに行く
// ・中継役から来るのは、友達の申し込みと命令だけ。ここに書いていない種類は全部捨てる
// ・許可の判定は friends.js (同じWi-Fiのときと同じもの)
const crypto = require('crypto')
const fs = require('fs')
const path = require('path')
const { exec } = require('child_process')
const WebSocket = require('ws')
const { APP_ROOT, data } = require('./paths')

const FILE = data('relay.json')
const DIR = data('relay-build')
const PUB = ['friend.html', 'friend.js', 'program-maker.html', 'icons.js', 'style.css', 'logo.png', 'favicon.png']
const sha = s => crypto.createHash('sha256').update(s).digest('hex')
const rand = n => crypto.randomBytes(n).toString('base64url')
const goodUrl = u => { try { const x = new URL(u); return x.protocol === 'https:' || (process.env.MCAI_RELAY_TEST && ['127.0.0.1', 'localhost'].includes(x.hostname)) ? x.origin : '' } catch (_) { return '' } }

// friends.js から見ると、socket.io のつながりと同じ形
class Link {
  constructor(relay, c, acc) { this.relay = relay; this.c = c; this.data = { acc, relay: true }; this.on_ = {} }
  on(ev, f) { this.on_[ev] = f }
  emit(ev, d) { this.relay.send({ t: 'emit', c: this.c, ev, d }) }
  disconnect(_, why = 'gone') { this.relay.send({ t: 'close', c: this.c, m: why }); this.end() }
  end() { if (this.relay.links.delete(this.c) && this.on_.disconnect) this.on_.disconnect() }
}

class Relay {
  constructor({ friends, onState, log }) {
    this.friends = friends
    this.onState = onState || (() => {})
    this.log = log || (() => {})
    this.links = new Map()
    this.status = 'off' // off | connecting | on | error
    this.error = ''
    this.tries = 0
    let d = {}
    try { d = JSON.parse(fs.readFileSync(FILE, 'utf8')) || {} } catch (_) {}
    this.d = { on: !!d.on, url: goodUrl(d.url), key: d.key || rand(32), invite: d.invite || rand(12), worker: d.worker || '' }
    friends.relay = this
    this.timer = setInterval(() => this.beat(), 25000)
    if (this.timer.unref) this.timer.unref()
  }
  save() { fs.writeFileSync(FILE + '.tmp', JSON.stringify(this.d, null, 1)); fs.renameSync(FILE + '.tmp', FILE) }
  changed() { this.onState(this.state()) }
  state() {
    return { on: this.d.on, url: this.d.url, status: this.status, error: this.error, link: this.d.url ? `${this.d.url}/friend.html#i=${this.d.invite}` : '', old: !!this.d.url && this.d.worker !== this.workerHash(), setting: !!this.watching }
  }

  // ---------- 中継役を置く ----------
  files() {
    if (this._files) return this._files
    const R = path.join(APP_ROOT, 'relay'), f = {}
    for (const n of PUB) f['site/' + n] = fs.readFileSync(path.join(APP_ROOT, 'public', n))
    f['site/socket.io/socket.io.js'] = fs.readFileSync(path.join(R, 'io.js'))
    f['site/_headers'] = fs.readFileSync(path.join(R, '_headers'))
    f['worker.js'] = fs.readFileSync(path.join(R, 'worker.js'))
    f['setup.js'] = fs.readFileSync(path.join(R, 'setup.js'))
    return (this._files = f)
  }
  hashOf(ok) { return sha(Object.entries(this.files()).filter(([n]) => ok(n)).map(([n, b]) => n + sha(b)).join()) }
  // 中継役のプログラムが変わったときだけ、置き直しが必要。画面のファイルは、つないだときに送る
  workerHash() { try { return this._wh || (this._wh = this.hashOf(n => n === 'worker.js')) } catch (_) { return this.d.worker } }
  siteHash() { return this._sh || (this._sh = this.hashOf(n => n.startsWith('site/') && n !== 'site/_headers')) }
  sendSite(have) {
    if (have === this.siteHash()) return
    const files = Object.fromEntries(Object.entries(this.files()).filter(([n]) => n.startsWith('site/') && n !== 'site/_headers').map(([n, b]) => [n.slice(5), Buffer.from(b).toString('base64')]))
    this.send({ t: 'site', hash: this.siteHash(), files })
    this.log('info', '友達の画面を新しくしました')
  }
  prepare() {
    this.save() // かぎを先に残す (置いたあとでなくすと、つながらなくなる)
    fs.rmSync(path.join(DIR, 'site'), { recursive: true, force: true })
    const f = {
      ...this.files(),
      'wrangler.json': JSON.stringify({
        name: 'minecraft-ai-relay', main: 'worker.js', compatibility_date: '2026-12-01', workers_dev: true, preview_urls: false,
        assets: { directory: './site', html_handling: 'none', not_found_handling: 'none', binding: 'ASSETS', run_worker_first: true },
        durable_objects: { bindings: [{ name: 'ROOM', class_name: 'Room' }] }, migrations: [{ tag: 'v1', new_sqlite_classes: ['Room'] }],
        vars: { HOST_HASH: sha(this.d.key) } // かぎそのものは送らない
      }, null, 2),
      'setup.bat': ['@echo off', 'cd /d "%~dp0"', 'title Minecraft AI relay', 'chcp 65001 > nul', 'where node > nul 2>&1', 'if errorlevel 1 (', '  echo [!] Node.js is not installed. Install it from https://nodejs.org/ and try again.', '  start https://nodejs.org/', '  pause', '  exit', ')', 'node setup.js', 'pause', 'exit', ''].join('\r\n')
    }
    for (const [n, b] of Object.entries(f)) { const p = path.join(DIR, n); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, b) }
    try { fs.unlinkSync(path.join(DIR, 'result.json')) } catch (_) {}
  }
  setup() {
    this.prepare()
    if (process.platform !== 'win32') throw new Error(`この機能はWindows用です (${DIR})`)
    exec('start "" "setup.bat"', { cwd: DIR, windowsHide: true }, e => { if (e) { this.error = '黒い画面を開けませんでした'; this.changed() } })
    this.watch()
  }
  watch() {
    clearInterval(this.watching)
    const hash = this.workerHash(), until = Date.now() + 30 * 60000
    this.watching = setInterval(() => {
      let url = ''
      try { for (const l of fs.readFileSync(path.join(DIR, 'result.json'), 'utf8').split('\n')) { if (!l.trim()) continue; const d = JSON.parse(l); if (d.type === 'deploy') url = goodUrl((d.targets || []).find(t => /\.workers\.dev/.test(t))) || url } } catch (_) {}
      if (!url && Date.now() < until) return
      clearInterval(this.watching); this.watching = null
      if (url) { Object.assign(this.d, { url, worker: hash, on: true }); this.save(); this.tries = 0; this.log('info', '中継役を置きました'); this.apply(true) }
      this.changed()
    }, 1500)
    if (this.watching.unref) this.watching.unref()
    this.changed()
  }

  // ---------- 持ち主の操作 ----------
  set(on) {
    if (on && !this.d.url) throw new Error('先に中継役を置いてください')
    this.d.on = !!on; this.save(); this.tries = 0; this.apply()
  }
  newInvite() { this.d.invite = rand(12); this.save(); this.changed() }

  // ---------- つなぐ ----------
  apply(fresh) {
    const want = this.d.on && !!this.d.url && this.friends.enabled
    if (!want || fresh) this.close()
    if (want && !this.ws) this.connect()
    else this.changed()
  }
  close() {
    clearTimeout(this.retry)
    const w = this.ws
    this.ws = null
    this.status = 'off'; this.error = ''
    for (const l of [...this.links.values()]) l.end()
    if (w) { try { w.close(1000) } catch (_) {} setTimeout(() => { try { w.terminate() } catch (_) {} }, 2000).unref() }
  }
  connect() {
    clearTimeout(this.retry)
    this.status = 'connecting'; this.changed()
    this.hello = false
    const w = this.ws = new WebSocket(this.d.url.replace(/^http/, 'ws') + '/host', { headers: { Authorization: 'Bearer ' + this.d.key }, handshakeTimeout: 15000, maxPayload: 1 << 20, perMessageDeflate: false })
    let fatal = ''
    w.on('open', () => { if (w !== this.ws) return; this.seen = Date.now(); this.tries = 0; this.status = 'on'; this.error = ''; this.changed() })
    w.on('unexpected-response', (_, res) => { fatal = res.statusCode === 403 ? '中継役のかぎが合いません。「中継役を置き直す」を押してください' : res.statusCode === 404 ? '中継役がまだ準備中です' : `中継役が ${res.statusCode} を返しました`; w.terminate() })
    w.on('error', () => {})
    w.on('message', m => { if (w !== this.ws) return; this.seen = Date.now(); const s = String(m); if (s === 'pong') return; let d; try { d = JSON.parse(s) } catch (_) { return } try { this.receive(d) } catch (e) { this.log('error', `中継: ${e.message}`) } })
    w.on('close', code => {
      if (w !== this.ws) return
      this.ws = null
      for (const l of [...this.links.values()]) l.end()
      this.status = 'error'
      this.error = code === 4001 ? '別のパソコンのアプリが、同じ中継役を使い始めました' : fatal || '中継役につながりません。自動でもう一度ためします'
      this.changed()
      if (code === 4001) return // 取り合いにならないように、自動ではつなぎ直さない
      this.retry = setTimeout(() => this.apply(), Math.min(60000, 2000 * 2 ** this.tries++))
      if (this.retry.unref) this.retry.unref()
    })
  }
  beat() {
    const w = this.ws
    if (!w || w.readyState !== 1) return
    if (Date.now() - this.seen > 70000) return w.terminate() // 切れたことに気づけないとき
    w.send('ping')
  }
  send(d) { if (this.ws && this.ws.readyState === 1) this.ws.send(JSON.stringify(d)) }

  receive(d) {
    const c = String(d.c || '')
    if (d.t === 'hello') { this.hello = true; return this.sendSite(String(d.site || '')) }
    if (d.t === 'join') {
      let r
      try {
        const a = Buffer.from(sha(String(d.invite || ''))), b = Buffer.from(sha(this.d.invite))
        r = this.friends.enroll({ ip: 'relay:' + d.ip, ua: d.ua, hash: String(d.hash), old: String(d.old || ''), name: d.name, mc: d.mc, far: true, invited: crypto.timingSafeEqual(a, b) })
      } catch (e) { r = { ok: false, error: e.message } }
      return this.send({ t: 'joined', r: d.r, ...r })
    }
    if (d.t === 'open') {
      const acc = this.friends.enabled && this.friends.accounts.find(a => a.hash === d.hash && a.far)
      if (!acc) return this.send({ t: 'close', c, m: this.friends.enabled ? 'join' : 'off' })
      const l = new Link(this, c, acc.id)
      l.data.old = !this.hello // 中継役が前の版で、友達の画面も古いまま
      this.links.set(c, l)
      if (this.hello) l.emit('ver', this.siteHash())
      return this.friends.connect(l)
    }
    const l = this.links.get(c)
    if (!l) return
    if (d.t === 'bye') return l.end()
    if (d.t === 'msg' && ['do', 'stop', 'program', 'icons', 'area'].includes(d.ev) && l.on_[d.ev]) l.on_[d.ev](d.d, x => this.send({ t: 'ack', c, i: d.i, d: x }))
  }
}
module.exports = { Relay }
