// 中継役を、自分のCloudflareに置く。アプリの「中継役を置く」ボタンから動く (黒い画面)
const { spawnSync } = require('child_process')
const fs = require('fs')
const path = require('path')
const out = path.join(__dirname, 'result.json')
try { fs.unlinkSync(out) } catch (_) {}
console.log(`
==============================================
  Minecraft AI の中継役を、Cloudflareに置きます
==============================================
 ・ブラウザが開いたら、自分のCloudflareにログインして「Allow (許可)」を押してください
 ・英語で「(Y/n)」と聞かれたら、y を打って Enter
 ・「workers.dev subdomain」を聞かれたら、好きな英数字の名前を打って Enter
   (アドレスの一部になります。初めての人だけ)
 ・1回目は、道具のダウンロードに数分かかります
`)
const r = spawnSync('npx --yes wrangler@4 deploy', { cwd: __dirname, shell: true, stdio: 'inherit', env: { ...process.env, WRANGLER_OUTPUT_FILE_PATH: out, WRANGLER_SEND_METRICS: 'false', WRANGLER_HIDE_BANNER: 'true' } })
let url = ''
try { for (const l of fs.readFileSync(out, 'utf8').split('\n')) { if (!l.trim()) continue; const d = JSON.parse(l); if (d.type === 'deploy') url = (d.targets || []).find(t => /^https:\/\/[\w.-]+\.workers\.dev\/?$/.test(t)) || url } } catch (_) {}
if (r.status === 0 && url) console.log(`\nできました！ アプリの画面に戻ってください。\n${url}\n`)
else { console.log('\n[!] うまく置けませんでした。上の英語の文を写真にとって、Claudeに見せてください。\n'); process.exitCode = 1 }
