// 設定やデータを保存する場所
// ・start.bat で動かすとき (ソースのまま): これまでどおり MinecraftAI フォルダの中
// ・配布版 (exe): main.js が MCAI_DATA_DIR を決める
//     インストール版 → ドキュメント\MinecraftAI
//     ポータブル版・Zip版 → exe の横の「MinecraftAI-data」フォルダ
const fs = require('fs')
const path = require('path')

const APP_ROOT = path.join(__dirname, '..') // アプリ本体 (配布版では読み取り専用のことがある)
const DATA = process.env.MCAI_DATA_DIR ? path.resolve(process.env.MCAI_DATA_DIR) : APP_ROOT
try { fs.mkdirSync(DATA, { recursive: true }) } catch (_) {}

const data = (...p) => path.join(DATA, ...p)

// 配布版で初めて起動したとき、同梱の設計図をデータの場所にコピーする
if (DATA !== APP_ROOT) {
  const from = path.join(APP_ROOT, 'blueprints')
  const to = data('blueprints')
  try {
    if (!fs.existsSync(to) && fs.existsSync(from)) {
      fs.mkdirSync(to, { recursive: true })
      for (const f of fs.readdirSync(from)) if (f.endsWith('.json')) fs.writeFileSync(path.join(to, f), fs.readFileSync(path.join(from, f)))
    }
  } catch (_) {}
}

module.exports = { APP_ROOT, DATA, data }
