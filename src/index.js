// Minecraft AI - サーバー起動 (GUI + 複数ボット)
const path = require('path')
const http = require('http')
const { exec } = require('child_process')
const express = require('express')
const { Server } = require('socket.io')
const { loadConfig, saveConfig, deepMerge, cleanPlaces, migratePlaces, cleanQuick } = require('./config')
const programs = require('./program')
const { BotManager } = require('./bot')
const ai = require('./ai')
const { ACTION_DOCS } = require('./actions')
const { COMMANDS, COMMAND_CATS } = require('./commands')
const { GameAssets } = require('./assets')
const blueprints = require('./blueprints')
const skins = require('./skins')
const { GroupCoordinator } = require('./group')

let config = loadConfig()
const { Instances } = require('./instances')
const mods = require('./mods')
const { ServerManager } = require('./serverproc')
const servers = new ServerManager()
const inst = new Instances({ getConfig: () => config, saveConfig: c => saveConfig(c) })
inst.ensure()
migratePlaces(config)
// 保存するときは、今の中身をインスタンスにもしまう
const versions = require('./versions')
const viaproxy = require('./viaproxy')
versions.setCurrent(config.server.version)
viaproxy.setJava(() => { const a = inst.active(); return (a && a.javaPath) || 'java' })
const persist = c => { inst.snapshot(); saveConfig(c); versions.setCurrent(c.server.version) }
const app = express()
app.disable('x-powered-by')
// 画面のポート: ほかのアプリ (3000番はよく使われる) とぶつからない番号にする。
// それでも使われていたら、空いている番号を自動で探す (アプリの窓は、実際に使えた番号を開く)
const GUI_PORT = 47530
if (!process.env.PORT && (!config.gui.port || config.gui.port === 3000)) { config.gui.port = GUI_PORT; try { persist(config) } catch (_) {} }
const WANT_PORT = Number(process.env.PORT) || config.gui.port || GUI_PORT
let PORT = WANT_PORT
// 同じWi-Fiからの操作 (秘密のコードでログイン)
const { Remote } = require('./remote')
let remote = null
app.use((req, res, next) => remote ? remote.middleware()(req, res, next) : next())
app.use(express.static(path.join(__dirname, '..', 'public')))

// アイテム画像と日本語名 (パソコンのMinecraft本体から読む)
const assets = new GameAssets(() => config)
require('./blocknames').setLang(assets.lang) // 日本語のブロック名でも指定できるように
app.get('/tex/:dir/:name.png', (req, res) => {
  const png = assets.texture(req.params.dir + '/' + req.params.name)
  if (!png) return res.status(404).end()
  res.set('Cache-Control', 'public, max-age=86400').type('png').send(png)
})
app.get('/icons', (req, res) => {
  const names = String(req.query.names || '').split(',').slice(0, 200)
  res.json(Object.fromEntries(names.map(n => [n, assets.iconInfo(n)])))
})
app.get('/skin/:name.png', (req, res) => {
  const f = skins.appSkinPath(req.params.name)
  if (!require('fs').existsSync(f)) return res.status(404).end()
  res.set('Cache-Control', 'no-cache').sendFile(f)
})
// 名前を付けたチェスト (「コマンドを作る」画面で使う)
app.get('/places.json', (req, res) => res.json((config.places || []).filter(p => p.kind === 'chest' && p.name).map(p => ({ name: p.name, x: p.x, y: p.y, z: p.z }))))
app.get('/lang.json', (req, res) => res.json({ ...assets.status(), names: assets.lang }))
const server = http.createServer(app)
const io = new Server(server, { maxHttpBufferSize: 64 * 1024 * 1024 }) // Litematicaの設計図を受け取れるように大きめ
remote = new Remote({
  app, io, localServer: server, getConfig: () => config, saveConfig: () => persist(config),
  appDir: require('./paths').DATA, localPort: PORT,
  log: (type, msg) => { console.log(msg); io.emit('app:notice', { type, msg }) }
})
io.use(remote.socketGuard())
blueprints.onChanged(() => io.emit('bp:changed'))

// ================= ボットの管理 =================
const bots = new Map() // id -> BotManager

