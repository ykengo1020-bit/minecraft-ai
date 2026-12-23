// ViaProxy: ボットが直接話せない新しいバージョン (26.2〜26.4.1 など) のサーバーに、変換しながらつなぐ中継ソフト
// https://github.com/ViaVersion/ViaProxy (GPL-3.0)
// ・初めて使うとき、GitHub から公式の jar を自動でダウンロードする (中身はハッシュで確かめる)
// ・このパソコンの中だけ (127.0.0.1) で待ち受けて、サーバーへの通信を変換する
// ・同じサーバーにつなぐボットは、1つの ViaProxy を共有する
const { spawn, execFile } = require('child_process')
const fs = require('fs')
const path = require('path')
const net = require('net')
const https = require('https')
const crypto = require('crypto')

const VERSION = '3.5.1' // ViaVersion / ViaBackwards 5.13.2 入り: 26.4.1 まで対応
const URL = `https://github.com/ViaVersion/ViaProxy/releases/download/v${VERSION}/ViaProxy-${VERSION}.jar`
const SHA256 = 'd2e5a69bea90e3b5d9e1c8be182070f9af22b008d1ba2ddae998bd3961be660c'
const ALLOWED_HOSTS = /^(github\.com|objects\.githubusercontent\.com|release-assets\.githubusercontent\.com)$/

const TOOLS = path.join(__dirname, '..', 'tools')
const JAR = path.join(TOOLS, `ViaProxy-${VERSION}.jar`)
const WORK = path.join(TOOLS, 'viaproxy')

const proxies = new Map() // "host:port" -> { proc, port, ready, lines }
let downloading = null
let javaResolver = () => 'java'
function setJava(fn) { javaResolver = fn }

function download(log) {
  if (fs.existsSync(JAR)) return Promise.resolve(JAR)
  if (downloading) return downloading
  fs.mkdirSync(TOOLS, { recursive: true })
  log('system', `変換ソフト ViaProxy ${VERSION} をダウンロードしています (約50MB、初回だけ)…`)
  downloading = new Promise((resolve, reject) => {
    const tmp = JAR + '.part'
    const get = (url, hops) => {
      const host = new globalThis.URL(url).hostname
      if (!ALLOWED_HOSTS.test(host) || hops > 5) return reject(new Error('ダウンロード先がおかしいので中止しました'))
      https.get(url, { headers: { 'User-Agent': 'MinecraftAI' } }, res => {
        if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) { res.resume(); return get(new globalThis.URL(res.headers.location, url).href, hops + 1) }
        if (res.statusCode !== 200) { res.resume(); return reject(new Error(`ダウンロードできませんでした (HTTP ${res.statusCode})`)) }
        const hash = crypto.createHash('sha256')
        const out = fs.createWriteStream(tmp)
        res.on('data', c => hash.update(c))
        res.pipe(out)
        out.on('finish', () => {
          if (hash.digest('hex') !== SHA256) { fs.rmSync(tmp, { force: true }); return reject(new Error('ダウンロードしたファイルが壊れているか、ちがうファイルでした')) }
          fs.renameSync(tmp, JAR)
          log('system', 'ViaProxy のダウンロードが終わりました')
          resolve(JAR)
        })
        out.on('error', reject)
      }).on('error', e => reject(new Error(`ダウンロードできませんでした: ${e.message}`)))
    }
    get(URL, 0)
  }).finally(() => { downloading = null })
  return downloading
}

// Java 17 以上があるか (ViaProxy に必要)
function checkJava(java) {
  return new Promise((resolve, reject) => {
    execFile(java, ['-version'], { windowsHide: true, timeout: 15000 }, (err, stdout, stderr) => {
      if (err && err.code === 'ENOENT') return reject(new Error('Java が見つかりません。Java 17 以上を入れるか、インスタンスの「サーバー」タブで java.exe の場所を指定してください'))
      const m = String(stderr || stdout).match(/version "(\d+)(?:\.(\d+))?/)
      const major = m ? (m[1] === '1' ? Number(m[2]) : Number(m[1])) : 0
      if (major && major < 17) return reject(new Error(`Java ${major} は古すぎます。ViaProxy には Java 17 以上が必要です`))
      resolve(major)
    })
  })
}

function freePort() {
  return new Promise((resolve, reject) => {
    const s = net.createServer()
    s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => resolve(p)) })
    s.on('error', reject)
  })
}

function waitPort(port, proc, ms) {
  return new Promise((resolve, reject) => {
    const end = Date.now() + ms
    const tryOnce = () => {
      if (proc.exitCode !== null) return reject(new Error('ViaProxy が止まってしまいました'))
      const sock = net.connect(port, '127.0.0.1')
      sock.once('connect', () => { sock.destroy(); resolve() })
      sock.once('error', () => { sock.destroy(); if (Date.now() > end) reject(new Error('ViaProxy の起動に時間がかかりすぎました')); else setTimeout(tryOnce, 400) })
    }
    tryOnce()
  })
}

// host:port のサーバーへの中継を用意して、ボットがつなぐ先 (127.0.0.1:ポート) を返す
async function ensure({ host, port, java, log = () => {} }) {
  java = java || javaResolver() || 'java'
  const key = `${String(host).toLowerCase()}:${port}`
  const cur = proxies.get(key)
  if (cur && cur.proc.exitCode === null) { await cur.ready; return { host: '127.0.0.1', port: cur.port } }

  await download(log)
  await checkJava(java)
  fs.mkdirSync(WORK, { recursive: true })
  const localPort = await freePort()
  const args = ['-jar', JAR, 'cli',
    '--bind-address', `127.0.0.1:${localPort}`,
    '--backend-address', `${host}:${port}`,
    '--auth-method', 'none']
  log('system', `ViaProxy を起動して ${host}:${port} への変換を始めます…`)
  const proc = spawn(java, args, { cwd: WORK, windowsHide: true })
  const st = { proc, port: localPort, lines: [] }
  const keep = chunk => {
    for (const line of String(chunk).split(/\r?\n/)) {
      if (!line.trim()) continue
      st.lines.push(line)
      if (st.lines.length > 60) st.lines.shift()
      if (/\b(ERROR|Exception)\b/.test(line)) log('error', `ViaProxy: ${line.replace(/^\[[^\]]*\]\s*/, '').slice(0, 300)}`)
    }
  }
  proc.stdout.on('data', keep)
  proc.stderr.on('data', keep)
  proc.on('exit', code => { if (proxies.get(key) === st) proxies.delete(key); if (code) log('error', `ViaProxy が止まりました (終了コード ${code})`) })
  st.ready = waitPort(localPort, proc, 90000)
  proxies.set(key, st)
  try { await st.ready } catch (e) {
    try { proc.kill() } catch (_) {}
    proxies.delete(key)
    const tail = st.lines.slice(-5).join(' / ')
    throw new Error(e.message + (tail ? ` (${tail.slice(0, 300)})` : ''))
  }
  log('system', 'ViaProxy の準備ができました')
  return { host: '127.0.0.1', port: localPort }
}

function stopAll() {
  for (const st of proxies.values()) { try { st.proc.kill() } catch (_) {} }
  proxies.clear()
}

module.exports = { ensure, stopAll, setJava, VERSION, JAR }
