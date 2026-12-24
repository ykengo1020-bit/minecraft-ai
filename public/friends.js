// ================= 友達 (持ち主の画面) =================
let fr = null, permFor = null, permD = null
const askCount = () => fr ? fr.accounts.filter(a => a.status === 'pending').length + fr.asks.length : 0
const botName = id => (bots.find(b => b.id === id) || {}).username
const fEmit = (ev, d, done) => socket.emit(ev, d, r => { if (!r.ok) return toast(r.error, 'error'); done && done() })
function renderFriends() {
  if (!fr) return
  const n = askCount()
  $('#friendBadge').textContent = n || '!'; $('#friendBadge').classList.toggle('hidden', !n && !(rl && rl.old && rl.on))
  const st = remoteState, on = fr.enabled && st && st.open
  $('#friendEnabled').checked = fr.enabled; $('#friendEnabled').disabled = isRemoteView
  $('#friendState').textContent = fr.paused ? '全員おやすみ中' : on ? '受付中' : 'オフ'; $('#friendState').classList.toggle('on', !!on && !fr.paused)
  $('#friendSub').textContent = fr.paused ? '「再開する」を押すまで、友達は何もできません' : on ? '同じWi-Fiの友達が申し込めます' : 'オンにすると、友達が申し込めるようになります'
  $('#friendStop').innerHTML = fr.paused ? '再開する' : `${icon('stop', 'inline')}全員を止める`; $('#friendStop').className = fr.paused ? 'btn btn-primary' : 'btn btn-danger'
  $('#friendOpen').classList.toggle('hidden', !on)
  if (on) {
    const urls = st.addresses.map(a => `http://${a.address}:${st.port}/friend`)
    $('#friendUrls').innerHTML = urls.map((u, i) => `<div class="remote-url ${i ? 'sub' : ''}"><code>${esc(u)}</code><button type="button" class="btn btn-sm" data-copy="${esc(u)}">コピー</button></div>`).join('') || '<div class="muted">このパソコンが家のネットワークにつながっていないようです</div>'
    $('#friendQr').classList.toggle('hidden', !urls[0])
    if (urls[0] && $('#friendQr').dataset.u !== urls[0] && typeof qrcode === 'function') { const q = qrcode(0, 'M'); q.addData(urls[0]); q.make(); $('#friendQr').innerHTML = q.createSvgTag({ cellSize: 5, margin: 2, scalable: true }); $('#friendQr').dataset.u = urls[0] }
  }
  $('#friendAlerts').innerHTML = fr.accounts.filter(a => a.status === 'pending').map(a => `<div class="friend-ask" data-id="${esc(a.id)}"><b>${esc(a.name)}</b> が「使いたい」と言っています<div class="muted small">${a.far ? '別のWi-Fiから・' : ''}${a.mc ? `マイクラの名前: ${esc(a.mc)}・` : ''}${esc(a.agent)}・${esc(ago(a.created))}</div><div class="acts"><button class="btn btn-primary btn-sm" data-f="ok">内容を決めて許可</button><button class="btn btn-danger btn-sm" data-f="no">ことわる</button></div></div>`).join('') +
    fr.asks.map(q => `<div class="friend-ask" data-ask="${esc(q.id)}"><b>${esc(q.name)}</b> が、プログラム「${esc(q.title)}」を <b>${esc(q.bot)}</b> で動かしたいと言っています<pre>${q.lines.map(l => '　'.repeat(l.d) + esc(l.t)).join('\n')}</pre><div class="acts"><button class="btn btn-primary btn-sm" data-f="run">許可して動かす</button><button class="btn btn-danger btn-sm" data-f="deny">ことわる</button></div></div>`).join('')
  $('#friendRuns').innerHTML = fr.runs.map(r => `<div class="friend-row"><div><b>${esc(r.name)}</b> → ${esc(r.bot)}<div class="muted small">${esc(r.what)}</div></div></div>`).join('') || '<div class="muted">今は、だれも使っていません</div>'
  const cmds = Object.fromEntries(fr.cmds.map(c => [c.id, c.name]))
  $('#friendList').innerHTML = fr.accounts.filter(a => a.status !== 'pending').map(a => {
    const p = a.perm
    const sum = a.status === 'blocked' ? '使えないようにしています' : [p.bots.map(botName).filter(Boolean).join('・') || 'ボットなし', p.cmds.map(c => cmds[c]).join('・'), `一度に${p.max}まで`, `1回${p.minutes}分まで`, p.area ? `範囲 (${p.area.x1}, ${p.area.z1})〜(${p.area.x2}, ${p.area.z2})` : '範囲の制限なし', a.own ? `友達が決めた範囲 (${a.own.x1}, ${a.own.z1})〜(${a.own.x2}, ${a.own.z2})` : '', p.hours ? `${p.hours.from}〜${p.hours.to}` : 'いつでも', { no: 'プログラムは使えない', ask: 'プログラムは毎回許可', yes: 'プログラムもすぐ動かせる' }[p.program]].filter(Boolean).join(' / ')
    return `<div class="friend-row" data-id="${esc(a.id)}"><div><span class="dot ${a.online ? 'on' : ''}" style="display:inline-block"></span> <b>${esc(a.name)}</b>${a.mc ? ` <span class="muted small">${esc(a.mc)}</span>` : ''}<div class="muted small">${esc(sum)}</div></div>
      <div class="acts"><button class="btn btn-sm" data-f="ok">${a.status === 'ok' ? '内容を変える' : 'もう一度許可'}</button>${a.status === 'ok' ? '<button class="btn btn-sm btn-danger" data-f="no">使えなくする</button>' : '<button class="btn btn-sm btn-danger" data-f="rm">一覧から消す</button>'}</div></div>`
  }).join('') || '<div class="muted">まだ、だれも許可していません</div>'
  $('#friendLog').innerHTML = fr.history.map(h => `<div><span class="muted">${esc(new Date(h.at).toLocaleString('ja-JP', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' }))}</span> ${h.name ? `<b>${esc(h.name)}</b> ` : ''}${esc(h.text)}</div>`).join('') || '<div class="muted">まだ記録がありません</div>'
}
document.getElementById('page-friends').addEventListener('click', ev => {
  const c = ev.target.closest('[data-copy]')
  if (c) return navigator.clipboard.writeText(c.dataset.copy).then(() => toast('コピーしました'), () => toast('コピーできませんでした', 'error'))
  const b = ev.target.closest('[data-f]')
  if (!b) return
  const q = b.closest('[data-ask]'), r = b.closest('[data-id]')
  if (q) return fEmit('friends:answer', { id: q.dataset.ask, ok: b.dataset.f === 'run' }, () => toast(b.dataset.f === 'run' ? '動かし始めました' : 'ことわりました'))
  if (b.dataset.f === 'ok') return openPerm(r.dataset.id)
  fEmit(b.dataset.f === 'rm' ? 'friends:remove' : 'friends:decide', { id: r.dataset.id, ok: false })
})
$('#friendEnabled').addEventListener('change', ev => {
  const on = ev.target.checked
  socket.emit('friends:enable', { on }, r => { if (!r.ok) { ev.target.checked = !on; toast(r.error, 'error') } else toast(on ? '受付を始めました' : '受付を終わりました') })
})
$('#friendStop').addEventListener('click', () => fEmit('friends:pause', { on: !fr.paused }, () => toast(fr.paused ? '全員を止めました' : '再開しました')))

