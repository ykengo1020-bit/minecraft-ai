// ================= プログラム =================
// 組み立て画面 (program-maker.html) を中に表示して、保存や実行を取り次ぐ
let programList = []
const programFrame = $('#programFrame')
function sendPrograms() {
  if (!programFrame.src) return
  programFrame.contentWindow.postMessage({ mcaiState: {
    programs: programList,
    bots: bots.map(b => ({ id: b.id, username: b.username, limits: b.limits, on: (botStates[b.id] || {}).status === 'connected', program: (botStates[b.id] || {}).program || null, end: (botStates[b.id] || {}).programEnd || null }))
  } }, location.origin)
}
$('.nav-item[data-page="programs"]').addEventListener('click', () => { if (!programFrame.src) programFrame.src = 'program-maker.html#app' })
window.addEventListener('message', ev => {
  if (ev.origin !== location.origin || ev.source !== programFrame.contentWindow || !ev.data || !ev.data.mcai) return
  const { mcai, rq, ...d } = ev.data
  if (mcai === 'hello') return sendPrograms()
  if (!['save', 'delete', 'start', 'stop'].includes(mcai)) return
  socket.emit('program:' + mcai, d, res => programFrame.contentWindow.postMessage({ mcaiReply: rq, res }, location.origin))
})
socket.on('init', d => { programList = d.programs || []; setTimeout(sendPrograms) })
socket.on('programs', l => { programList = l; sendPrograms() })
socket.on('bots', () => setTimeout(sendPrograms))
socket.on('state', () => setTimeout(sendPrograms))

