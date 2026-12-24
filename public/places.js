// ================= 紐づけブロック =================
const PLACE_KINDS = { chest: ['チェスト', '#a4742f', '#3a2a16', '#d9a24a'], bed: ['ベッド', '#b5332f', '#e9e4da', '#7a4a24'], table: ['作業台', '#a9743f', '#5a3f20', '#d2a368'], furnace: ['かまど', '#7d7d7d', '#4a4a4a', '#ff9a3d'] }
let places = [], placeFilter = '', placeTimer = null
const placeArt = k => {
  const [, a, b, c] = PLACE_KINDS[k]
  const r = (x, y, w, h, f) => `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="${f}"/>`
  const m = { chest: r(0, 3, 8, .6, b) + r(3.3, 2.6, 1.4, 1.8, c) + r(0, 0, 8, .5, c), bed: r(0, 0, 8, 2.6, b) + r(0, 6.6, 8, 1.4, c), table: r(0, 0, 8, 1.4, c) + r(1, 3, 2.4, 3.4, b) + r(4.6, 3, 2.4, 3.4, b), furnace: r(1.4, 4, 5.2, 3, b) + r(2.2, 5.4, 3.6, 1.6, c) + r(1.4, 1.2, 5.2, 1.4, b) }[k]
  return `<svg viewBox="0 0 8 8" shape-rendering="crispEdges" aria-hidden="true">${r(0, 0, 8, 8, a)}${m}</svg>`
}
function placeCount(b) { const n = places.filter(p => p.all || p.bots.includes(b.id)).length; return n ? ` (${n})` : '' }
const placeOk = p => ['x', 'y', 'z'].every(a => /^-?\d+$/.test(String(p[a]).trim()))

