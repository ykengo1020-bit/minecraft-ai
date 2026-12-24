// 同じWi-Fiのスマホやほかのパソコンから、秘密のコードを入れて操作できるようにする
// ・オンにしたときだけ、家の中のネット (LAN) 向けの入口 (別ポート) を開く
// ・入口から来た人は、秘密のコードを入れるまで何も見られない・操作できない
// ・家の外 (インターネット) からのアクセスは、プライベートなIPアドレス以外を全部ことわる
// ・コードを間違え続けたら、そのIPはしばらく締め出す
const crypto = require('crypto')
const fs = require('fs')
const os = require('os')
const path = require('path')
const http = require('http')

const COOKIE = 'mcai_remote'
const SESSION_DAYS = 30
const MAX_FAILS = 5          // この回数まちがえたら
const LOCK_MS = 5 * 60000    // 5分間 締め出す

const sha = s => crypto.createHash('sha256').update(s).digest('hex')

function hashCode(code, salt = crypto.randomBytes(16).toString('hex')) {
  const hash = crypto.scryptSync(String(code), salt, 32, { N: 16384, r: 8, p: 1 }).toString('hex')
  return { salt, hash }
}
function checkCode(code, rec) {
  if (!rec || !rec.salt || !rec.hash) return false
  const h = hashCode(code, rec.salt).hash
  return crypto.timingSafeEqual(Buffer.from(h, 'hex'), Buffer.from(rec.hash, 'hex'))
}

// 家の中のネットのアドレスか (外のインターネットからは入れない)
function isPrivate(addr) {
  const a = String(addr || '').replace(/^::ffff:/, '')
  if (a === '::1' || a.startsWith('127.')) return true
  if (/^10\./.test(a) || /^192\.168\./.test(a) || /^169\.254\./.test(a)) return true
  const m = a.match(/^172\.(\d+)\./)
  if (m && +m[1] >= 16 && +m[1] <= 31) return true
  if (/^f[cd][0-9a-f]{2}:/i.test(a) || /^fe80:/i.test(a)) return true // IPv6 の家の中のアドレス
  return false
}

// このパソコンの、家の中のネットでのアドレス (スマホで開くURL用)
function lanAddresses() {
  const out = []
  for (const [name, list] of Object.entries(os.networkInterfaces())) {
    for (const n of list || []) {
      if (n.family !== 'IPv4' && n.family !== 4) continue
      if (n.internal || !isPrivate(n.address) || n.address.startsWith('169.254.')) continue
      // 仮想ネットワーク (VirtualBox・WSL・VPN など) は後ろへ
      const virtual = /virtual|vmware|vbox|wsl|hyper-v|vethernet|docker|tailscale|zerotier|hamachi|loopback/i.test(name)
      const wifi = /wi-?fi|wlan|wireless|ワイヤレス/i.test(name)
      out.push({ name, address: n.address, virtual, wifi })
    }
  }
  return out.sort((a, b) => (a.virtual - b.virtual) || (b.wifi - a.wifi) || (a.address.startsWith('192.168.') ? -1 : 1))
}

function parseCookies(header) {
  const out = {}
  for (const part of String(header || '').split(';')) {
    const i = part.indexOf('=')
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim())
  }
  return out
}

class Remote {
  constructor({ app, io, localServer, getConfig, saveConfig, appDir, localPort, log }) {
    this.app = app
    this.localServer = localServer
    this.io = io
    this.getConfig = getConfig
    this.saveConfig = saveConfig
    this.file = path.join(appDir, 'remote-sessions.json')
    this.localPort = localPort
    this.log = log || (() => {})
    this.server = null
    this.port = null
    this.error = null
    this.fails = new Map() // ip -> { n, until }
    this.sessions = this.loadSessions() // sha256(token) -> { created, lastSeen, ip, agent }
  }

  cfg() {
    const c = this.getConfig()
    c.remote = c.remote || {}
    return c.remote
  }
  wantedPort() { return Number(this.cfg().port) || this.localPort + 1 }
  hasCode() { return !!(this.cfg().code && this.cfg().code.hash) }

  loadSessions() {
    try {
      const d = JSON.parse(fs.readFileSync(this.file, 'utf8'))
      const now = Date.now()
      return new Map(Object.entries(d).filter(([, s]) => now - s.lastSeen < SESSION_DAYS * 86400000))
    } catch (_) { return new Map() }
  }
  saveSessions() {
    try { fs.writeFileSync(this.file, JSON.stringify(Object.fromEntries(this.sessions), null, 1)) } catch (_) {}
  }

  // ---------- この入口から来た通信か ----------
  // パソコン本体用の入口 (127.0.0.1 だけ) から来たと確かめられないものは、全部「外から」として扱う
  isRemoteReq(req) {
    const s = req.socket
    return !(s && s.server === this.localServer)
  }
  // 自分用 (秘密のコード) の入口が開いているか。友達用だけが開いていることもある
  ownerOpen() { return !!this.cfg().enabled && this.hasCode() }
  friendsOpen() { return !!(this.friends && this.friends.enabled) }
  sessionOf(req) {
    if (!this.ownerOpen()) return null
    const t = parseCookies(req.headers.cookie)[COOKIE]
    if (!t || t.length < 20) return null
    const key = sha(t)
    const s = this.sessions.get(key)
    if (!s) return null
    if (Date.now() - s.lastSeen > SESSION_DAYS * 86400000) { this.sessions.delete(key); return null }
    s.lastSeen = Date.now()
    return { key, ...s }
  }

