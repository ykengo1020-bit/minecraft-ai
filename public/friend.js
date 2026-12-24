// 友達の画面。見せてよい物はサーバーが選んで送ってくる。許可の判定も全部サーバーでする
const $ = s => document.querySelector(s), $$ = s => [...document.querySelectorAll(s)]
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => '&#' + c.charCodeAt(0) + ';')
hydrateIcons()
let me = null, sel = '', formKey = ''
const far = !!window.mcaiRelay // 中継役から開いているか
// 招待リンクのしるし。アドレスの # の後ろはサーバーに送られないので、記録にも残らない
let invite = (location.hash.match(/^#i=([\w-]+)/) || [])[1] || ''
try { if (invite) { sessionStorage.setItem('invite', invite); history.replaceState(null, '', location.pathname) } else invite = sessionStorage.getItem('invite') || '' } catch (_) {}
const toast = (t, k = 'ok') => { const e = document.createElement('div'); e.className = 'toast ' + k; e.textContent = t; $('#toasts').appendChild(e); setTimeout(() => e.remove(), 4000) }
const socket = io('/friend', { autoConnect: false, reconnectionDelayMax: 5000 })
const gate = (box, title, text) => {
  $('#gate').classList.remove('hidden'); $('#main').classList.add('hidden')
  $('#joinBox').classList.toggle('hidden', box !== 'join'); $('#waitBox').classList.toggle('hidden', box === 'join')
  if (title) { $('#waitTitle').textContent = title; $('#waitText').textContent = text || '' }
}
socket.on('connect_error', e => {
  if (e.message === 'join') return gate('join')
  if (e.message === 'host') return gate('wait', '今は使えません', '持ち主のアプリが閉じているか、受付がオフです。使えるようになると、自動でつながります。')
  if (e.message === 'full') return gate('wait', '今はつなげません', '人が多いか、同じ画面をいくつも開いています。自動でもう一度ためします。')
  if (e.message === 'off') return gate('wait', '今は受付していません', '持ち主が受付をオンにすると、使えるようになります。')
  gate('wait', 'つながりません', far ? 'インターネットにつながっているか確かめてください。自動でもう一度ためします。' : '同じWi-Fiにつながっているか確かめてください。自動でもう一度ためします。')
  if (!socket.active) setTimeout(() => socket.connect(), 5000)
})
socket.on('disconnect', why => { gate('wait', '接続が切れました', '自動でつなぎ直します。'); if (why === 'io server disconnect') setTimeout(() => socket.connect(), 3000) })
socket.on('gone', () => gate('join'))
$('#joinForm').addEventListener('submit', async ev => {
  ev.preventDefault()
  $('#gateMsg').textContent = ''
  try {
    const r = await (await fetch('/friend-join', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: $('#jName').value, mc: $('#jMc').value.trim(), invite }) })).json()
    if (!r.ok) { $('#gateMsg').textContent = r.error; return }
    socket.disconnect().connect()
  } catch (e) { $('#gateMsg').textContent = '送れませんでした。もう一度ためしてください。' }
})
socket.on('me', v => {
  me = v
  if (v.status === 'pending') return gate('wait', '許可を待っています', `「${v.name}」で申し込みました。持ち主が許可すると、自動でこの画面が変わります。`)
  if (v.status !== 'ok') return gate('wait', '使えません', '持ち主が、使えないように設定しています。')
  $('#gate').classList.add('hidden'); $('#main').classList.remove('hidden')
  if (!v.bots.some(b => b.id === sel)) sel = v.bots[0] ? v.bots[0].id : ''
  render(); sendFrame()
})
const bot = () => me.bots.find(b => b.id === sel)
const can = c => me.perm.cmds.some(x => x.id === c)
const pips = (id, kind, v, on) => { $(id).innerHTML = Array.from({ length: 10 }, (_, i) => `<i class="pip ${kind} ${!on ? 'off' : v - i * 2 >= 2 ? 'full' : v - i * 2 === 1 ? 'half' : 'empty'}"></i>`).join('') }
const QUICK = [['follow', 'follow', 'ついてきて'], ['come', 'pin', 'こっちに来て'], ['farm', 'sun', '畑の世話をして'], ['eat', 'apple', '食べて'], ['sleep', 'moon', '寝て'], ['jump', 'up', 'ジャンプ']]
const xyz = (s = '') => ['x', 'y', 'z'].map(a => `<input name="${a + s}" placeholder="${a.toUpperCase()}" required aria-label="${a.toUpperCase()}座標" autocomplete="off">`).join('')
const n = (v, t, k = 'n') => `<input name="${k}" type="number" min="${k === 'keep' ? 0 : 1}" value="${v}" required aria-label="数">${t}`
const w = (k, t, req = true) => `<input class="w" name="${k}" placeholder="${t}"${req ? ' required' : ''} autocomplete="off" autocapitalize="off" aria-label="${t}">`
const chest = () => { const l = bot() ? bot().places.chests : []; return (l.length ? `<select data-place aria-label="チェスト"><option value="">場所を選ぶ</option>${l.map((p, i) => `<option value="${p.x},${p.y},${p.z}">${esc(p.name || 'チェスト' + (i + 1))}</option>`).join('')}</select>` : '') + xyz() }
const FORMS = {
  collect: () => w('item', 'ブロック (例: oak_log)') + n(16, '個'), chop: () => w('kinds', '木の種類 (空なら全部)', false) + n(3, '本') + '<label><input type="checkbox" name="plant" checked style="width:auto"> 苗木を植える</label>', fish: () => n(10, '回'),
  goto: () => xyz(), mine: () => xyz() + w('blocks', 'ブロック (空なら何でも)', false) + n(16, '個'), craft: () => w('item', 'アイテム (例: stick)') + n(1, '個'), equip: () => w('item', 'アイテム (例: iron_axe)'), give: () => w('item', 'アイテム (例: bread)') + n(1, '個'),
  deposit: () => chest() + w('items', 'しまう物 (例: log)') + n(0, '個残す', 'keep'), withdraw: () => chest() + w('item', '取り出す物') + n(1, '個'),
  torch: () => xyz('1') + '〜' + xyz('2') + n(6, 'ブロックごと'), fill: () => xyz('1') + '〜' + xyz('2') + w('item', 'ブロック'), clear: () => xyz('1') + '〜' + xyz('2') + w('blocks', 'ブロック (空なら全部)', false), say: () => w('text', '話す言葉')
}
function render() {
  const b = bot(), on = b && b.on, p = me.perm
  $('#meName').textContent = me.name; $('#meDot').className = 'dot ' + (me.paused || !me.now ? 'wait' : 'on')
  $('#meSub').textContent = me.paused ? '今は全員おやすみ中です' : !me.now ? `使えるのは ${p.hours.from}〜${p.hours.to} です` : '使えます'
  $('#botBar').innerHTML = me.bots.map(x => `<button class="bot-tab ${x.id === sel ? 'active' : ''}" data-bot="${esc(x.id)}"><span class="dot ${x.on ? 'on' : ''}"></span>${esc(x.username)}<span class="mini">${!x.on ? 'オフライン' : x.mine ? 'あなたが使用中' : x.busy ? '仕事中' : '待機中'}</span></button>`).join('')
  $('#navProg').classList.toggle('hidden', p.program === 'no')
  $('#progNote').textContent = p.program === 'yes' ? 'ブロックをつなげて、ボットの仕事を組み立てます。' : 'ブロックをつなげて仕事を組み立て、「許可をもらう」を押します。持ち主が許可すると動き始めます。'
  $('#botName').textContent = b ? b.username : 'ボットがいません'; $('#avatar').textContent = b ? b.username.slice(0, 2).toUpperCase() : '-'
  $('#modeChip').textContent = !on ? 'オフライン' : b.mine ? b.what + (b.prog && b.prog.now ? (b.prog.now.stuck ? '・詰まっています' : `・${b.prog.now.text}`) : '') : b.busy ? '別の仕事をしています' : '待機中'
  $('#stopBtn').disabled = !(b && b.mine)
  pips('#hpBar', 'heart', on ? b.health : 0, on); pips('#foodBar', 'food', on ? b.food : 0, on)
  $('#hpVal').textContent = on ? `${b.health}/20` : '-'; $('#foodVal').textContent = on ? `${b.food}/20` : '-'
  $('#posVal').textContent = on ? `${b.pos.x}, ${b.pos.y}, ${b.pos.z}` : '-'; $('#timeVal').textContent = on ? (b.night ? '夜' : '昼') : '-'; $('#invVal').textContent = on && b.inv ? `${b.inv.slots.filter(Boolean).length}/36` : '-'
  renderInv(on && b.inv ? b.inv : null)
  renderArea()
  // 入力している途中で作り直さないように、内容が変わったときだけ
  const key = JSON.stringify([sel, p.cmds, b && b.places])
  if (key !== formKey) {
    formKey = key
    $('#quick').innerHTML = QUICK.filter(q => can(q[0])).map(q => `<button class="qbtn" data-do="${q[0]}">${icon(q[1])}${q[2]}</button>`).join('')
    $('#forms').innerHTML = p.cmds.filter(c => FORMS[c.id]).map(c => `<form class="cmd-form" data-c="${c.id}"><b>${esc(c.name)}</b>${FORMS[c.id]()}<button class="btn btn-sm">実行</button></form>`).join('')
  }
  $('#rules').innerHTML = [['使えるボット', me.bots.map(x => x.username).join('・')], ['使える命令', p.cmds.map(c => c.name).join('・')], ['一度にできる数', `${p.max}まで`], ['1回の長さ', `${p.minutes}分まで`], ['動いていい範囲', p.area ? `X ${p.area.x1}〜${p.area.x2}、Z ${p.area.z1}〜${p.area.z2}` : '制限なし'], ['使える時間', p.hours ? `${p.hours.from}〜${p.hours.to}` : 'いつでも'], ['プログラム', { no: '使えません', ask: '毎回、持ち主の許可が必要', yes: 'すぐ動かせます' }[p.program]]].map(([k, v]) => `<div class="rule"><b>${k}</b><span>${esc(v)}</span></div>`).join('')
}
// ---- 動く範囲 ----
let areaKey = ''
const areaText = a => `X ${a.x1}〜${a.x2}、Z ${a.z1}〜${a.z2}`
function renderArea() {
  const key = JSON.stringify([me.own, me.limit, me.perm.area])
  if (key === areaKey) return
  areaKey = key
  $('#areaNow').textContent = me.perm.area ? `今: ${areaText(me.perm.area)}` : '今: どこでも動けます'
  if (me.limit) $('#areaNow').textContent += me.own ? ` (持ち主が決めた範囲: ${areaText(me.limit)})` : ' (持ち主が決めた範囲)'
  $('#areaOff').classList.toggle('hidden', !me.own)
  $('#areaOff').textContent = me.limit ? '持ち主の範囲に戻す' : '範囲をなくす'
  const a = me.own || me.limit
  if (!$('#areaForm').contains(document.activeElement)) for (const k of ['x1', 'z1', 'x2', 'z2']) $('#areaForm').elements[k].value = a ? a[k] : ''
}
async function setArea(area, msg) { const r = await send('area', { area }); toast(r.ok ? msg : r.error, r.ok ? 'ok' : 'error'); if (r.ok) line(msg, true) }
$('#areaForm').addEventListener('submit', ev => {
  ev.preventDefault()
  const a = {}
  for (const k of ['x1', 'z1', 'x2', 'z2']) { a[k] = ev.target.elements[k].value.normalize('NFKC').trim(); if (!/^-?\d+$/.test(a[k])) { ev.target.elements[k].focus(); return toast('4つとも、数字を入れてください', 'error') } }
  document.activeElement.blur()
  setArea(a, '動く範囲を決めました')
})
$('#areaNear').addEventListener('click', ev => {
  const d = ev.target.closest('[data-r]'), b = bot(), L = me.limit
  if (!d) return
  if (!b || !b.on) return toast('ボットが今つながっていません', 'error')
  const r = +d.dataset.r, a = { x1: b.pos.x - r, z1: b.pos.z - r, x2: b.pos.x + r, z2: b.pos.z + r }
  if (L) { a.x1 = Math.max(a.x1, L.x1); a.z1 = Math.max(a.z1, L.z1); a.x2 = Math.min(a.x2, L.x2); a.z2 = Math.min(a.z2, L.z2); if (a.x1 > a.x2 || a.z1 > a.z2) return toast('ボットが、持ち主の決めた範囲の外にいます', 'error') }
  setArea(a, `ボットの周り${r}マスにしました`)
})
$('#areaOff').addEventListener('click', () => setArea(null, me.limit ? '持ち主の範囲に戻しました' : '範囲をなくしました'))
// アプリが新しくなったら、画面も読み直す
let ver = ''
socket.on('ver', v => { if (ver && ver !== v) return location.reload(); ver = v })
// ---- 持ち物 ----
const icons = {}
let iconBusy = false, invKey = '', picked = null
function askIcons(names) {
  const need = [...new Set(names)].filter(n => !(n in icons)).slice(0, 40)
  if (!need.length || iconBusy) return
  iconBusy = true
  socket.timeout(8000).emit('icons', need, (e, m) => {
    for (const n of need) icons[n] = (!e && m && m[n]) || null
    iconBusy = false; invKey = ''
    const b = me && me.bots && bot(); if (b && b.on && b.inv) renderInv(b.inv)
  })
}
const hue = n => [...n].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 360, 7)
function pic(n, size) {
  const i = icons[n], img = s => /^data:image\/png;base64,[\w+/=]+$/.test(s) ? s : ''
  if (i === undefined) return `<span class="ico ico-${size} ico-wait"></span>`
  if (!i) return `<span class="ico ico-${size} ico-fallback" style="background:hsl(${hue(n)} 45% 62%)">${esc(n.split('_').map(w => w[0]).join('').slice(0, 3))}</span>`
  if (i.kind === 'flat') return `<img class="ico ico-${size} ico-flat" src="${img(i.src)}" alt="">`
  return `<span class="ico ico-${size} ico-cube ${i.tint === 'grass' || i.tint === 'leaves' ? 'tint-' + i.tint : ''} ${i.half ? 'half' : ''}"><span class="cb">${['top', 'left', 'right'].map(f => `<i class="f ${f}" style="background-image:url(${img(i[f])})"></i>`).join('')}</span></span>`
}
const slot = (it, k, ph = '') => !it ? `<div class="slot"><span class="slot-ph">${ph}</span></div>` : `<button type="button" class="slot filled ${picked === k ? 'picked' : ''}" data-k="${k}" title="${esc(it.displayName)} ×${it.count}${it.left ? ` (残り${it.left}%)` : ''}">${pic(it.name, 'md')}${it.count > 1 ? `<span class="slot-count">${it.count}</span>` : ''}${it.left ? `<span class="slot-dur ${it.left < 15 ? 'low' : ''}"><i style="width:${+it.left}%"></i></span>` : ''}<span class="slot-name">${esc(it.displayName)}</span></button>`
const itemAt = (inv, k) => !inv || !k ? null : k[0] === 's' ? inv.slots[+k.slice(1)] : k[0] === 'a' ? inv.armor[+k.slice(1)] : inv.off
function renderInv(inv) {
  const q = $('#invFind').value.trim().toLowerCase(), key = JSON.stringify([sel, inv, picked, q, me.perm.cmds.length])
  if (key === invKey) return
  invKey = key
  const s = inv ? inv.slots : Array(36).fill(null)
  $('#invGrid').innerHTML = s.slice(0, 27).map((i, k) => slot(i, 's' + k)).join('')
  $('#hotGrid').innerHTML = s.slice(27).map((i, k) => slot(i, 's' + (k + 27))).join('')
  if (inv && $$('#hotGrid > *')[inv.hand]) $$('#hotGrid > *')[inv.hand].classList.add('selected')
  $('#armorGrid').innerHTML = (inv ? inv.armor : Array(4).fill(null)).map((i, k) => slot(i, 'a' + k, icon(['helmet', 'shirt', 'pants', 'boots'][k]))).join('')
  $('#offGrid').innerHTML = slot(inv && inv.off, 'o', icon('shield'))
  const all = inv ? [...inv.slots, ...inv.armor, inv.off].filter(Boolean) : [], sum = {}
  for (const i of all) (sum[i.name] = sum[i.name] || { ...i, count: 0 }).count += i.count
  const rows = Object.values(sum).filter(i => !q || i.name.includes(q) || i.displayName.toLowerCase().includes(q)).sort((x, y) => y.count - x.count)
  $('#invFree').textContent = inv ? `空き ${inv.slots.filter(i => !i).length}マス・${all.reduce((n, i) => n + i.count, 0)}個` : 'オフライン'
  $('#invList').innerHTML = rows.map(i => `<div class="inv-row slot">${pic(i.name, 'sm')}<span class="row-name">${esc(i.displayName)}</span><span class="row-id">${esc(i.name)}</span><b class="row-count">×${i.count}</b></div>`).join('') || `<div class="muted">${all.length ? '見つかりません' : '何も持っていません'}</div>`
  const it = itemAt(inv, picked), chests = bot() ? bot().places.chests : []
  if (it && !$('#invPick').contains(document.activeElement) || !it) $('#invPick').innerHTML = !it ? '<span class="muted">アイテムを押すと、ここに名前とできることが出ます。</span>' : `${pic(it.name, 'md')}<div class="pk-name"><b>${esc(it.displayName)}</b> ×${it.count}<div class="muted small">${esc(it.name)}${it.left ? `・残り${it.left}%` : ''}</div></div>
    ${can('equip') ? '<button type="button" class="btn btn-sm" data-i="equip">持つ・着る</button>' : ''}${can('give') || (can('deposit') && chests.length) ? `<input type="number" id="pkN" min="1" value="${it.count}" aria-label="数">` : ''}${can('give') ? '<button type="button" class="btn btn-sm" data-i="give">もらう</button>' : ''}${can('deposit') && chests.length ? `<select id="pkC" aria-label="しまうチェスト">${chests.map((c, i) => `<option value="${i}">${esc(c.name || 'チェスト' + (i + 1))}</option>`).join('')}</select><button type="button" class="btn btn-sm" data-i="deposit">しまう</button>` : ''}`
  askIcons(all.map(i => i.name))
}
$('#invFind').addEventListener('input', () => { const b = bot(); renderInv(b && b.on ? b.inv : null) })
$('#page-items').addEventListener('click', ev => {
  const b = bot(), inv = b && b.on ? b.inv : null, k = ev.target.closest('[data-k]'), d = ev.target.closest('[data-i]')
  if (k) { picked = picked === k.dataset.k ? null : k.dataset.k; return renderInv(inv) }
  const it = itemAt(inv, picked)
  if (!d || !it) return
  const n = Math.max(1, +(($('#pkN') || {}).value) || 1), t = d.dataset.i, c = $('#pkC') && b.places.chests[+$('#pkC').value]
  const have = [...inv.slots].filter(i => i && i.name === it.name).reduce((x, i) => x + i.count, 0)
  run(t === 'give' ? { t, item: it.name, n } : t === 'equip' ? { t, item: it.name } : { t, x: c.x, y: c.y, z: c.z, items: [it.name], keep: Math.max(0, have - n) }, `${it.displayName}を${d.textContent}`)
  toast('頼みました。結果はホームに出ます')
})
let first = true
function line(t, ok) { if (first) { $('#log').innerHTML = ''; first = false } const e = document.createElement('div'); e.className = ok ? 'ok' : 'bad'; e.textContent = `${new Date().toLocaleTimeString('ja-JP', { hour: '2-digit', minute: '2-digit' })}　${t}`; $('#log').appendChild(e); $('#log').scrollTop = 1e9; while ($('#log').children.length > 200) $('#log').firstChild.remove() }
const send = (ev, d) => new Promise(r => socket.timeout(8000).emit(ev, d, (e, x) => r(e ? { ok: false, error: '返事がありません' } : x)))
const run = async (action, name) => { const r = await send('do', { botId: sel, action }); r.ok ? line(`「${name}」を頼みました`, true) : (line(r.error, false), toast(r.error, 'error')) }
socket.on('result', r => { line(r.text, r.ok); if (!r.ok) toast(r.text, 'error') })
$('#botBar').addEventListener('click', ev => { const b = ev.target.closest('[data-bot]'); if (b) { sel = b.dataset.bot; picked = null; render() } })
$('#quick').addEventListener('click', ev => { const b = ev.target.closest('[data-do]'); if (b) run({ t: b.dataset.do }, b.textContent) })
$('#forms').addEventListener('change', ev => { if ('place' in ev.target.dataset && ev.target.value) ev.target.value.split(',').forEach((v, i) => { ev.target.form.elements['xyz'[i]].value = v }) })
$('#forms').addEventListener('submit', ev => {
  ev.preventDefault()
  const f = ev.target, a = { t: f.dataset.c }
  for (const e of f.elements) if (e.name) a[e.name] = e.type === 'checkbox' ? e.checked : ['items', 'blocks', 'kinds'].includes(e.name) ? e.value.split(/[\s,、]+/).filter(Boolean) : e.value.normalize('NFKC')
  run(a, f.querySelector('b').textContent)
})
$('#stopBtn').addEventListener('click', async () => { const r = await send('stop', { botId: sel }); if (!r.ok) toast(r.error, 'error') })
$$('.nav-item').forEach(b => b.addEventListener('click', () => {
  $$('.nav-item').forEach(x => x.classList.toggle('active', x === b)); $$('.page').forEach(x => x.classList.toggle('active', x.id === 'page-' + b.dataset.page))
  $('#mobilePage').textContent = b.textContent; document.body.classList.remove('nav-open')
  if (b.dataset.page === 'programs' && !$('#frame').src) $('#frame').src = 'program-maker.html#friend'
}))
$('#mobileMenu').addEventListener('click', () => document.body.classList.add('nav-open')); $('#navScrim').addEventListener('click', () => document.body.classList.remove('nav-open'))
// 組み立て画面とのやりとり
function sendFrame() {
  if (!$('#frame').src || !me || !me.perm) return
  $('#frame').contentWindow.postMessage({ mcaiState: { cmds: me.perm.cmds.map(c => c.id), mode: me.perm.program, bots: me.bots.map(b => ({ id: b.id, username: b.username, on: b.on, limits: b.places, program: b.prog || null, end: b.progEnd || null })) } }, location.origin)
}
addEventListener('message', async ev => {
  if (ev.origin !== location.origin || ev.source !== $('#frame').contentWindow || !ev.data || !ev.data.mcai) return
  const { mcai, rq, botId, program } = ev.data
  if (mcai === 'hello') return sendFrame()
  if (mcai !== 'start' && mcai !== 'stop') return
  const res = await send(mcai === 'start' ? 'program' : 'stop', { botId, program })
  $('#frame').contentWindow.postMessage({ mcaiReply: rq, res }, location.origin)
})
socket.connect()