function savePlaces(now) {
  clearTimeout(placeTimer)
  placeTimer = setTimeout(() => {
    // 書きかけの行 (座標が空) があるうちは送らない
    if (!places.every(placeOk)) return
    socket.emit('places:save', { places }, r => { if (!r.ok) toast(r.error, 'error') })
  }, now ? 0 : 500)
}
function renderPlaces() {
  const sel = $('#placeBot').value
  $('#placeBot').innerHTML = bots.map(b => `<option value="${esc(b.id)}">${esc(b.username)}</option>`).join('')
  if (bots.some(b => b.id === sel)) $('#placeBot').value = sel
  $('#placeKinds').innerHTML = [['', '全部'], ...Object.entries(PLACE_KINDS).map(([k, v]) => [k, v[0]])].map(([k, n]) => `<button type="button" class="seg-btn ${placeFilter === k ? 'active' : ''}" data-k="${k}">${n} ${places.filter(p => !k || p.kind === k).length}</button>`).join('')
  const list = places.filter(p => !placeFilter || p.kind === placeFilter)
  $('#placeList').innerHTML = list.map(p => `<article class="place" data-id="${esc(p.id)}">${placeArt(p.kind)}<div>
    <div class="place-top">
      <select data-f="kind" aria-label="種類">${Object.entries(PLACE_KINDS).map(([k, v]) => `<option value="${k}"${p.kind === k ? ' selected' : ''}>${v[0]}</option>`).join('')}</select>
      <input class="nm" data-f="name" maxlength="20" value="${esc(p.name)}" placeholder="名前 (例: 原木用)" aria-label="名前">
      ${['x', 'y', 'z'].map(a => `<input data-f="${a}" value="${esc(p[a])}" placeholder="${a.toUpperCase()}" aria-label="${a.toUpperCase()}座標">`).join('')}
      <button type="button" class="btn btn-sm btn-danger" data-rm>消す</button>
    </div>
    <div class="place-bots"><span class="muted small">使えるボット</span>
      <button type="button" class="pickbtn" data-all aria-pressed="${p.all}">全員</button>
      ${p.all ? '' : bots.map(b => `<button type="button" class="pickbtn" data-bot="${esc(b.id)}" aria-pressed="${p.bots.includes(b.id)}">${esc(b.username)}</button>`).join('')}
      ${p.all || bots.some(b => p.bots.includes(b.id)) ? '' : '<span class="place-warn">今は、どのボットも使えません</span>'}
      <button type="button" class="btn btn-sm" data-go>ここへ行かせる</button>
    </div></div></article>`).join('') || `<div class="card muted">${places.length ? 'この種類は、まだ登録がありません。' : 'まだ登録がありません。ボットをチェストの近くに立たせて「このボットの近く」を押すか、「場所を足す」で座標を入れてください。'}</div>`
}
const placeOf = el => places.find(p => p.id === el.closest('.place').dataset.id)
const newPlace = (kind, x, y, z) => ({ id: 'pl' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6), kind, name: '', x, y, z, all: false, bots: $('#placeBot').value ? [$('#placeBot').value] : [] })
$('#placeKinds').addEventListener('click', ev => { const b = ev.target.closest('[data-k]'); if (b) { placeFilter = b.dataset.k; renderPlaces() } })
$('#placeAdd').addEventListener('click', () => { places.unshift(newPlace(placeFilter || 'chest', '', '', '')); renderPlaces(); $('#placeList .nm').focus() })
$('#placeList').addEventListener('input', ev => {
  const f = ev.target.dataset.f
  if (!f || f === 'kind') return
  const p = placeOf(ev.target), v = ev.target.value
  // F3+C でコピーした文を貼り付けたら、3つとも入れる
  const m = f !== 'name' && (v.match(/@s\s+(-?[\d.]+)\s+(-?[\d.]+)\s+(-?[\d.]+)/) || v.match(/^\s*(-?\d+(?:\.\d+)?)[\s,]+(-?\d+(?:\.\d+)?)[\s,]+(-?\d+(?:\.\d+)?)/))
  if (m) { ['x', 'y', 'z'].forEach((a, i) => { p[a] = Math.floor(+m[i + 1]) }); renderPlaces() } else p[f] = f === 'name' ? v : v.normalize('NFKC').trim()
  savePlaces()
})
$('#placeList').addEventListener('change', ev => { if (ev.target.dataset.f === 'kind') { placeOf(ev.target).kind = ev.target.value; renderPlaces(); savePlaces(true) } })
$('#placeList').addEventListener('click', ev => {
  const t = ev.target.closest('button')
  if (!t) return
  const p = placeOf(t)
  if ('go' in t.dataset) return socket.emit('places:go', { id: p.id, botId: (!p.all && p.bots[0]) || $('#placeBot').value }, r => toast(r.ok ? '向かっています' : r.error, r.ok ? 'ok' : 'error'))
  if ('rm' in t.dataset) places = places.filter(q => q !== p)
  else if ('all' in t.dataset) p.all = !p.all
  else if (t.dataset.bot) p.bots = p.bots.includes(t.dataset.bot) ? p.bots.filter(b => b !== t.dataset.bot) : [...p.bots, t.dataset.bot]
  renderPlaces(); savePlaces(true)
})
$('#placeScan').addEventListener('click', () => socket.emit('places:scan', { botId: $('#placeBot').value }, r => {
  if (!r.ok) return toast(r.error, 'error')
  const l = r.found.filter(f => !places.some(p => p.kind === f.kind && +p.x === f.x && +p.y === f.y && +p.z === f.z))
  $('#placeFound').innerHTML = l.map(f => `<button type="button" class="btn btn-sm" data-add="${f.kind},${f.x},${f.y},${f.z}">${PLACE_KINDS[f.kind][0]} (${f.x}, ${f.y}, ${f.z})・${f.far}マス先</button>`).join('') || '<span class="muted">近く (24マス以内) に、まだ登録していない物はありません</span>'
}))
$('#placeFound').addEventListener('click', ev => {
  const b = ev.target.closest('[data-add]')
  if (!b) return
  const [k, x, y, z] = b.dataset.add.split(',')
  places.unshift(newPlace(k, +x, +y, +z)); b.remove(); renderPlaces(); savePlaces(true)
})
$('.nav-item[data-page="places"]').addEventListener('click', renderPlaces)
const setPlaces = l => {
  // 自分が入力している途中の行は、上書きしない
  if (places.some(p => !placeOk(p)) || $('#placeList').contains(document.activeElement) && document.activeElement.matches('input')) return
  places = l || []; renderPlaces()
}
socket.on('init', d => { places = d.places || []; setTimeout(renderPlaces) })
socket.on('places', setPlaces)
