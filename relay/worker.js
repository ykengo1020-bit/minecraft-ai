// Minecraft AI の中継役 (Cloudflare Worker + Durable Object)
// ・持ち主のアプリと友達の両方が、ここへつなぎに来る。持ち主のパソコンは直接公開しない
// ・運ぶのは、決まった種類の短い伝言だけ。許可の判定は、全部持ち主のアプリがする
// ・友達の合いかぎは、ここでも保存しない (アプリにはハッシュだけを渡す)
import { DurableObject } from 'cloudflare:workers'

const COOKIE = '__Host-mcai_friend'
const MAX_MSG = 100000 // 友達の1回の伝言の大きさ
const MAX_FRIENDS = 40
const EVENT = /^[a-z]{1,16}$/ // どれを受け付けるかは、アプリが決める
// 友達の画面のファイル。中身はアプリが送ってくるので、アプリを新しくすれば、画面も自動で新しくなる
const TYPES = { html: 'text/html; charset=utf-8', js: 'text/javascript; charset=utf-8', css: 'text/css; charset=utf-8', png: 'image/png' }
const PAGE = /^\/(friend\.html|friend\.js|program-maker\.html|icons\.js|style\.css|logo\.png|favicon\.png|socket\.io\/socket\.io\.js)$/
const SAFE = { 'X-Frame-Options': 'SAMEORIGIN', 'Content-Security-Policy': "frame-ancestors 'self'; object-src 'none'; base-uri 'none'; form-action 'self'", 'Referrer-Policy': 'no-referrer', 'X-Content-Type-Options': 'nosniff', 'X-Robots-Tag': 'noindex, nofollow', 'Cache-Control': 'no-cache' }
const enc = new TextEncoder()
const hex = b => [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, '0')).join('')
const sha = async s => hex(await crypto.subtle.digest('SHA-256', enc.encode(s)))
const same = (a, b) => { const x = enc.encode(a), y = enc.encode(b); return x.length === y.length && crypto.subtle.timingSafeEqual(x, y) }
const json = (d, status = 200, headers = {}) => new Response(JSON.stringify(d), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...headers } })
const tokenOf = req => { const m = (req.headers.get('Cookie') || '').match(/(?:^|;\s*)__Host-mcai_friend=([\w-]{43})(?:;|$)/); return m ? m[1] : null }

export default {
  async fetch(req, env) {
    const u = new URL(req.url)
    if (u.pathname === '/host' || u.pathname === '/ws' || u.pathname === '/friend-join') return env.ROOM.getByName('main').fetch(req)
    if (req.method === 'GET' && (u.pathname === '/' || u.pathname === '/friend')) return new Response(null, { status: 302, headers: { Location: '/friend.html' } })
    if (req.method === 'GET' && PAGE.test(u.pathname)) {
      const r = await env.ROOM.getByName('main').fetch(new Request(u.origin + u.pathname))
      const res = r.status === 200 ? r : await env.ASSETS.fetch(new Request(u.origin + u.pathname))
      const out = new Response(res.body, res)
      for (const [k, v] of Object.entries(SAFE)) out.headers.set(k, v)
      return out
    }
    return new Response('Not found', { status: 404 })
  }
}