// ---- 許可する内容 ----
function openPerm(id) {
  const a = fr.accounts.find(x => x.id === id)
  permFor = a; permD = JSON.parse(JSON.stringify(a.perm))
  if (!permD.bots.length && bots.length === 1) permD.bots = [bots[0].id]
  $('#permTitle').textContent = `${a.name} に許可する内容`; $('#permOk').textContent = a.status === 'ok' ? '保存する' : '許可する'
  drawPerm(); $('#permModal').classList.remove('hidden')
}
function drawPerm() {
  const p = permD, b = (k, v, on, t, c = '') => `<button type="button" class="pickbtn ${c}" data-k="${k}" data-v="${esc(v)}" aria-pressed="${!!on}">${esc(t)}</button>`
  $('#permBody').innerHTML = `<h3>使っていいボット</h3><div class="picks">${bots.map(x => b('bots', x.id, p.bots.includes(x.id), x.username)).join('')}</div>
    <h3>使っていい命令</h3><div class="picks">${fr.cmds.map(c => b('cmds', c.id, p.cmds.includes(c.id), c.name, c.risky ? 'risky' : '')).join('')}</div><p class="muted small">オレンジは、広い範囲を変えられる命令です。よく知っている友達だけにしてください。</p>
    <h3>プログラム</h3><div class="picks">${[['no', '使えない'], ['ask', '毎回、私が中身を見て許可'], ['yes', 'すぐ動かせる']].map(([v, t]) => b('program', v, p.program === v, t)).join('')}</div>
    <h3>量</h3><div class="perm-line">一度に <input id="pmMax" inputmode="numeric" value="${p.max}" aria-label="一度にできる数"> 個まで。1回 <input id="pmMin" inputmode="numeric" value="${p.minutes}" aria-label="1回の分数"> 分まで</div>
    <h3>動いていい範囲</h3><div class="picks">${b('area', '', !p.area, '制限なし')}${b('area', '1', p.area, '範囲を決める')}</div>${p.area ? `<div class="perm-line" style="margin-top:8px">${[['x1', 'X'], ['z1', 'Z'], ['x2', 'X'], ['z2', 'Z']].map(([k, t], i) => `${i === 2 ? ' 〜 ' : ''}<input data-area="${k}" value="${esc(p.area[k])}" placeholder="${t}" aria-label="${t}座標">`).join('')}</div><p class="muted small">ボットがこの範囲から出たら、自動で止めます。</p>` : ''}
    <h3>使える時間</h3><div class="picks">${b('hours', '', !p.hours, 'いつでも')}${b('hours', '1', p.hours, '時間を決める')}</div>${p.hours ? `<div class="perm-line" style="margin-top:8px"><input type="time" data-hour="from" value="${esc(p.hours.from)}" aria-label="何時から"> 〜 <input type="time" data-hour="to" value="${esc(p.hours.to)}" aria-label="何時まで"></div>` : ''}<p class="limit-msg" id="permMsg" role="status"></p>`
}
$('#permBody').addEventListener('input', ev => {
  const t = ev.target
  if (t.id === 'pmMax') permD.max = t.value; else if (t.id === 'pmMin') permD.minutes = t.value
  else if (t.dataset.area) permD.area[t.dataset.area] = t.value.normalize('NFKC').trim(); else if (t.dataset.hour) permD.hours[t.dataset.hour] = t.value
})
$('#permBody').addEventListener('click', ev => {
  const t = ev.target.closest('[data-k]')
  if (!t) return
  const { k, v } = t.dataset, p = permD
  if (k === 'bots' || k === 'cmds') p[k] = p[k].includes(v) ? p[k].filter(x => x !== v) : [...p[k], v]
  else if (k === 'program') p.program = v
  else if (k === 'area') p.area = v ? p.area || { x1: '', z1: '', x2: '', z2: '' } : null
  else p.hours = v ? p.hours || { from: '09:00', to: '21:00' } : null
  drawPerm()
})
$('#permCancel').addEventListener('click', () => $('#permModal').classList.add('hidden'))
$('#permForm').addEventListener('submit', ev => {
  ev.preventDefault()
  socket.emit('friends:decide', { id: permFor.id, ok: true, perm: permD }, r => {
    if (!r.ok) { $('#permMsg').textContent = r.error; return }
    $('#permModal').classList.add('hidden'); toast('保存しました')
  })
})
// ---- 別のWi-Fi (中継役) ----
let rl = null, rlKey = ''
function renderRelay() {
  if (!rl || !fr) return
  const live = rl.status === 'on' && fr.enabled
  $('#relayOn').classList.toggle('hidden', !rl.url); $('#relayOn').checked = rl.on; $('#relayOn').disabled = isRemoteView
  $('#relayState').textContent = !rl.url ? '別のWi-Fi' : !rl.on ? 'オフ' : live ? '別のWi-Fiも受付中' : !fr.enabled ? '受付がオフです' : rl.status === 'error' ? 'つながりません' : 'つないでいます…'
  $('#relayState').classList.toggle('on', live && !fr.paused)
  $('#relaySub').textContent = rl.on && fr.enabled && rl.error ? rl.error : !rl.url ? '離れた友達にも使ってもらえます' : live ? '招待リンクを持っている友達が申し込めます' : rl.on ? '左の「受付」をオンにすると使えます' : 'オンにすると、別のWi-Fiの友達も使えます'
  const key = JSON.stringify([rl.url, rl.link, rl.on, rl.old, rl.setting])
  if (key === rlKey) return
  rlKey = key
  const setup = (t, big) => rl.setting ? '<div class="muted">黒い画面の案内にそって進めてください。終わると、ここが自動で変わります。</div>' : `<div><button type="button" class="btn ${!rl.url || big ? 'btn-primary' : 'btn-sm'}" data-rl="setup">${t}</button></div>`
  $('#relayOpen').innerHTML = !rl.url ? `<div class="remote-urls"><div class="muted small">自分のCloudflare (無料) に、小さな中継役を置きます。アプリも友達もそこへつなぎに行くので、ルーターの設定はいりません。パソコンは直接公開されません。</div>${setup('中継役を置く')}</div>`
    : `${rl.on ? '<div class="remote-qr" id="relayQr" aria-label="招待リンクのQRコード"></div>' : ''}<div class="remote-urls">${rl.on ? `<div class="muted small">招待リンク。使ってもらいたい友達だけに送ってください</div><div class="remote-url sub"><code class="relay-link">${esc(rl.link)}</code></div><div class="acts"><button type="button" class="btn btn-primary btn-sm" data-copy="${esc(rl.link)}">リンクをコピー</button><button type="button" class="btn btn-sm" data-rl="invite">リンクを作り直す</button></div>` : ''}${rl.old ? '<div class="relay-old">友達の画面が古いままです。下のボタンで中継役を置き直してください。次からは自動で新しくなります。</div>' : ''}${setup('中継役を置き直す', rl.old)}</div>`
  if ($('#relayQr') && typeof qrcode === 'function') { const q = qrcode(0, 'M'); q.addData(rl.link); q.make(); $('#relayQr').innerHTML = q.createSvgTag({ cellSize: 5, margin: 2, scalable: true }) }
}
$('#relayOn').addEventListener('change', ev => { const on = ev.target.checked; socket.emit('relay:set', { on }, r => { if (!r.ok) { ev.target.checked = !on; toast(r.error, 'error') } }) })
$('#relayOpen').addEventListener('click', ev => {
  const b = ev.target.closest('[data-rl]')
  if (!b) return
  if (b.dataset.rl === 'setup') return fEmit('relay:setup', {}, () => toast('黒い画面を開きました'))
  if (b.dataset.sure) return fEmit('relay:invite', {}, () => toast('新しいリンクにしました'))
  b.dataset.sure = 1; b.textContent = '前のリンクを使えなくする？もう一度押す'
})
const setRelay = r => { rl = r; renderFriends(); renderRelay() }
socket.on('relay', setRelay)
socket.on('init', d => setTimeout(() => setRelay(d.relay)))
const setFriends = f => { fr = f; renderFriends(); renderRelay() }
socket.on('init', d => { setTimeout(() => setFriends(d.friends)); setTimeout(loadRemote) })
socket.on('friends', setFriends)
socket.on('remote:state', () => setTimeout(renderFriends))
socket.on('friends:new', d => toast(d.program ? `${d.name} が、プログラム「${d.program}」を動かしたいと言っています` : `${d.name} が「使いたい」と言っています`))
$('.nav-item[data-page="friends"]').addEventListener('click', () => { loadRemote(); setTimeout(renderFriends, 150) })