  // ---------- Express の見張り ----------
  middleware() {
    return (req, res, next) => {
      if (!this.isRemoteReq(req)) return next()
      const ip = req.socket.remoteAddress
      if (!this.server || !isPrivate(ip)) return res.status(403).type('txt').send('Forbidden')
      res.set('X-Frame-Options', 'DENY')
      res.set('Referrer-Policy', 'no-referrer')
      if (this.friendsOpen()) {
        if (req.path === '/friend' || req.path === '/friend/') return res.redirect('/friend.html')
        if (req.path === '/friend-join') return this.joinRoute(req, res)
        // 友達の画面に必要な物だけ。ほかのファイルは見せない
        if (req.method === 'GET' && /^\/(friend\.html|friend\.js|program-maker\.html|icons\.js|style\.css|logo\.png|favicon\.(png|ico))$/.test(req.path)) { if (req.path === '/program-maker.html') res.set('X-Frame-Options', 'SAMEORIGIN'); return next() }
      }
      if (!this.ownerOpen()) {
        if (req.method === 'GET' && (req.headers.accept || '').includes('text/html')) return res.redirect('/friend.html')
        return res.status(403).type('txt').send('Forbidden')
      }
      if (/^\/(program|command)-maker\.html$/.test(req.path)) res.set('X-Frame-Options', 'SAMEORIGIN') // 画面の中に開くページ
      if (req.path === '/remote-login') return this.loginRoute(req, res)
      if (req.path === '/remote-logout' && req.method === 'POST') {
        const s = this.sessionOf(req)
        if (s) { this.sessions.delete(s.key); this.saveSessions() }
        res.set('Set-Cookie', `${COOKIE}=; Path=/; Max-Age=0; HttpOnly; SameSite=Strict`)
        return res.json({ ok: true })
      }
      if (this.sessionOf(req)) return next()
      // ログイン画面に必要な物だけは見せる
      if (/^\/(style\.css|logo\.png|favicon\.(png|ico)|remote-login\.html)$/.test(req.path)) return next()
      if (req.method === 'GET' && (req.headers.accept || '').includes('text/html')) return res.redirect('/remote-login.html')
      return res.status(401).json({ ok: false, error: 'ログインが必要です' })
    }
  }

  // 友達の「使いたい」
  joinRoute(req, res) {
    if (req.method !== 'POST') return res.redirect('/friend.html')
    let host = ''
    try { host = new URL(req.headers.origin).host } catch (_) {}
    if (host !== req.headers.host) return res.status(403).json({ ok: false, error: 'このページからは申し込めません' })
    let body = ''
    req.setEncoding('utf8')
    req.on('data', c => { body += c; if (body.length > 2000) req.destroy() })
    req.on('end', () => {
      let d = null
      try { d = JSON.parse(body) } catch (_) {}
      if (!d || typeof d !== 'object') return res.status(400).json({ ok: false, error: '名前を入れてください' })
      this.friends.join(req, res, d)
    })
  }

  loginRoute(req, res) {
    if (req.method !== 'POST') return res.redirect('/remote-login.html')
    const ip = req.socket.remoteAddress
    const f = this.fails.get(ip)
    if (f && f.until > Date.now()) {
      return res.status(429).json({ ok: false, error: `何度もまちがえたので、${Math.ceil((f.until - Date.now()) / 60000)}分ほど待ってからもう一度ためしてください` })
    }
    let body = ''
    req.setEncoding('utf8')
    req.on('data', c => { body += c; if (body.length > 2000) req.destroy() })
    req.on('end', () => {
      let code = ''
      try { code = String(JSON.parse(body).code || '') } catch (_) {}
      const ok = this.hasCode() && code.length > 0 && checkCode(code, this.cfg().code)
      if (!ok) {
        const prev = f && !(f.until && f.until <= Date.now()) ? f.n : 0
        const n = prev + 1
        const rec = { n, until: n >= MAX_FAILS ? Date.now() + LOCK_MS : 0 }
        this.fails.set(ip, rec)
        this.log('warn', `リモート: ${ip} から秘密のコードのまちがい (${n}回目)`)
        // 総当たりを遅くするため、少し待ってから答える
        return setTimeout(() => res.status(401).json({ ok: false, error: rec.until ? '何度もまちがえたので5分間ロックしました' : `コードがちがいます (あと${MAX_FAILS - n}回でロック)` }), 600)
      }
      this.fails.delete(ip)
      const token = crypto.randomBytes(32).toString('base64url')
      this.sessions.set(sha(token), { created: Date.now(), lastSeen: Date.now(), ip, agent: deviceName(req.headers['user-agent']) })
      this.saveSessions()
      this.log('info', `リモート: ${deviceName(req.headers['user-agent'])} (${ip}) がログインしました`)
      res.set('Set-Cookie', `${COOKIE}=${token}; Path=/; Max-Age=${SESSION_DAYS * 86400}; HttpOnly; SameSite=Strict`)
      res.json({ ok: true })
      this.io.emit('remote:state', this.state())
    })
  }

