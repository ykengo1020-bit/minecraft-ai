// マイクラのサーバー (鯖) をアプリから起動・停止する
// ・Fabric / Quilt / バニラ: サーバーの jar を java で起動する (メモリはインスタンスごとに決められる)
// ・Forge / NeoForge: サーバーのフォルダにある run.bat (Linuxなら run.sh) を使う (Forgeが作る起動用ファイル)
// ・コンソールの表示とコマンドの送信、server.properties のよく使う設定の変更もできる
const { spawn } = require('child_process')
const EventEmitter = require('events')
const fs = require('fs')
const path = require('path')

const MAX_LINES = 800
// server.properties でアプリから変えてよい項目
const PROP_KEYS = {
  'online-mode': 'bool', motd: 'text', 'max-players': 'int', difficulty: ['peaceful', 'easy', 'normal', 'hard'],
  gamemode: ['survival', 'creative', 'adventure', 'spectator'], pvp: 'bool', 'white-list': 'bool',
  'view-distance': 'int', 'simulation-distance': 'int', 'server-port': 'int', 'spawn-protection': 'int',
  'allow-flight': 'bool', hardcore: 'bool', 'level-seed': 'text'
}

class ServerManager extends EventEmitter {
  constructor() {
    super()
    this.procs = new Map() // instanceId -> 状態
  }

  state(inst) {
    const p = this.procs.get(inst.id)
    return {
      id: inst.id,
      status: p ? p.status : 'stopped', // stopped | starting | running | stopping
      players: p ? [...p.players] : [],
      startedAt: p ? p.startedAt : null,
      method: p ? p.method : null,
      exitCode: p ? p.exitCode : null,
      lines: p ? p.lines.slice(-300) : []
    }
  }
  isRunning(id) { const p = this.procs.get(id); return !!(p && p.status !== 'stopped') }
  anyRunning() { return [...this.procs.values()].some(p => p.status !== 'stopped') }

  folderOf(inst) {
    const f = inst.serverFolder
    if (!f) throw new Error('このインスタンスにはサーバーのフォルダが決まっていません。「設定」でサーバーのフォルダを選んでください')
    if (!fs.existsSync(f)) throw new Error(`サーバーのフォルダが見つかりません: ${f}`)
    return f
  }

  // どうやって起動するか決める
  plan(inst) {
    const folder = this.folderOf(inst)
    const files = fs.readdirSync(folder)
    const win = process.platform === 'win32'
    const mem = /^\d+[GgMm]$/.test(inst.serverMemory || '') ? inst.serverMemory.toUpperCase() : '4G'
    const java = inst.javaPath && inst.javaPath.trim() ? inst.javaPath.trim() : 'java'
    if (['forge', 'neoforge'].includes(inst.loader)) {
      const script = win ? 'run.bat' : 'run.sh'
      if (files.includes(script)) {
        // Forge の run.bat はメモリを user_jvm_args.txt から読む
        setForgeMemory(folder, mem)
        return win
          ? { cmd: 'cmd.exe', args: ['/d', '/c', script, 'nogui'], method: `${script} (メモリ ${mem})`, script: true }
          : { cmd: 'sh', args: [script, 'nogui'], method: `${script} (メモリ ${mem})`, script: true }
      }
    }
    const pick = [/^quilt-server-launch\.jar$/i, /^fabric-server-launch(er)?\.jar$/i, /^fabric-server-mc.*\.jar$/i, /^server\.jar$/i, /^minecraft_server.*\.jar$/i, /^(paper|purpur|spigot).*\.jar$/i]
    for (const re of pick) {
      const jar = files.find(f => re.test(f))
      if (jar) {
        return {
          cmd: java,
          // 日本語のログが文字化けしないように UTF-8 で出してもらう
          args: ['-Xms1G', `-Xmx${mem}`, '-Dfile.encoding=UTF-8', '-Dstdout.encoding=UTF-8', '-Dstderr.encoding=UTF-8', '-jar', jar, 'nogui'],
          method: `${jar} (メモリ ${mem})`
        }
      }
    }
    throw new Error('サーバーを起動するファイルが見つかりません (fabric-server-launch.jar / server.jar / run.bat など)')
  }

