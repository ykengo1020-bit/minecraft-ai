// ================= スマホから操作 (同じWi-Fi + 秘密のコード) =================
let remoteState = null
let isRemoteView = false

function renderRemote() {
  const st = remoteState
  if (!st) return
  const on = st.enabled && st.open
  $('#remoteEnabled').checked = !!st.enabled
  $('#remoteEnabled').disabled = isRemoteView
  $('#remoteStateText').textContent = on ? 'オン' : st.enabled ? 'オン (開けていません)' : 'オフ'
  $('#remoteStateText').classList.toggle('on', on)
  $('#remoteStateSub').textContent = on
    ? '同じWi-Fiのスマホやパソコンから開けます'
    : st.hasCode ? 'オンにすると、同じWi-Fiのスマホから開けるようになります' : 'まず右の「秘密のコード」を決めてください'
  $('#remoteCodeState').textContent = st.hasCode ? '設定ずみ' : 'まだ決めていません'
  $('#remoteCodeBtn').textContent = st.hasCode ? '変える' : '決める'
  $('#remoteCode').disabled = $('#remoteCodeBtn').disabled = isRemoteView
  $('#remoteLogoutAll').disabled = isRemoteView || !st.devices.length
  if (!document.activeElement || document.activeElement.id !== 'remotePort') $('#remotePort').value = st.port
  $('#remotePort').disabled = $('#remotePortBtn').disabled = isRemoteView

  const err = $('#remoteError')
  err.classList.toggle('hidden', !(st.enabled && st.error))
  err.innerHTML = st.error ? `${icon('alert', 'inline')}${esc(st.error)}` : ''

  $('#remoteOpen').classList.toggle('hidden', !on)
  if (on) {
    const urls = st.addresses.map(a => ({ url: `http://${a.address}:${st.port}`, note: a.virtual ? '仮想ネットワーク (ふつうは使いません)' : a.wifi ? 'Wi-Fi' : a.name }))
    $('#remoteUrls').innerHTML = urls.length
      ? urls.map((u, i) => `<div class="remote-url ${i ? 'sub' : ''}"><code>${esc(u.url)}</code><span class="muted small">${esc(u.note)}</span><button type="button" class="btn btn-sm" data-copy="${esc(u.url)}">コピー</button></div>`).join('')
      : '<div class="muted">このパソコンが家のネットワークにつながっていないようです</div>'
    $$('#remoteUrls [data-copy]').forEach(b => b.onclick = () => navigator.clipboard.writeText(b.dataset.copy).then(() => toast('コピーしました'), () => toast('コピーできませんでした', 'error')))
    $('#remoteQr').classList.toggle('hidden', !urls.length)
    drawQr(urls[0] && urls[0].url)
    $('#remoteOnline').textContent = st.onlineCount ? `今 ${st.onlineCount}台の端末が見ています` : ''
  }

  $('#remoteDevices').innerHTML = st.devices.length
    ? st.devices.map(d => `<div class="remote-device">${icon(/パソコン|Mac|Linux/.test(d.agent) ? 'monitor' : 'chat', 'inline')}<span>${esc(d.agent)}</span><span class="muted small">${esc(d.ip.replace(/^::ffff:/, ''))} · ${esc(ago(d.lastSeen))}</span></div>`).join('')
    : '<div class="muted small">まだどの端末もログインしていません</div>'
}

function ago(t) {
  const m = Math.round((Date.now() - t) / 60000)
  if (m < 2) return '今'
  if (m < 60) return `${m}分前`
  if (m < 1440) return `${Math.round(m / 60)}時間前`
  return `${Math.round(m / 1440)}日前`
}

let lastQr = ''
function drawQr(url) {
  if (!url || url === lastQr || typeof qrcode !== 'function') return
  lastQr = url
  const qr = qrcode(0, 'M')
  qr.addData(url)
  qr.make()
  $('#remoteQr').innerHTML = qr.createSvgTag({ cellSize: 5, margin: 2, scalable: true })
}

function loadRemote() { socket.emit('remote:get', {}, r => { if (r && r.ok) { remoteState = r.state; renderRemote() } }) }

$('#remoteEnabled').addEventListener('change', ev => {
  const want = ev.target.checked
  if (want && remoteState && !remoteState.hasCode) {
    ev.target.checked = false
    toast('先に秘密のコードを決めてください', 'error')
    $('#remoteCode').focus()
    return
  }
  ev.target.disabled = true
  socket.emit('remote:set', { enabled: want }, r => {
    ev.target.disabled = false
    if (r.state) { remoteState = r.state; renderRemote() }
    if (!r.ok) return toast(r.error, 'error')
    toast(want ? 'スマホから操作できるようにしました' : 'スマホからの操作をオフにしました')
  })
})
$('#remoteCodeForm').addEventListener('submit', ev => {
  ev.preventDefault()
  const code = $('#remoteCode').value
  if (code.length < 6) return toast('秘密のコードは6文字以上にしてください', 'error')
  if (remoteState && remoteState.hasCode && !confirm('秘密のコードを変えると、ログイン中のスマホなどは全部ログアウトします。変えますか？')) return
  socket.emit('remote:setCode', { code }, r => {
    if (!r.ok) return toast(r.error, 'error')
    $('#remoteCode').value = ''
    remoteState = r.state
    renderRemote()
    toast('秘密のコードを決めました。忘れないようにしてください')
  })
})
$('#remotePortBtn').addEventListener('click', () => {
  socket.emit('remote:set', { port: Number($('#remotePort').value) }, r => {
    if (r.state) { remoteState = r.state; renderRemote() }
    r.ok ? toast('ポートを変えました') : toast(r.error, 'error')
  })
})
$('#remoteLogoutAll').addEventListener('click', () => {
  if (!confirm('ログイン中の端末を全部ログアウトさせますか？ (もう一度使うには秘密のコードが必要になります)')) return
  socket.emit('remote:logoutAll', {}, r => r.ok ? toast('全部ログアウトしました') : toast(r.error, 'error'))
})

socket.on('remote:state', st => { remoteState = st; renderRemote() })
socket.on('init', d => {
  isRemoteView = !!d.isRemote
  document.body.classList.toggle('remote-view', isRemoteView)
  const you = $('#remoteYou')
  you.classList.toggle('hidden', !isRemoteView)
  if (isRemoteView) {
    you.innerHTML = `${icon('wifi', 'inline')}<span>今、Wi-Fi経由でこの画面を見ています。秘密のコードとオン/オフは、パソコン本体の画面でだけ変えられます。</span><button type="button" class="btn btn-sm" id="remoteLogout">ログアウト</button>`
    $('#remoteLogout').onclick = () => fetch('/remote-logout', { method: 'POST' }).finally(() => location.replace('/remote-login.html'))
  }
  loadRemote()
})
window.addEventListener('pagechange', e => { if (e.detail === 'remote') loadRemote() })
// 「〇分前」を時々更新
setInterval(() => { if ($('#page-remote').classList.contains('active')) renderRemote() }, 30000)