const registry = {
  // ゲーム内の「!chest 名前」で、チェストに名前を付ける (同じ場所なら名前を付け直す)
  nameChest(botId, pos, name) {
    config.places = config.places || []
    const same = config.places.find(p => p.kind === 'chest' && p.x === pos.x && p.y === pos.y && p.z === pos.z)
    const dup = config.places.find(p => p.kind === 'chest' && p !== same && p.name && p.name.toLowerCase() === name.toLowerCase())
    if (dup) dup.name = '' // 同じ名前は1つだけ (前のほうの名前を外す)
    if (same) { same.name = name; if (!same.all && !same.bots.includes(botId)) same.bots.push(botId) } else config.places.push({ id: 'pl' + Date.now().toString(36), kind: 'chest', name, x: pos.x, y: pos.y, z: pos.z, all: true, bots: [] })
    config.places = cleanPlaces(config.places)
    persist(config)
    io.emit('places', config.places)
    io.emit('bots', botList())
    return !!dup
  },
  isManagedName(name) {
    const n = String(name || '').toLowerCase()
    return [...bots.values()].some(m => m.botCfg.username.toLowerCase() === n || m.name.toLowerCase() === n)
  },
  setAutonomous(id, on) {
    const b = config.bots.find(x => x.id === id)
    const m = bots.get(id)
    if (!b || !m) return
    b.autonomous = !!on
    m.botCfg = b
    persist(config)
    m.setAutonomous(b.autonomous)
    io.emit('bots', botList())
  },
  team: null,
  getLoader() { const a = inst.active(); return a ? a.loader : 'vanilla' },
  firstOnlineId() {
    const m = [...bots.values()].find(x => x.status === 'connected')
    return m ? m.id : null
  },
  otherNames(id) {
    return [...bots.values()].filter(m => m.id !== id).map(m => m.name)
  }
}

const team = new GroupCoordinator({
  getConfig: () => config,
  saveConfig: c => persist(c),
  bots,
  emit: list => io.emit('groups', list)
})
registry.team = team
const { Friends } = require('./friends')
const friends = new Friends({ io, bots, getConfig: () => config, log: (type, msg) => { console.log(msg); io.emit('app:notice', { type, msg }) } })
remote.friends = friends
friends.names = () => assets.lang
friends.icons = names => Object.fromEntries(names.map(n => {
  const i = assets.iconInfo(n), png = p => { const b = p && assets.texture(p); return b ? 'data:image/png;base64,' + Buffer.from(b).toString('base64') : '' }
  return [n, !i ? null : i.kind === 'flat' ? { kind: 'flat', src: png(i.src) } : { ...i, top: png(i.top), left: png(i.left), right: png(i.right) }]
}))
registry.onTaken = id => friends.taken(id)
const { Relay } = require('./relay')
const relay = new Relay({ friends, onState: s => io.emit('relay', s), log: (type, msg) => { console.log(msg); io.emit('app:notice', { type, msg }) } })

function addManager(botCfg) {
  const m = new BotManager(() => config, botCfg, registry)
  m.on('log', entry => io.emit('log', { botId: m.id, entry }))
  // 状態の送信は最大5回/秒。間引いたときも最後の状態は必ず送る
  let last = 0, timer = null
  m.on('state', () => {
    const send = () => { last = Date.now(); timer = null; io.emit('state', { botId: m.id, state: m.getState() }) }
    const wait = 200 - (Date.now() - last)
    if (wait <= 0) send()
    else if (!timer) timer = setTimeout(send, wait)
  })
  m.on('msaCode', data => io.emit('msaCode', { botId: m.id, ...data }))
  bots.set(botCfg.id, m)
  return m
}

// ボットごとの使える場所 (組み立て画面の選択肢)
function placesOf(id) {
  const l = k => (config.places || []).filter(p => p.kind === k && (p.all || p.bots.includes(id))).map(p => ({ name: p.name, x: p.x, y: p.y, z: p.z }))
  return { chests: l('chest'), beds: l('bed') }
}

function syncBots() {
  migratePlaces(config)
  // 設定のボット一覧に合わせて増やす・減らす・名前を変える
  const ids = new Set(config.bots.map(b => b.id))
  for (const [id, m] of bots) {
    if (!ids.has(id)) {
      m.disconnect(true)
      m.goalRunner.clear()
      m.program.stop('')
      bots.delete(id)
    }
  }
  for (const b of config.bots) {
    const m = bots.get(b.id)
    if (m) m.botCfg = b
    else addManager(b)
  }
  team.prune()
  io.emit('bots', botList())
}

function botList() {
  return config.bots.map(b => ({ id: b.id, username: b.username, personality: b.personality, autonomous: !!b.autonomous, limits: placesOf(b.id), skin: skins.hasSkin(b.username), state: bots.get(b.id)?.getState() }))
}

function getBot(id) {
  return bots.get(id) || bots.values().next().value
}

config.bots.forEach(addManager)
ai.onUsage(u => io.emit('usage', u))

function publicConfig() {
  // APIキーは画面に戻すときに伏せる
  const c = JSON.parse(JSON.stringify(config))
  c.ai.hasApiKey = !!config.ai.apiKey
  c.ai.apiKey = config.ai.apiKey ? '********' : ''
  c.ai.fallbacks = (config.ai.fallbacks || []).map(f => ({ ...f, hasApiKey: !!f.apiKey, apiKey: f.apiKey ? '********' : '' }))
  c.remote = { enabled: !!(config.remote && config.remote.enabled), port: config.remote && config.remote.port }
  return c
}

function connectAll() {
  // サーバーの連続ログイン制限に引っかからないよう、少しずつずらして接続
  let delay = 0
  for (const m of bots.values()) {
    if (m.status !== 'disconnected') continue
    setTimeout(() => m.connect(), delay)
    delay += 4500
  }
}

