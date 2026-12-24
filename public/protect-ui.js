// ================= 壊さない範囲 (紐づけブロックの画面) =================
let prot = { zones: [], bots: [], players: [], placed: 0 }, protTimer = null, protSel = ''

function protLoad() {
  socket.emit('protect:list', {}, r => { if (r && r.ok) { prot = r; protRender() } })
}
function protApply(r, msg) {
  if (!r || !r.ok) return toast((r && r.error) || 'うまくいきませんでした', 'error')
  prot = r
  protRender()
  if (msg) toast(msg)
}

function protRender() {
  const z = prot.zones || []
  $('#protSub').textContent = z.length ? `${z.length}か所` : ''
  $('#protPlaced').textContent = `人が置いたのを覚えているブロック: ${prot.placed || 0}個`
  $('#protForget').disabled = !prot.placed
  $('#protList').innerHTML = z.length
    ? z.map(q => {
      const size = [0, 1, 2].map(i => q.max[i] - q.min[i] + 1)
      return `<div class="prot-row${protSel === q.name ? ' on' : ''}" data-name="${esc(q.name)}">
        <input class="prot-nm" value="${esc(q.name)}" maxlength="24" aria-label="範囲の名前 (変えるとすぐ保存)">
        <div class="prot-co muted small">(${q.min.join(' ')}) 〜 (${q.max.join(' ')}) ・ ${size.join('×')}${q.dim && q.dim !== 'overworld' ? ' ・ ' + esc(q.dim) : ''}</div>
        <button type="button" class="btn btn-sm btn-danger" data-del="${esc(q.name)}" aria-label="${esc(q.name)}を消す">消す</button>
      </div>`
    }).join('')
    : '<p class="muted small prot-empty">まだありません。下の欄か、ゲームの中の <code>!protect</code> で登録してください。</p>'
  protDraw()
}

// 上から見た地図: 四角が範囲、丸がボット、白い輪がプレイヤー
function protDraw() {
  const cv = $('#protMap')
  if (!cv || !cv.offsetWidth) return
  const dpr = window.devicePixelRatio || 1
  const W = cv.offsetWidth, H = Math.round(W * 0.66)
  cv.width = W * dpr; cv.height = H * dpr; cv.style.height = H + 'px'
  const g = cv.getContext('2d')
  g.setTransform(dpr, 0, 0, dpr, 0, 0)
  const css = getComputedStyle(document.body)
  const col = (v, d) => (css.getPropertyValue(v) || '').trim() || d
  const C = { bg: col('--sunken', '#1b1d22'), line: col('--divider', '#2c2f36'), text: col('--text', '#e8e8e8'), muted: col('--muted', '#9aa0a6'), acc: col('--accent', '#3fbf6f') }
  g.fillStyle = C.bg; g.fillRect(0, 0, W, H)
  const zones = prot.zones || [], bs = prot.bots || [], ps = prot.players || []
  const xs = [], zs = []
  zones.forEach(q => { xs.push(q.min[0], q.max[0] + 1); zs.push(q.min[2], q.max[2] + 1) })
  bs.concat(ps).forEach(p => { xs.push(p.x - 4, p.x + 4); zs.push(p.z - 4, p.z + 4) })
  if (!xs.length) { g.fillStyle = C.muted; g.font = '13px sans-serif'; g.textAlign = 'center'; g.fillText('ボットがつながると、ここに地図が出ます', W / 2, H / 2); return }
  let x0 = Math.min(...xs), x1 = Math.max(...xs), z0 = Math.min(...zs), z1 = Math.max(...zs)
  const pad = Math.max(6, (Math.max(x1 - x0, z1 - z0)) * 0.12)
  x0 -= pad; x1 += pad; z0 -= pad; z1 += pad
  const s = Math.min(W / (x1 - x0), H / (z1 - z0))
  const ox = (W - (x1 - x0) * s) / 2, oz = (H - (z1 - z0) * s) / 2
  const X = x => ox + (x - x0) * s, Z = z => oz + (z - z0) * s
  // 目盛り (10・50・100マスなど、ちょうどよい間隔)
  const step = [1, 2, 5, 10, 20, 50, 100, 200, 500, 1000, 5000].find(v => v * s >= 40) || 10000
  g.strokeStyle = C.line; g.lineWidth = 1; g.fillStyle = C.muted; g.font = '10px sans-serif'; g.textAlign = 'left'
  for (let x = Math.ceil(x0 / step) * step; x <= x1; x += step) { g.beginPath(); g.moveTo(X(x) + .5, 0); g.lineTo(X(x) + .5, H); g.stroke(); g.fillText(x, X(x) + 3, H - 4) }
  for (let z = Math.ceil(z0 / step) * step; z <= z1; z += step) { g.beginPath(); g.moveTo(0, Z(z) + .5); g.lineTo(W, Z(z) + .5); g.stroke(); g.fillText(z, 3, Z(z) - 3) }
  // 範囲
  zones.forEach(q => {
    const on = q.name === protSel
    const rx = X(q.min[0]), rz = Z(q.min[2]), rw = Math.max(2, (q.max[0] - q.min[0] + 1) * s), rh = Math.max(2, (q.max[2] - q.min[2] + 1) * s)
    g.fillStyle = on ? 'rgba(255,196,0,.28)' : 'rgba(255,170,0,.16)'
    g.strokeStyle = on ? '#ffc400' : 'rgba(255,170,0,.85)'
    g.lineWidth = on ? 2.5 : 1.5
    g.fillRect(rx, rz, rw, rh); g.strokeRect(rx + .5, rz + .5, rw, rh)
    g.fillStyle = C.text; g.font = '600 12px sans-serif'; g.textAlign = 'left'
    g.fillText(q.name, rx + 4, rz + 14)
  })
  // プレイヤーとボット
  ps.forEach(p => { g.strokeStyle = C.text; g.lineWidth = 2; g.beginPath(); g.arc(X(p.x + .5), Z(p.z + .5), 5, 0, 7); g.stroke(); g.fillStyle = C.muted; g.font = '11px sans-serif'; g.fillText(p.name, X(p.x + .5) + 8, Z(p.z + .5) + 4) })
  bs.forEach(p => { g.fillStyle = C.acc; g.beginPath(); g.arc(X(p.x + .5), Z(p.z + .5), 6, 0, 7); g.fill(); g.fillStyle = C.text; g.font = '600 11px sans-serif'; g.fillText(p.name, X(p.x + .5) + 9, Z(p.z + .5) + 4) })
  cv._hit = { X, Z, s, x0, z0, ox, oz }
}