  eulaAccepted(inst) {
    try { return /^\s*eula\s*=\s*true\s*$/m.test(fs.readFileSync(path.join(this.folderOf(inst), 'eula.txt'), 'utf8')) } catch (_) { return false }
  }
  // 利用者が画面で「同意する」を押したときだけ呼ぶ
  acceptEula(inst) {
    const f = path.join(this.folderOf(inst), 'eula.txt')
    fs.writeFileSync(f, `#By changing the setting below to TRUE you are indicating your agreement to our EULA (https://aka.ms/MinecraftEULA).\n#${new Date().toString()}\neula=true\n`)
  }

  start(inst) {
    if (this.isRunning(inst.id)) throw new Error('サーバーはもう起動しています')
    const plan = this.plan(inst)
    if (!this.eulaAccepted(inst)) { const e = new Error('Minecraft の利用規約 (EULA) への同意が必要です'); e.code = 'EULA'; throw e }
    const st = { status: 'starting', players: new Set(), startedAt: Date.now(), method: plan.method, lines: [], exitCode: null, proc: null, killTimer: null }
    this.procs.set(inst.id, st)
    const push = line => {
      st.lines.push(line)
      if (st.lines.length > MAX_LINES) st.lines.splice(0, st.lines.length - MAX_LINES)
      this.emit('log', { id: inst.id, line })
      this.watch(inst, st, line)
    }
    push(`[アプリ] サーバーを起動します: ${plan.method}`)
    let proc
    try {
      proc = spawn(plan.cmd, plan.args, { cwd: this.folderOf(inst), windowsHide: true, env: { ...process.env } })
    } catch (e) {
      st.status = 'stopped'
      throw e
    }
    st.proc = proc
    const reader = stream => {
      let buf = ''
      stream.on('data', chunk => {
        buf += decode(chunk)
        let i
        while ((i = buf.indexOf('\n')) !== -1) { push(buf.slice(0, i).replace(/\r$/, '')); buf = buf.slice(i + 1) }
      })
      stream.on('end', () => { if (buf) push(buf) })
    }
    reader(proc.stdout)
    reader(proc.stderr)
    proc.on('error', e => {
      push(e.code === 'ENOENT'
        ? '[アプリ] Java が見つかりません。Java 21 以上を入れるか、インスタンスの「サーバー」タブで java.exe の場所を指定してください'
        : `[アプリ] 起動できませんでした: ${e.message}`)
    })
    proc.on('exit', code => {
      clearTimeout(st.killTimer)
      st.status = 'stopped'
      st.exitCode = code
      st.players.clear()
      push(`[アプリ] サーバーが止まりました (終了コード ${code})`)
      this.emitState(inst)
    })
    this.emitState(inst)
    return this.state(inst)
  }