// ================= 画面との通信 =================
io.on('connection', socket => {
  // ---- 同じWi-Fiからの操作 ----
  // 秘密のコードとオン/オフは、パソコン本体の画面からだけ変えられる (スマホから締め出されないように)
  const pcOnly = cb => { if (socket.data.remote) { cb && cb({ ok: false, error: 'この設定はパソコン本体の画面でだけ変えられます' }); return true } return false }
  socket.on('remote:get', (d, cb) => cb && cb({ ok: true, state: remote.state() }))
  socket.on('remote:setCode', async (d, cb) => {
    if (pcOnly(cb)) return
    try { remote.setCode(d && d.code); cb && cb({ ok: true, state: await remote.apply() }) } catch (e) { cb && cb({ ok: false, error: e.message }) }
    io.emit('remote:state', remote.state())
  })
  socket.on('remote:set', async (d, cb) => {
    if (pcOnly(cb)) return
    try {
      const r = (config.remote = config.remote || {})
      if (d.port !== undefined) {
        const p = Number(d.port)
        if (!Number.isInteger(p) || p < 1024 || p > 65535 || p === PORT) throw new Error(`ポートは 1024〜65535 で、${PORT} 以外にしてください`)
        r.port = p
      }
      if (d.enabled !== undefined) {
        if (d.enabled && !remote.hasCode()) throw new Error('先に秘密のコードを決めてください')
        r.enabled = !!d.enabled
      }
      persist(config)
      const state = await remote.apply()
      cb && cb({ ok: !state.error || !r.enabled, state, error: r.enabled ? state.error : null })
    } catch (e) { cb && cb({ ok: false, error: e.message }) }
    io.emit('remote:state', remote.state())
  })
  socket.on('remote:logoutAll', (d, cb) => {
    if (pcOnly(cb)) return
    remote.logoutAll()
    cb && cb({ ok: true })
    io.emit('remote:state', remote.state())
  })
  if (socket.data.remote) {
    io.emit('remote:state', remote.state())
    socket.on('disconnect', () => setTimeout(() => io.emit('remote:state', remote.state()), 100))
  }

  socket.emit('init', {
    isRemote: !!socket.data.remote,
    config: publicConfig(),
    providers: ai.PROVIDERS,
    programs: programs.list(),
    places: config.places || [],
    quickActions: config.quickActions || [],
    friends: friends.state(),
    relay: relay.state(),
    actions: ACTION_DOCS,
    commands: { list: COMMANDS, cats: COMMAND_CATS },
    bots: botList(),
    logs: Object.fromEntries([...bots].map(([id, m]) => [id, m.logs.slice(-200)])),
    usage: ai.getUsage(),
    groups: team.list(),
    instances: inst.publicList(),
    servers: inst.list.map(i => ({ ...servers.state(i), lines: undefined })),
    versions: versions.list(),
    proxyVersions: versions.list().filter(versions.isProxy)
  })

  const withBot = (data, fn) => {
    const m = getBot(data && data.botId)
    if (!m) return
    fn(m, data || {})
  }

  socket.on('bot:connect', d => withBot(d, m => m.connect()))
  socket.on('bot:disconnect', d => withBot(d, m => m.disconnect()))
  socket.on('bots:connectAll', connectAll)
  socket.on('bots:disconnectAll', () => bots.forEach(m => { if (m.status !== 'disconnected') m.disconnect() }))

  socket.on('bot:say', d => withBot(d, m => {
    if (!m.bot) return m.log('error', 'ボットが接続されていません')
    m.log('you', d.text, m.name)
    m.say(d.text, false)
  }))

  socket.on('bot:instruct', d => withBot(d, m => {
    if (!m.bot) return m.log('error', 'ボットが接続されていません')
    if (config.ai.provider === 'none') return m.log('error', 'AIが「なし」になっています。設定画面でAIを選んでください')
    m.log('you', `(AIへの指示) ${d.text}`, '管理者')
    m.askAI('管理者', d.text, true)
  }))

  socket.on('bot:action', d => withBot(d, m => {
    if (!m.bot) return m.log('error', 'ボットが接続されていません')
    const action = d.action || {}
    const requester = action.player || config.behavior.owner.split(',')[0].trim() || m.nearestPlayerName()
    m.runActions([action], requester)
  }))

  socket.on('goal:start', (d, cb) => withBot(d, async m => {
    try {
      const requester = config.behavior.owner.split(',')[0].trim() || m.nearestPlayerName()
      await m.goalRunner.start(String(d.text || '').trim(), requester)
      cb && cb({ ok: true })
    } catch (e) {
      cb && cb({ ok: false, error: e.message })
    }
  }))
  socket.on('goal:stop', d => withBot(d, m => m.goalRunner.stop()))
  socket.on('bot:autonomous', d => withBot(d, m => {
    const b = config.bots.find(x => x.id === m.id)
    if (!b) return
    b.autonomous = !!d.on
    m.botCfg = b
    persist(config)
    m.setAutonomous(b.autonomous)
    io.emit('bots', botList())
  }))
  // ---- 紐づけブロック ----
  // ---- 自分で作ったクイック操作 ----
  socket.on('quick:save', (d, cb) => reply(cb, () => {
    config.quickActions = cleanQuick(d && d.list)
    persist(config)
    io.emit('quick', config.quickActions)
    return { list: config.quickActions }
  }))
  // ゲーム内のコマンド (!なしの文) を、ボタンから実行する
  socket.on('bot:command', d => withBot(d, m => {
    if (!m.bot) return m.log('error', 'ボットが接続されていません')
    const text = String((d && d.text) || '').trim().replace(/^[!！]/, '').slice(0, 200)
    if (!text) return
    const requester = (config.behavior.owner || '').split(',')[0].trim() || m.nearestPlayerName()
    m.log('you', `(ボタン) !${text}`, '管理者')
    m.handleCommand(requester, text)
  }))
  // ---- 壊さない範囲 (src/protect.js) ----
  const protectKey = () => `${config.server.host}:${config.server.port}`
  const protectView = () => {
    const protect = require('./protect')
    const key = protectKey()
    const pos = [...bots.values()].map(m => { const b = m.bot; return b && b.entity ? { name: b.username, x: Math.floor(b.entity.position.x), y: Math.floor(b.entity.position.y), z: Math.floor(b.entity.position.z), dim: protect.dimOf(b) } : null }).filter(Boolean)
    const players = []
    for (const m of bots.values()) {
      const b = m.bot
      if (!b || !b.entity) continue
      for (const pl of Object.values(b.players)) if (pl.entity && !players.some(q => q.name === pl.username) && !pos.some(q => q.name === pl.username)) players.push({ name: pl.username, x: Math.floor(pl.entity.position.x), z: Math.floor(pl.entity.position.z) })
    }
    return { server: key, zones: protect.zones(key), placed: protect.placedCount(key), bots: pos, players }
  }
  socket.on('protect:list', (_, cb) => reply(cb, () => protectView()))
  socket.on('protect:add', (d, cb) => reply(cb, () => {
    const c = (d && d.c || []).map(Number)
    if (c.length !== 6 || c.some(v => !Number.isFinite(v))) throw new Error('座標を6つ入れてください')
    require('./protect').addZone(protectKey(), d.name, c.slice(0, 3).map(Math.floor), c.slice(3).map(Math.floor), d.dim || 'overworld')
    return protectView()
  }))
  socket.on('protect:remove', (d, cb) => reply(cb, () => { require('./protect').removeZone(protectKey(), d && d.name); return protectView() }))
  socket.on('protect:rename', (d, cb) => reply(cb, () => { require('./protect').renameZone(protectKey(), d && d.from, d && d.to); return protectView() }))
  socket.on('protect:forgetPlaced', (_, cb) => reply(cb, () => { require('./protect').forgetPlaced(protectKey()); return protectView() }))
  socket.on('places:save', (d, cb) => reply(cb, () => {
    const list = Array.isArray(d && d.places) ? d.places : []
    const clean = cleanPlaces(list)
    if (clean.length !== list.length) throw new Error('座標がまちがっているか、同じ場所が2つあります')
    config.places = clean
    persist(config)
    io.emit('places', config.places)
    io.emit('bots', botList())
  }))
  socket.on('places:scan', (d, cb) => reply(cb, () => {
    const m = bots.get(d && d.botId)
    if (!m || !m.bot || !m.bot.entity) throw new Error('ボットを接続してから、チェストなどの近くに立たせてください')
    return { found: m.actions.nearbyPlaces() }
  }))
  socket.on('places:go', (d, cb) => reply(cb, () => {
    const m = bots.get(d && d.botId), p = (config.places || []).find(x => x.id === (d && d.id))
    if (!m || !m.bot) throw new Error('ボットが接続されていません')
    if (!p) throw new Error('その場所はもうありません')
    m.runActions([{ type: 'goto', x: p.x, y: p.y, z: p.z }], m.nearestPlayerName())
  }))

  // ---- 友達 ----
  socket.on('friends:get', (_, cb) => cb && cb(friends.state()))
  socket.on('friends:enable', async (d, cb) => {
    if (pcOnly(cb)) return
    friends.setEnabled(d && d.on)
    const st = await remote.apply()
    if (friends.enabled && !st.open) { friends.setEnabled(false); return cb && cb({ ok: false, error: st.error || '入口を開けませんでした' }) }
    io.emit('remote:state', remote.state())
    relay.apply()
    cb && cb({ ok: true })
  })
  // 別のWi-Fi (中継役)。置く・オンオフ・リンクの作り直しは、パソコン本体の画面だけ
  socket.on('relay:setup', (d, cb) => { if (!pcOnly(cb)) reply(cb, () => relay.setup()) })
  socket.on('relay:set', (d, cb) => { if (!pcOnly(cb)) reply(cb, () => relay.set(!!(d && d.on))) })
  socket.on('relay:invite', (d, cb) => { if (!pcOnly(cb)) reply(cb, () => relay.newInvite()) })
  socket.on('friends:pause', (d, cb) => reply(cb, () => friends.pause(d && d.on)))
  socket.on('friends:decide', (d, cb) => reply(cb, () => friends.decide(String(d && d.id), !!(d && d.ok), d && d.perm)))
  socket.on('friends:remove', (d, cb) => reply(cb, () => friends.remove(String(d && d.id))))
  socket.on('friends:answer', (d, cb) => reply(cb, () => friends.answer(String(d && d.id), !!(d && d.ok))))

  // ---- プログラム ----
  const emitPrograms = () => io.emit('programs', programs.list())
  socket.on('program:list', (_, cb) => cb && cb(programs.list()))
  socket.on('program:save', (d, cb) => reply(cb, () => { const p = programs.save(d && d.program, d && d.id); emitPrograms(); return { id: p.id } }))
  socket.on('program:delete', (d, cb) => reply(cb, () => { programs.remove(d && d.id); emitPrograms() }))
  socket.on('program:start', (d, cb) => reply(cb, () => {
    const m = bots.get(d && d.botId)
    if (!m) throw new Error('ボットが見つかりません')
    const p = programs.list().find(x => x.id === d.id)
    if (!p) throw new Error('プログラムが見つかりません')
    m.program.start(p, { id: p.id, by: config.behavior.owner.split(',')[0].trim() || m.nearestPlayerName() })
  }))
  socket.on('program:stop', (d, cb) => reply(cb, () => { const m = bots.get(d && d.botId); if (m && m.program.stop()) m.cancelAll() }))

  socket.on('goal:clear', d => withBot(d, m => m.goalRunner.clear()))

  // ---- インスタンス ----
  const emitInstances = () => { versions.setCurrent(config.server.version); io.emit('instances', inst.publicList()) }
  socket.on('inst:list', (_, cb) => cb && cb(inst.publicList()))
  socket.on('inst:create', (d, cb) => reply(cb, () => { const i = inst.create(d || {}); emitInstances(); return { id: i.id } }))
  socket.on('inst:update', (d, cb) => reply(cb, () => {
    const isActive = inst.active() && inst.active().id === d.id
    inst.update(d.id, d)
    emitInstances()
    if (isActive) io.emit('config', publicConfig())
  }))
  socket.on('inst:delete', (d, cb) => reply(cb, () => { inst.remove(d.id); emitInstances() }))
  socket.on('inst:detect', (d, cb) => reply(cb, () => inst.detect(d && d.folder)))
  socket.on('inst:switch', (d, cb) => reply(cb, () => {
    if (inst.active() && inst.active().id === d.id) return
    // ボットを全員切断して、中身を入れ替える
    for (const g of team.groups) team.stop(g.id, 'インスタンスを切り替えた')
    for (const m of bots.values()) { try { m.disconnect(true); m.goalRunner.clear(); m.program.stop('') } catch (_) {} }
    bots.clear()
    const target = inst.switchTo(d.id)
    versions.setCurrent(config.server.version)
    syncBots()
    io.emit('places', config.places)
    io.emit('config', publicConfig())
    io.emit('groups', team.list())
    emitInstances()
    console.log(`インスタンス「${target.name}」に切り替えました`)
  }))

  // ---- サーバー (鯖) の起動・停止 ----
  const srvTask = (name, fn) => socket.on(name, async (d, cb) => {
    try { cb && cb({ ok: true, ...((await fn(d || {})) || {}) }) } catch (e) { cb && cb({ ok: false, error: e.message, code: e.code }) }
  })
  srvTask('srv:get', async d => { const i = instOf(d.id); return { state: servers.state(i), eula: safe(() => servers.eulaAccepted(i)), props: safe(() => servers.readProps(i)) } })
  srvTask('srv:start', async d => { const i = instOf(d.id); if (d.acceptEula) servers.acceptEula(i); return { state: servers.start(i) } })
  srvTask('srv:stop', async d => { servers.stop(instOf(d.id), { force: !!d.force }) })
  srvTask('srv:cmd', async d => { servers.send(instOf(d.id), d.command) })
  srvTask('srv:setProps', async d => { servers.writeProps(instOf(d.id), d.props) })

  // ---- MOD ----
  const instOf = id => { const i = inst.list.find(x => x.id === id); if (!i) throw new Error('インスタンスが見つかりません'); return i }
  const modTask = (name, fn) => socket.on(name, async (d, cb) => {
    try { cb && cb({ ok: true, ...(await fn(d || {})) }) } catch (e) { cb && cb({ ok: false, error: e.message }) }
  })
  modTask('mods:list', async d => mods.listInstalled(instOf(d.id)))
  modTask('mods:search', async d => mods.search(instOf(d.id), d))
  modTask('mods:install', async d => mods.install(instOf(d.id), d.projectId, d))
  modTask('mods:update', async d => mods.update(instOf(d.id), d.file, d.versionId))
  modTask('mods:toggle', async d => ({ file: mods.setEnabled(instOf(d.id), d.file, d.enabled) }))
  modTask('mods:remove', async d => { mods.remove(instOf(d.id), d.file); return {} })
  modTask('mods:openFolder', async d => {
    const dir = mods.modsDir(instOf(d.id))
    exec(process.platform === 'win32' ? `explorer "${dir}"` : `xdg-open "${dir}"`, () => {})
    return {}
  })

  // ---- グループ ----
  const reply = (cb, fn) => { try { const v = fn(); cb && cb({ ok: true, ...(v || {}) }) } catch (e) { cb && cb({ ok: false, error: e.message }) } }
  const refreshBots = () => io.emit('bots', botList())
  socket.on('group:create', (d, cb) => reply(cb, () => { const g = team.create(d || {}); refreshBots(); return { id: g.id } }))
  socket.on('group:update', (d, cb) => reply(cb, () => { team.update(d.id, d) }))
  socket.on('group:delete', (d, cb) => reply(cb, () => { team.remove(d.id); refreshBots() }))
  socket.on('group:move', (d, cb) => reply(cb, () => { team.addMember(d.groupId || null, d.botId); refreshBots() }))
  socket.on('group:start', async (d, cb) => {
    try {
      const g = team.find(d.id)
      const leader = g ? team.leader(g) : null
      const requester = config.behavior.owner.split(',')[0].trim() || (leader ? leader.nearestPlayerName() : null)
      await team.start(d.id, d.text, requester)
      cb && cb({ ok: true })
    } catch (e) { cb && cb({ ok: false, error: e.message }) }
  })
  socket.on('group:stop', d => team.stop(d.id))
  socket.on('group:clear', d => team.clearTask(d.id))
  socket.on('group:note', d => { if (d && d.text) team.post(d.id, 'あなた', d.text, 'order') })
  socket.on('group:connect', d => {
    const g = team.find(d.id); if (!g) return
    let delay = 0
    for (const m of team.members(g)) {
      if (d.on === false) { if (m.status !== 'disconnected') m.disconnect(); continue }
      if (m.status !== 'disconnected') continue
      setTimeout(() => m.connect(), delay); delay += 4500
    }
  })

  socket.on('ai:clear', d => withBot(d, m => m.clearMemory()))

  // ---- スキン ----
  const skinFolders = () => (config.gui.skinFolders || []).filter(Boolean)
  socket.on('skin:status', (_, cb) => cb({ folders: skins.findInstances(skinFolders()) }))
  const applySkin = async (d, getBuf, cb) => {
    try {
      const b = config.bots.find(x => x.id === d.botId)
      if (!b) throw new Error('ボットが見つかりません')
      const places = skins.saveSkin(b.username, await getBuf(), skinFolders())
      io.emit('bots', botList())
      const m = bots.get(b.id)
      if (m && m.bot) m.applyServerSkin()
      cb({ ok: true, places })
    } catch (e) { cb({ ok: false, error: e.message }) }
  }
  socket.on('skin:upload', (d, cb) => applySkin(d, () => Buffer.from(String(d.dataUrl || '').replace(/^data:image\/png;base64,/, ''), 'base64'), cb))
  socket.on('skin:fromPlayer', (d, cb) => applySkin(d, () => skins.fetchPlayerSkin(String(d.player || '').trim()), cb))
  socket.on('skin:remove', (d, cb) => {
    const b = config.bots.find(x => x.id === d.botId)
    if (b) skins.removeSkin(b.username, skinFolders())
    io.emit('bots', botList()); cb && cb({ ok: true })
  })

  // ---- 設計図 ----
  socket.on('bp:list', (_, cb) => { try { cb({ ok: true, list: blueprints.list() }) } catch (e) { cb({ ok: false, error: e.message }) } })
  socket.on('bp:save', (bp, cb) => {
    try { const id = blueprints.save(bp); cb({ ok: true, id }); io.emit('bp:changed') } catch (e) { cb({ ok: false, error: e.message }) }
  })
  socket.on('bp:layer', (d, cb) => {
    const rows = blueprints.layer(d && d.id, d && d.y)
    cb(rows ? { ok: true, rows } : { ok: false, error: '設計図が見つかりません' })
  })
  // Litematica (.litematic) や設計図(.json) のファイルを受け取る
  socket.on('bp:import', async (d, cb) => {
    try {
      const name = String(d && d.fileName || '')
      const buf = Buffer.from(d.data)
      if (!buf.length) throw new Error('ファイルが空です')
      let res
      if (/\.litematic$/i.test(name)) res = await blueprints.importLitematic(buf, name)
      else if (/\.json$/i.test(name)) { const bp = JSON.parse(buf.toString('utf8')); res = { id: blueprints.save(bp), name: bp.name } }
      else throw new Error('.litematic か .json のファイルを選んでください')
      io.emit('bp:changed')
      cb({ ok: true, ...res })
    } catch (e) { cb({ ok: false, error: e.message }) }
  })
  socket.on('bp:delete', (id, cb) => { blueprints.remove(id); cb && cb({ ok: true }); io.emit('bp:changed') })
  socket.on('bp:generate', async (text, cb) => {
    try {
      if (config.ai.provider === 'none') throw new Error('AIが設定されていません')
      const bp = await blueprints.generate(config.ai, String(text || ''))
      const id = blueprints.save(bp)
      cb({ ok: true, id, name: bp.name }); io.emit('bp:changed')
    } catch (e) { cb({ ok: false, error: e.message }) }
  })
  // 設計図フォルダを開く (エクスプローラー)
  socket.on('bp:openFolder', () => {
    const fs = require('fs'); if (!fs.existsSync(blueprints.DIR)) fs.mkdirSync(blueprints.DIR, { recursive: true })
    if (process.platform === 'win32') exec(`explorer "${blueprints.DIR}"`)
  })

  socket.on('config:save', (newCfg, cb) => {
    try {
      delete newCfg.places // 紐づけブロックは専用の画面からだけ変える
      delete newCfg.remote // リモートの設定は専用の画面からだけ変える
      delete newCfg.quickActions // 自分で作ったボタンは専用の画面からだけ変える
      if (newCfg.ai && newCfg.ai.apiKey === '********') newCfg.ai.apiKey = config.ai.apiKey
      if (newCfg.ai) delete newCfg.ai.hasApiKey
      if (newCfg.ai && Array.isArray(newCfg.ai.fallbacks)) {
        // 伏せたキー (********) は、同じ id の保存済みのキーに戻す
        const old = new Map((config.ai.fallbacks || []).map(f => [f.id, f]))
        newCfg.ai.fallbacks = newCfg.ai.fallbacks.slice(0, 8).map((f, i) => {
          const prev = old.get(f.id) || {}
          return {
            id: f.id || 'ai' + Date.now().toString(36) + i,
            provider: String(f.provider || 'none'), model: String(f.model || '').trim(), baseUrl: String(f.baseUrl || '').trim(),
            apiKey: f.apiKey === '********' ? (prev.apiKey || '') : String(f.apiKey || '').trim(),
            dailyTokens: Number(f.dailyTokens) || 0, enabled: f.enabled !== false
          }
        })
      }
      if (Array.isArray(newCfg.bots)) {
        const names = new Set()
        newCfg.bots = newCfg.bots
          .map((b, i) => ({ id: b.id || 'bot' + Date.now().toString(36) + i, username: String(b.username || '').trim().slice(0, 16), personality: String(b.personality || ''), autonomous: !!b.autonomous }))
          .filter(b => /^[A-Za-z0-9_]{3,16}$/.test(b.username) && !names.has(b.username.toLowerCase()) && names.add(b.username.toLowerCase()))
        if (!newCfg.bots.length) throw new Error('ボットが1人もいません (名前は英数字と_で3〜16文字)')
      }
      config = deepMerge(config, newCfg)
      config.server.port = Number(config.server.port) || 25565
      persist(config)
      syncBots()
      io.emit('config', publicConfig())
      bots.values().next().value?.log('system', '設定を保存しました')
      cb && cb({ ok: true })
    } catch (e) {
      cb && cb({ ok: false, error: e.message })
    }
  })

  socket.on('ai:models', async (aiCfg, cb) => {
    try {
      const merged = { ...config.ai, ...aiCfg }
      if (aiCfg.apiKey === '********') merged.apiKey = config.ai.apiKey
      cb({ ok: true, models: await ai.listModels(merged) })
    } catch (e) {
      cb({ ok: false, error: e.message })
    }
  })

  socket.on('ai:test', async (aiCfg, cb) => {
    try {
      const merged = { ...config.ai, ...aiCfg }
      if (aiCfg.apiKey === '********') merged.apiKey = config.ai.apiKey
      if (typeof aiCfg.fallbackIndex === 'number') {
        // 予備のAIのテスト
        const f = { ...(config.ai.fallbacks || [])[aiCfg.fallbackIndex], ...aiCfg.fallback }
        const prev = (config.ai.fallbacks || []).find(x => x.id === f.id)
        if (f.apiKey === '********') f.apiKey = prev ? prev.apiKey : ''
        const text = await ai.testOne({ ...config.ai, fallbacks: [], baseUrl: '', ...f, label: `予備${aiCfg.fallbackIndex + 1}` })
        return cb({ ok: true, text })
      }
      const text = await ai.testOne({ ...merged, label: 'メイン' })
      cb({ ok: true, text })
    } catch (e) {
      cb({ ok: false, error: e.message })
    }
  })
})