export class Room extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env)
    this.waits = new Map() // 申し込みの返事待ち
    this.joins = new Map() // だれが何回申し込んだか
    this.rate = new Map() // 伝言の回数
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'))
  }

  host() {
    const ws = this.ctx.getWebSockets('host').find(w => w.readyState === 1)
    if (!ws) return null
    // アプリは25秒ごとに合図を送ってくる。長く来ないなら、パソコンが眠ったか切れている
    const seen = Math.max(ws.deserializeAttachment().at, Number(this.ctx.getWebSocketAutoResponseTimestamp(ws) || 0))
    return Date.now() - seen < 90000 ? ws : null
  }
  toHost(d) { const h = this.host(); if (!h) return false; try { h.send(JSON.stringify(d)); return true } catch (_) { return false } }
  friend(c) { return this.ctx.getWebSockets('c:' + c)[0] }
  drop(ws, why) { try { ws.send(JSON.stringify({ t: 'err', m: why })) } catch (_) {} try { ws.close(4000, why) } catch (_) {} }

  async fetch(req) {
    const u = new URL(req.url)
    if (u.pathname === '/friend-join') return this.join(req, u)
    if (PAGE.test(u.pathname)) {
      const b = await this.ctx.storage.get('f:' + u.pathname)
      return b ? new Response(b, { headers: { 'Content-Type': TYPES[u.pathname.split('.').pop()] } }) : new Response('', { status: 404 })
    }
    if ((req.headers.get('Upgrade') || '').toLowerCase() !== 'websocket') return new Response('Expected WebSocket', { status: 426 })
    return u.pathname === '/host' ? this.openHost(req) : this.openFriend(req, u)
  }

  // ---- 持ち主のアプリ ----
  async openHost(req) {
    const key = (req.headers.get('Authorization') || '').replace(/^Bearer /, '')
    if (!key || key.length > 200 || !same(await sha(key), String(this.env.HOST_HASH))) return new Response('Forbidden', { status: 403 })
    for (const w of this.ctx.getWebSockets('host')) { try { w.close(4001, 'replaced') } catch (_) {} }
    const [a, b] = Object.values(new WebSocketPair())
    b.serializeAttachment({ host: true, at: Date.now() })
    this.ctx.acceptWebSocket(b, ['host'])
    b.send(JSON.stringify({ t: 'hello', site: (await this.ctx.storage.get('site')) || '' }))
    // もう来ている友達はつなぎ直してもらう
    for (const w of this.ctx.getWebSockets('friend')) this.drop(w, 'again')
    return new Response(null, { status: 101, webSocket: a })
  }

  // ---- 友達 ----
  async join(req, u) {
    if (req.method !== 'POST') return json({ ok: false }, 405)
    if (req.headers.get('Origin') !== u.origin) return json({ ok: false, error: 'このページからは申し込めません' }, 403)
    const ip = await sha('ip:' + (req.headers.get('CF-Connecting-IP') || ''))
    const now = Date.now(), recent = (this.joins.get(ip) || []).filter(t => now - t < 600000)
    if (recent.length >= 10) return json({ ok: false, error: '何度も申し込んだので、10分ほど待ってください' }, 429)
    recent.push(now)
    if (this.joins.size > 2000) this.joins.clear()
    this.joins.set(ip, recent)
    if (Number(req.headers.get('Content-Length') || 0) > 2000) return json({ ok: false, error: '名前が長すぎます' }, 413)
    let d = null
    try { const t = await req.text(); if (t.length <= 2000) d = JSON.parse(t) } catch (_) {}
    if (!d || typeof d !== 'object') return json({ ok: false, error: '名前を入れてください' }, 400)
    const old = tokenOf(req), token = btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32)))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=/g, '')
    const r = crypto.randomUUID()
    const answer = new Promise(res => { this.waits.set(r, res); setTimeout(() => res(null), 8000) })
    const sent = this.toHost({ t: 'join', r, ip, hash: await sha(token), old: old ? await sha(old) : '', name: String(d.name || '').slice(0, 100), mc: String(d.mc || '').slice(0, 40), invite: String(d.invite || '').slice(0, 100), ua: (req.headers.get('User-Agent') || '').slice(0, 300) })
    const a = sent ? await answer : null
    this.waits.delete(r)
    if (!a) return json({ ok: false, error: '持ち主のアプリが開いていません。あとでもう一度ためしてください' }, 503)
    if (!a.ok) return json({ ok: false, error: String(a.error || '申し込めませんでした') }, 400)
    return json({ ok: true }, 200, a.have ? {} : { 'Set-Cookie': `${COOKIE}=${token}; Path=/; Max-Age=${180 * 86400}; Secure; HttpOnly; SameSite=Strict` })
  }

  async openFriend(req, u) {
    if (req.headers.get('Origin') !== u.origin) return new Response('Forbidden', { status: 403 })
    const token = tokenOf(req), hash = token ? await sha(token) : ''
    const [a, b] = Object.values(new WebSocketPair())
    const no = why => { b.accept(); this.drop(b, why); return new Response(null, { status: 101, webSocket: a }) }
    if (!this.host()) return no('host')
    if (!hash) return no('join')
    if (this.ctx.getWebSockets('friend').length >= MAX_FRIENDS || this.ctx.getWebSockets('h:' + hash).length >= 4) return no('full')
    const c = crypto.randomUUID()
    b.serializeAttachment({ c })
    this.ctx.acceptWebSocket(b, ['friend', 'c:' + c, 'h:' + hash])
    this.toHost({ t: 'open', c, hash })
    return new Response(null, { status: 101, webSocket: a })
  }

  // ---- 伝言を運ぶ ----
  // 持ち主のアプリから届いた、友達の画面のファイルをしまう
  async setSite(d) {
    const put = {}
    for (const [n, b] of Object.entries(d.files || {})) if (PAGE.test('/' + n) && typeof b === 'string' && b.length < 2000000) put['f:/' + n] = Uint8Array.from(atob(b), c => c.charCodeAt(0)).buffer
    await this.ctx.storage.put({ ...put, site: String(d.hash).slice(0, 80) })
  }
  async webSocketMessage(ws, m) {
    const me = ws.deserializeAttachment()
    let d = null
    if (typeof m === 'string') { try { d = JSON.parse(m) } catch (_) {} }
    if (me.host) {
      if (!d) return
      if (d.t === 'site') return this.setSite(d)
      if (d.t === 'joined') { const w = this.waits.get(d.r); if (w) w(d); return }
      const f = this.friend(String(d.c))
      if (!f) return
      if (d.t === 'emit') { try { f.send(JSON.stringify({ t: 'emit', ev: d.ev, d: d.d })) } catch (_) {} } else if (d.t === 'ack') { try { f.send(JSON.stringify({ t: 'ack', i: d.i, d: d.d })) } catch (_) {} } else if (d.t === 'close') this.drop(f, String(d.m || 'gone').slice(0, 20))
      return
    }
    // 1秒に10回より多い、大きすぎる、知らない種類の伝言は、アプリに届けない
    const now = Date.now(), r = this.rate.get(me.c) || { at: now, n: 0 }
    if (now - r.at > 1000) { r.at = now; r.n = 0 }
    r.n++
    this.rate.set(me.c, r)
    if (r.n > 10 || !d || m.length > MAX_MSG) return this.drop(ws, 'full')
    if (!EVENT.test(String(d.ev)) || !Number.isInteger(d.i)) return
    if (!this.toHost({ t: 'msg', c: me.c, i: d.i, ev: d.ev, d: d.d })) this.drop(ws, 'host')
  }
  gone(ws) {
    const me = ws.deserializeAttachment()
    if (!me) return
    if (!me.host) { this.rate.delete(me.c); this.toHost({ t: 'bye', c: me.c }); return }
    if (this.ctx.getWebSockets('host').some(w => w !== ws && w.readyState === 1)) return // 新しいつながりに入れ替わっただけ
    for (const f of this.ctx.getWebSockets('friend')) this.drop(f, 'host')
  }
  webSocketClose(ws, code) { this.gone(ws); try { ws.close(code === 1005 || code === 1006 ? 1000 : code) } catch (_) {} }
  webSocketError(ws) { this.gone(ws) }
}
