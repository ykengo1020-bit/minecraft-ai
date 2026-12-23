// start.bat から呼ばれる: 入っているライブラリが package.json の求めるバージョンより古ければ 1 を返す
// (アプリを新しくしたときに、古いライブラリのままにならないように)
const fs = require('fs')
const path = require('path')
const root = path.join(__dirname, '..')
const need = require(path.join(root, 'package.json')).dependencies || {}
const parse = v => String(v).replace(/^[^\d]*/, '').split(/[.+-]/).slice(0, 3).map(n => parseInt(n, 10) || 0)
let ok = true
for (const [name, range] of Object.entries(need)) {
  if (name === 'electron') continue // electron は start.bat が別に調べる
  let have
  try { have = JSON.parse(fs.readFileSync(path.join(root, 'node_modules', name, 'package.json'), 'utf8')).version } catch (_) { ok = false; console.log(`missing: ${name}`); continue }
  const [w1, w2, w3] = parse(range), [h1, h2, h3] = parse(have)
  const newer = h1 > w1 || (h1 === w1 && (h2 > w2 || (h2 === w2 && h3 >= w3)))
  if (!newer || (range.startsWith('^') && h1 !== w1)) { ok = false; console.log(`old: ${name} ${have} (need ${range})`) }
}
process.exit(ok ? 0 : 1)