// デスクトップアプリ (desktop/main.js) から読み込まれたときは、準備ができたことを知らせる
let readyResolve, readyReject
const ready = new Promise((res, rej) => { readyResolve = res; readyReject = rej })
const asApp = !!process.versions.electron
let portTries = 0
server.listen(PORT, '127.0.0.1')
server.on('listening', () => {
  PORT = server.address().port
  remote.localPort = PORT
  if (PORT !== WANT_PORT) console.log(`ポート${WANT_PORT}はほかのアプリが使っていたので、${PORT}番を使います`)
  const url = `http://localhost:${PORT}`
  console.log('==============================================')
  console.log('  Minecraft AI コントロールパネル起動！')
  console.log(`  ブラウザで ${url} を開いてください`)
  console.log('  終了するにはこのウィンドウを閉じるか Ctrl+C')
  console.log('==============================================')
  readyResolve(url)
  relay.apply()
  remote.apply().then(st => { if (st.open) console.log(`  同じWi-Fiから: http://${(st.addresses[0] || {}).address || 'このPCのIP'}:${st.port}`) })
  if (config.gui.openBrowser && !process.env.NO_BROWSER && !asApp) {
    const cmd = process.platform === 'win32' ? `start "" "${url}"` : process.platform === 'darwin' ? `open ${url}` : `xdg-open ${url}`
    exec(cmd, () => {})
  }
})
server.on('error', e => {
  // 使われていたら、となりの番号 → それもだめなら、パソコンに空いている番号を選んでもらう
  if (e.code === 'EADDRINUSE' && !server.listening && portTries < 21) {
    portTries++
    PORT = portTries <= 20 ? WANT_PORT + portTries : 0
    return setTimeout(() => server.listen(PORT, '127.0.0.1'), 50)
  }
  readyReject(e)
  if (asApp) return
  if (e.code === 'EADDRINUSE') {
    console.error(`ポート${PORT}は使用中です。すでに起動していないか確認するか、config.json の gui.port を変えてください`)
  } else console.error(e)
  process.exit(1)
})

