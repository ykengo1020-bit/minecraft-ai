// 友達の画面が使う通信。同じWi-Fiのときの socket.io と同じ使い方で、中継役とつなぐ
window.mcaiRelay = true
window.io = () => {
  const on = {}, waits = new Map()
  let ws = null, up = false, n = 0, timer = null, tries = 0, beat = null
  const fire = (ev, ...a) => (on[ev] || []).forEach(f => f(...a))
  const again = ms => { clearTimeout(timer); timer = setTimeout(open, ms); S.active = true }
  function open() {
    clearTimeout(timer)
    S.active = true
    let why = ''
    const w = ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`)
    w.onopen = () => { clearInterval(beat); beat = setInterval(() => { if (w.readyState === 1) w.send('ping') }, 40000) }
    w.onmessage = m => {
      if (w !== ws || m.data === 'pong') return
      const d = JSON.parse(m.data)
      if (d.t === 'err') { why = d.m; return }
      if (d.t === 'ack') { const f = waits.get(d.i); waits.delete(d.i); if (f) f(d.d); return }
      if (d.t !== 'emit') return
      if (!up) { up = true; tries = 0; fire('connect') }
      fire(d.ev, d.d)
    }
    w.onclose = () => {
      if (w !== ws) return
      ws = null; clearInterval(beat)
      const was = up
      up = false; S.active = false; waits.clear()
      if (why === 'gone') return fire('gone')
      if (why === 'join') return fire('connect_error', new Error('join'))
      again(why === 'again' ? 1000 : why === 'host' || why === 'off' ? 10000 : Math.min(30000, 1500 * 2 ** tries++))
      if (was && !why) fire('disconnect', 'transport close'); else fire('connect_error', new Error(why || 'net'))
    }
  }
  const S = {
    active: false,
    on(ev, f) { (on[ev] = on[ev] || []).push(f); return S },
    emit(ev, d, cb) { if (!ws || ws.readyState !== 1) return S; const i = ++n; if (cb) waits.set(i, cb); ws.send(JSON.stringify({ i, ev, d })); return S },
    timeout(ms) { return { emit(ev, d, cb) { let done = false; const t = setTimeout(() => { done = true; cb(new Error('timeout')) }, ms); S.emit(ev, d, x => { if (!done) { clearTimeout(t); cb(null, x) } }) } } },
    connect() { if (!ws) open(); return S },
    disconnect() { clearTimeout(timer); clearInterval(beat); const w = ws; ws = null; up = false; S.active = false; if (w) w.close(); return S }
  }
  return S
}