  // ---------- socket.io の見張り ----------
  socketGuard() {
    return (socket, next) => {
      const req = socket.request
      // ほかのWebサイトから勝手につながれないように、どこから開いたページか確かめる
      const origin = req.headers.origin
      if (origin) {
        let host = ''
        try { host = new URL(origin).host } catch (_) {}
        if (host !== req.headers.host) return next(new Error('origin'))
      }
      if (!this.isRemoteReq(req)) { socket.data.remote = false; return next() }
      if (!this.server || !isPrivate(socket.handshake.address)) return next(new Error('forbidden'))
      const s = this.sessionOf(req)
      if (!s) return next(new Error('login'))
      socket.data.remote = true
      socket.data.session = s.key
      next()
    }
  }

  // ---------- 入口を開く・閉じる ----------
  async apply() {
    const want = this.ownerOpen() || this.friendsOpen()
    // 自分用を切ったら、自分用でつないでいる端末だけ切る
    if (!this.ownerOpen()) for (const s of this.io.sockets.sockets.values()) if (s.data.remote) s.disconnect(true)
    const port = this.wantedPort()
    if (this.server && (!want || port !== this.port)) await this.close()
    if (want && !this.server) await this.open(port)
    return this.state()
  }

  open(port) {
    return new Promise(resolve => {
      const srv = http.createServer(this.app)
      srv.keepAliveTimeout = 5000
      srv.once('error', e => {
        this.error = e.code === 'EADDRINUSE' ? `ポート${port}はほかのアプリが使っています。別の番号にしてください` : e.message
        this.log('error', `リモート: 開けませんでした: ${this.error}`)
        this.server = null
        resolve(false)
      })
      srv.listen(port, '0.0.0.0', () => {
        this.server = srv
        this.port = port
        this.error = null
        this.io.attach(srv)
        this.log('info', `リモート: 同じWi-Fiからつなげるようにしました (ポート ${port})`)
        resolve(true)
      })
    })
  }

  close() {
    const srv = this.server
    if (!srv) return Promise.resolve()
    this.server = null
    // リモートからつないでいる画面は全部切る
    for (const s of this.io.sockets.sockets.values()) if (s.data.remote) s.disconnect(true)
    if (this.friends) for (const s of this.friends.ns.sockets.values()) s.disconnect(true)
    return new Promise(resolve => {
      srv.close(() => resolve())
      if (srv.closeAllConnections) srv.closeAllConnections()
      setTimeout(resolve, 1500)
    }).then(() => this.log('info', 'リモート: 外からの入口を閉じました'))
  }

  // ---------- 設定 ----------
  setCode(code) {
    code = String(code || '')
    if (code.length < 6) throw new Error('秘密のコードは6文字以上にしてください')
    if (code.length > 64) throw new Error('秘密のコードは64文字までです')
    if (/^(\d)\1+$/.test(code) || /^(123456|password|000000|qwerty)/i.test(code)) throw new Error('そのコードは当てられやすいので、別のものにしてください')
    this.cfg().code = hashCode(code)
    this.logoutAll() // コードを変えたら、今までログインしていた端末は全部ログアウト
    this.saveConfig()
  }
  logoutAll() {
    this.sessions.clear()
    this.saveSessions()
    for (const s of this.io.sockets.sockets.values()) if (s.data.remote) s.disconnect(true)
  }

  state() {
    const online = [...this.io.sockets.sockets.values()].filter(s => s.data.remote)
    return {
      enabled: !!this.cfg().enabled,
      hasCode: this.hasCode(),
      open: !!this.server,
      port: this.server ? this.port : this.wantedPort(),
      error: this.error,
      addresses: lanAddresses(),
      devices: [...this.sessions.values()].sort((a, b) => b.lastSeen - a.lastSeen).slice(0, 10).map(s => ({ agent: s.agent, ip: s.ip, lastSeen: s.lastSeen })),
      onlineCount: online.length
    }
  }
}

function deviceName(ua) {
  ua = String(ua || '')
  if (/iPhone/.test(ua)) return 'iPhone'
  if (/iPad/.test(ua)) return 'iPad'
  if (/Android/.test(ua)) return /Mobile/.test(ua) ? 'Androidスマホ' : 'Androidタブレット'
  if (/Windows/.test(ua)) return 'Windowsパソコン'
  if (/Macintosh/.test(ua)) return 'Mac'
  if (/Linux/.test(ua)) return 'Linux'
  return 'ふめいな端末'
}

module.exports = { deviceName, Remote, isPrivate, lanAddresses, hashCode, checkCode }