// 終わるとき: ボットを切断して、起動中のマイクラサーバーもきちんと止める (ワールドが壊れないように)
async function shutdown() {
  for (const m of bots.values()) { try { if (m.status !== 'disconnected') m.disconnect() } catch (_) {} }
  try { await servers.stopAll(30000) } catch (_) {}
  try { viaproxy.stopAll() } catch (_) {}
  try { relay.close() } catch (_) {}
  try { await remote.close() } catch (_) {}
  try { server.close() } catch (_) {}
}
const safe = fn => { try { return fn() } catch (_) { return null } }

// サーバーのログと状態を画面へ
servers.on('log', d => io.emit('srv:log', d))
servers.on('state', d => io.emit('srv:state', d))
// オフラインモード (online-mode=false) だと、全員が初期スキンになってしまう。
// サーバーに FabricTailor が入っていれば、人が初めて入ったときに、その人の本当のスキン (Mojangに登録してあるもの) を付ける。
// FabricTailor はスキンをワールドのプレイヤーデータに保存するので、1人1回だけでよい。
const fs = require('fs')
const skinDone = i => { inst.ensureFolder(i); return path.join(i.dataFolder, 'skins-applied.json') }
servers.on('join', ({ inst: i, name }) => {
  try {
    if (i.autoPlayerSkins === false || servers.onlineMode(i) || !servers.hasMod(i, /fabric-?tailor/i)) return
    const a = inst.active()
    const botNames = ((a && a.id === i.id ? config.bots : i.bots) || []).map(b => String(b.username).toLowerCase())
    if (botNames.includes(name.toLowerCase())) return // ボットは自分のスキンを自分で付ける
    let done = {}
    try { done = JSON.parse(fs.readFileSync(skinDone(i), 'utf8')) } catch (_) {}
    if (done[name.toLowerCase()]) return
    // 入った直後はまだ準備中のことがあるので、少し待ってから
    setTimeout(() => {
      try {
        servers.send(i, `execute as ${name} run skin set player ${name}`)
        done[name.toLowerCase()] = Date.now()
        fs.writeFileSync(skinDone(i), JSON.stringify(done, null, 1))
        io.emit('app:notice', { type: 'info', msg: `${name} さんに本当のスキンを付けました (FabricTailor)` })
      } catch (_) {}
    }, 3000)
  } catch (_) {}
})

// サーバーの起動が終わったら、そのインスタンスのボットを自動でつなぐ
servers.on('ready', i => {
  const a = inst.active()
  if (!a || a.id !== i.id || i.autoConnectBots === false) return
  let delay = 2000
  for (const m of bots.values()) {
    if (m.status !== 'disconnected') continue
    setTimeout(() => m.connect(), delay)
    delay += 4500
  }
})
module.exports = { ready, shutdown, get port() { return PORT }, serverRunning: () => servers.anyRunning() }

const anyBot = () => bots.values().next().value
process.on('unhandledRejection', e => anyBot()?.log('error', `内部エラー: ${e && e.message ? e.message : e}`))
process.on('uncaughtException', e => anyBot()?.log('error', `内部エラー: ${e && e.message ? e.message : e}`))