  // ログから「起動完了」「誰が入った/出た」を読み取る
  watch(inst, st, line) {
    let changed = false
    if (st.status === 'starting' && /\]: Done \(|For help, type "help"/.test(line)) { st.status = 'running'; changed = true; this.emit('ready', inst) }
    let m = line.match(/\]: (\w{1,16}) joined the game/)
    if (m) { st.players.add(m[1]); changed = true; this.emit('join', { inst, name: m[1] }) }
    m = line.match(/\]: (\w{1,16}) left the game/)
    if (m) { st.players.delete(m[1]); changed = true }
    // Forge の run.bat は止まったあと「続行するには何かキーを押してください」で待つ
    if (st.status === 'stopping' && /続行するには|Press any key/i.test(line) && st.proc) { try { st.proc.stdin.write('\n') } catch (_) {} }
    if (changed) this.emitState(inst)
  }

  send(inst, command) {
    const st = this.procs.get(inst.id)
    if (!st || st.status === 'stopped' || !st.proc) throw new Error('サーバーは止まっています')
    const c = String(command || '').replace(/^\//, '').replace(/[\r\n]/g, ' ').trim()
    if (!c) return
    st.proc.stdin.write(c + '\n')
    st.lines.push(`> ${c}`)
    this.emit('log', { id: inst.id, line: `> ${c}` })
  }

  stop(inst, { force = false } = {}) {
    const st = this.procs.get(inst.id)
    if (!st || st.status === 'stopped' || !st.proc) return false
    if (force) { try { st.proc.kill() } catch (_) {} return true }
    st.status = 'stopping'
    try { st.proc.stdin.write('stop\n') } catch (_) {}
    // 1分たっても止まらなければ強制終了
    st.killTimer = setTimeout(() => { try { st.proc.kill() } catch (_) {} }, 60000)
    this.emitState(inst)
    return true
  }

  // アプリを閉じるとき: ワールドが壊れないように、全部のサーバーをきちんと止めてから終わる
  stopAll(timeout = 30000) {
    const running = [...this.procs.entries()].filter(([, s]) => s.status !== 'stopped' && s.proc)
    if (!running.length) return Promise.resolve()
    return new Promise(resolve => {
      let left = running.length
      const done = () => { if (--left <= 0) resolve() }
      for (const [, s] of running) {
        s.proc.once('exit', done)
        try { s.proc.stdin.write('stop\n') } catch (_) {}
        setTimeout(() => { try { s.proc.kill() } catch (_) {} }, timeout)
      }
    })
  }

  emitState(inst) { this.emit('state', { ...this.state(inst), lines: undefined }) }

  onlineMode(inst) {
    try { return !/^online-mode=false\s*$/m.test(fs.readFileSync(path.join(this.folderOf(inst), 'server.properties'), 'utf8')) } catch (_) { return true }
  }
  hasMod(inst, re) {
    try { return fs.readdirSync(path.join(this.folderOf(inst), 'mods')).some(f => re.test(f) && f.endsWith('.jar')) } catch (_) { return false }
  }

  // ---------- server.properties ----------
  readProps(inst) {
    const f = path.join(this.folderOf(inst), 'server.properties')
    const out = {}
    let text = ''
    try { text = fs.readFileSync(f, 'utf8') } catch (_) { return { exists: false, props: out, keys: PROP_KEYS } }
    for (const line of text.split(/\r?\n/)) {
      const m = line.match(/^([a-z0-9.-]+)=(.*)$/i)
      if (m && PROP_KEYS[m[1]]) out[m[1]] = m[2]
    }
    return { exists: true, props: out, keys: PROP_KEYS }
  }

  writeProps(inst, changes) {
    const f = path.join(this.folderOf(inst), 'server.properties')
    let text = ''
    try { text = fs.readFileSync(f, 'utf8') } catch (_) { text = '#Minecraft server properties\n' }
    const lines = text.split(/\r?\n/)
    for (const [k, raw] of Object.entries(changes || {})) {
      const type = PROP_KEYS[k]
      if (!type) continue
      let v = String(raw)
      if (type === 'bool') v = (raw === true || raw === 'true') ? 'true' : 'false'
      else if (type === 'int') { if (!/^\d+$/.test(v)) throw new Error(`${k} は数字で入れてください`) }
      else if (Array.isArray(type)) { if (!type.includes(v)) throw new Error(`${k} の値が正しくありません`) }
      else v = v.replace(/[\r\n]/g, ' ').slice(0, 200)
      const i = lines.findIndex(l => l.startsWith(k + '='))
      if (i >= 0) lines[i] = `${k}=${v}`
      else lines.splice(lines.length && lines[lines.length - 1] === '' ? lines.length - 1 : lines.length, 0, `${k}=${v}`)
    }
    fs.writeFileSync(f, lines.join('\n'))
  }
}

// Forge の run.bat が読むメモリ設定 (user_jvm_args.txt) を書き換える
function setForgeMemory(folder, mem) {
  const f = path.join(folder, 'user_jvm_args.txt')
  try {
    let t = fs.existsSync(f) ? fs.readFileSync(f, 'utf8') : ''
    t = t.split(/\r?\n/).filter(l => !/^\s*-Xmx/i.test(l)).join('\n').replace(/\n*$/, '\n') + `-Xmx${mem}\n`
    fs.writeFileSync(f, t)
  } catch (_) {}
}

// ログの文字コード: UTF-8 で読めなければ Shift_JIS (日本語のWindows) として読む
function decode(chunk) {
  const s = chunk.toString('utf8')
  if (!s.includes('\uFFFD')) return s
  try { return new TextDecoder('shift_jis').decode(chunk) } catch (_) { return s }
}

module.exports = { ServerManager, PROP_KEYS }