// 地図をクリックすると、その範囲を選ぶ
$('#protMap').addEventListener('click', e => {
  const h = $('#protMap')._hit
  if (!h) return
  const r = $('#protMap').getBoundingClientRect()
  const x = (e.clientX - r.left - h.ox) / h.s + h.x0, z = (e.clientY - r.top - h.oz) / h.s + h.z0
  const q = (prot.zones || []).find(q => x >= q.min[0] && x <= q.max[0] + 1 && z >= q.min[2] && z <= q.max[2] + 1)
  protSel = q ? q.name : ''
  protRender()
})
$('#protList').addEventListener('click', e => {
  const d = e.target.closest('[data-del]')
  if (d) {
    if (!confirm(`「${d.dataset.del}」を消しますか？ この中のブロックも、壊すことがあるようになります。`)) return
    return socket.emit('protect:remove', { name: d.dataset.del }, r => protApply(r, '消しました'))
  }
  const row = e.target.closest('.prot-row')
  if (row && !e.target.closest('input')) { protSel = row.dataset.name; protRender() }
})
$('#protList').addEventListener('change', e => {
  const i = e.target.closest('.prot-nm')
  if (!i) return
  const from = i.closest('.prot-row').dataset.name, to = i.value.trim()
  if (!to || to === from) { i.value = from; return }
  socket.emit('protect:rename', { from, to }, r => { if (r && r.ok && protSel === from) protSel = to; protApply(r, '名前を変えました') })
})
$('#protForm').addEventListener('click', e => {
  const b = e.target.closest('[data-here]')
  if (!b) return
  const st = (typeof botStates !== 'undefined' && botStates[selectedId]) || state
  if (!st || !st.pos) return toast('ボットがつながっていません', 'error')
  const k = Number(b.dataset.here)
  ;[st.pos.x, st.pos.y, st.pos.z].forEach((v, i) => { $(`#protForm [data-c="${k + i}"]`).value = Math.floor(v) })
})
$('#protForm').addEventListener('submit', e => {
  e.preventDefault()
  const c = [0, 1, 2, 3, 4, 5].map(i => $(`#protForm [data-c="${i}"]`).value.trim())
  if (!c.every(v => /^-?\d+$/.test(v))) return toast('座標を6つ、整数で入れてください', 'error')
  const name = $('#protName').value.trim()
  const st = (typeof botStates !== 'undefined' && botStates[selectedId]) || state
  const dim = st && st.dimension ? String(st.dimension).replace(/^minecraft:/, '') : 'overworld'
  socket.emit('protect:add', { name, c: c.map(Number), dim }, r => {
    if (r && r.ok) { protSel = name; $('#protForm').reset() }
    protApply(r, `「${name}」を登録しました`)
  })
})
$('#protForget').addEventListener('click', () => {
  if (!confirm('人が置いたブロックの記録を全部消しますか？ (「人のブロックを残す」で守れる物がなくなります)')) return
  socket.emit('protect:forgetPlaced', {}, r => protApply(r, '記録を消しました'))
})

// 紐づけブロックの画面を開いている間だけ、5秒ごとに新しくする
window.addEventListener('pagechange', e => {
  clearInterval(protTimer)
  if (e.detail !== 'places') return
  protLoad()
  protTimer = setInterval(protLoad, 5000)
})
window.addEventListener('resize', () => { if ($('#page-places').classList.contains('active')) protDraw() })
