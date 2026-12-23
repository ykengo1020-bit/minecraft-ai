// 対応バージョンの整理
// ・mineflayer が直接話せるバージョン (1.8.8〜26.1.x) → そのままつなぐ
// ・それより新しいバージョン (26.2〜26.4.1 など) → ViaProxy で変換してつなぐ (src/viaproxy.js)
// ・「auto」→ サーバーに聞いてから決める
const mineflayerVersion = require('mineflayer/lib/version')
const minecraftData = require('minecraft-data')

// mineflayer のデータがまだ無い、新しいバージョン (ViaProxy で変換する)
// 新しいマイクラが出たら、ここに足す (ViaProxy が対応していれば動く)
const PROXY_VERSIONS = ['26.2', '26.3', '26.4', '26.4.1']

const isRelease = v => /^\d+\.\d+(\.\d+)?$/.test(v)

function cmp(a, b) {
  const pa = String(a).split('.').map(n => parseInt(n, 10) || 0)
  const pb = String(b).split('.').map(n => parseInt(n, 10) || 0)
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] || 0) - (pb[i] || 0)
    if (d) return d
  }
  return 0
}

let LATEST_MAJOR = mineflayerVersion.latestSupportedVersion
try { LATEST_MAJOR = minecraftData(mineflayerVersion.latestSupportedVersion).version.majorVersion } catch (_) {}

// mineflayer が直接対応しているか
function isNative(v) {
  if (!v || !isRelease(v)) return false
  let d
  try { d = minecraftData(v) } catch (_) { return false }
  if (!d || !d.protocol) return false
  if (cmp(v, mineflayerVersion.oldestSupportedVersion) < 0) return false
  // mineflayer がテストしたいちばん新しいバージョンと同じ大きな版 (26.1 → 26.1.2 もOK) まで
  return cmp(d.version.majorVersion, LATEST_MAJOR) <= 0
}

// 直接つなげる中でいちばん新しいリリース版 (ViaProxy を通すときにボットが名乗るバージョン)
const NATIVE_LIST = minecraftData.versions.pc
  .map(v => v.minecraftVersion)
  .filter((v, i, a) => isRelease(v) && a.indexOf(v) === i && isNative(v))
  .sort((a, b) => cmp(b, a))
const NATIVE_LATEST = NATIVE_LIST[0]
const NATIVE_OLDEST = NATIVE_LIST[NATIVE_LIST.length - 1]

const isProxy = v => isRelease(v) && !isNative(v) && cmp(v, NATIVE_LATEST) > 0

// 画面に出す一覧 (新しい順)
function list() {
  const proxy = PROXY_VERSIONS.filter(v => cmp(v, NATIVE_LATEST) > 0)
  return [...proxy.sort((a, b) => cmp(b, a)), ...NATIVE_LIST]
}

// プロトコル番号 → 直接つなげるバージョン名 (サーバーに聞いた答えから決めるとき)
function nativeByProtocol(protocol) {
  const hits = (minecraftData.postNettyVersionsByProtocolVersion.pc[protocol] || [])
    .map(v => v.minecraftVersion).filter(isNative).sort((a, b) => cmp(b, a))
  return hits[0] || null
}

// 設計図などのブロック名チェックに使うデータ
let current = '1.20.1'
function setCurrent(v) { current = v || '1.20.1' }
function getCurrent() { return current }
function data(v = current) {
  const use = isNative(v) ? v : NATIVE_LATEST
  try { return minecraftData(use) } catch (_) { return null }
}
// 表示用の名前 (プロンプトなど)
function label(v) { return !v || v === 'auto' ? `${NATIVE_OLDEST}〜${list()[0]} のどれか` : v }

module.exports = { PROXY_VERSIONS, NATIVE_LATEST, NATIVE_OLDEST, cmp, isNative, isProxy, isRelease, list, nativeByProtocol, setCurrent, getCurrent, data, label }
