// ================= コマンド一覧 =================
// 中身は src/commands.js (ゲーム内の !help と同じもの)
let cmdData = { list: [], cats: [] }
function renderCommands() {
  const prefix = (config && config.behavior && config.behavior.commandPrefix) || '!'
  const q = $('#cmdSearch').value.trim().toLowerCase()
  $('#cmdOneBot').textContent = `${prefix}${(bots[0] && bots[0].username) || 'ボット名'} follow`
  const hit = c => !q || [prefix + c.cmd, c.desc, c.ex, c.note].join(' ').toLowerCase().includes(q)
  $('#cmdList').innerHTML = cmdData.cats.map(cat => {
    const list = cmdData.list.filter(c => c.cat === cat.id && hit(c))
    if (!list.length) return ''
    return `<section class="cmd-group"><h2>${icon(cat.icon, 'inline')}${esc(cat.name)}</h2><div class="cmd-rows">${list.map(c => `<div class="cmd-row">
      <code>${esc(prefix + c.cmd)}</code>
      <div class="cmd-desc"><div>${esc(c.desc)}</div>${c.ex ? `<div class="muted small">例: ${esc(prefix + c.ex)}</div>` : ''}${c.note ? `<div class="muted small">${esc(c.note)}</div>` : ''}</div>
      <button type="button" class="btn btn-sm" data-copy="${esc(prefix + (c.ex || c.cmd))}" aria-label="${esc(prefix + (c.ex || c.cmd))} をコピー">コピー</button></div>`).join('')}</div></section>`
  }).join('') || `<div class="mod-empty">「${esc(q)}」に合うコマンドは見つかりませんでした</div>`
  $$('#cmdList [data-copy]').forEach(b => b.onclick = () => navigator.clipboard.writeText(b.dataset.copy).then(() => toast(`コピーしました: ${b.dataset.copy}`), () => toast('コピーできませんでした', 'error')))
}
socket.on('init', d => { if (d.commands) cmdData = d.commands; renderCommands() })
$('#cmdSearch').addEventListener('input', renderCommands)
$('.nav-item[data-page="commands"]').addEventListener('click', renderCommands) // 頭文字を変えたあとも正しく出す
$('#openCommands').addEventListener('click', () => goPage('commands'))

// 「コマンドを作る」: command-maker.html をこの画面の中に開く
$('#cmdMaker').addEventListener('click', () => {
  const f = $('#cmdMakerFrame'), open = f.hidden
  if (open && !f.src) f.src = 'command-maker.html#app'
  f.hidden = !open
  $('#cmdList').hidden = open
  $('#cmdMaker').textContent = open ? '一覧にもどる' : 'コマンドを作る'
  $('#cmdMaker').setAttribute('aria-expanded', String(open))
})
$('#cmdSearch').addEventListener('input', () => { if (!$('#cmdMakerFrame').hidden) $('#cmdMaker').click() })
