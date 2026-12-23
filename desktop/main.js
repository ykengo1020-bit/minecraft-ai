// デスクトップアプリ版: ブラウザを使わず、専用のウィンドウでコントロールパネルを開く
// 起動: デスクトップの「Minecraft AI」アイコン (start.bat が初回に作る)
const { app, BrowserWindow, Menu, shell, dialog, nativeImage, ipcMain } = require('electron')
const path = require('path')
const fs = require('fs')

const ROOT = path.join(__dirname, '..')

// 配布版 (exe) のとき、設定やデータを保存する場所を決める (src/paths.js が使う)
//  ・インストール版 (アンインストーラーがある) → ドキュメント\MinecraftAI
//  ・ポータブル版・Zip版 → exe の横の「MinecraftAI-data」フォルダ (USBメモリに入れて持ち歩ける)
if (app.isPackaged && !process.env.MCAI_DATA_DIR) {
  const exeDir = process.env.PORTABLE_EXECUTABLE_DIR || path.dirname(process.execPath)
  const installed = !process.env.PORTABLE_EXECUTABLE_DIR && fs.readdirSync(exeDir).some(f => /^Uninstall .*\.exe$/i.test(f))
  process.env.MCAI_DATA_DIR = installed ? path.join(app.getPath('documents'), 'MinecraftAI') : path.join(exeDir, 'MinecraftAI-data')
}
const DATA_DIR = process.env.MCAI_DATA_DIR || ROOT
try { fs.mkdirSync(DATA_DIR, { recursive: true }) } catch (_) {}
const STATE_FILE = path.join(DATA_DIR, 'window-state.json')
const ICON = path.join(__dirname, process.platform === 'win32' ? 'icon.ico' : 'icon.png')
const BG = '#16181c'

app.setName('Minecraft AI')

// 2つ目を開こうとしたら、開いているウィンドウを前に出すだけにする
if (!app.requestSingleInstanceLock()) {
  app.quit()
} else {
  let win = null
  let server = null
  let closeConfirmed = false

  app.on('second-instance', () => {
    if (!win) return
    if (win.isMinimized()) win.restore()
    win.show(); win.focus()
  })

  function loadState() {
    try { return JSON.parse(fs.readFileSync(STATE_FILE, 'utf8')) } catch (_) { return {} }
  }
  function saveState() {
    if (!win || win.isDestroyed()) return
    const maximized = win.isMaximized()
    const b = maximized ? (loadState().bounds || win.getNormalBounds()) : win.getBounds()
    try { fs.writeFileSync(STATE_FILE, JSON.stringify({ bounds: maximized ? win.getNormalBounds() : b, maximized })) } catch (_) {}
  }

  function createWindow() {
    const st = loadState()
    const b = st.bounds || {}
    win = new BrowserWindow({
      width: b.width || 1380, height: b.height || 900, x: b.x, y: b.y,
      minWidth: 960, minHeight: 620,
      title: 'Minecraft AI',
      icon: fs.existsSync(ICON) ? nativeImage.createFromPath(ICON) : undefined,
      backgroundColor: BG,
      show: false,
      // ウィンドウ上の部分もアプリと同じ色にする (最小化・最大化・閉じるボタンはWindowsのものをそのまま使う)
      titleBarStyle: 'hidden',
      titleBarOverlay: { color: BG, symbolColor: '#c5c9cf', height: 38 },
      webPreferences: {
        preload: path.join(__dirname, 'preload.js'),
        contextIsolation: true,
        nodeIntegration: false,
        spellcheck: false
      }
    })
    if (st.maximized) win.maximize()
    win.once('ready-to-show', () => win.show())
    win.loadFile(path.join(__dirname, 'loading.html'))

    // 外のサイトへのリンクは、いつものブラウザで開く
    win.webContents.setWindowOpenHandler(({ url }) => {
      if (/^https?:/.test(url) && !url.startsWith(serverUrl())) shell.openExternal(url)
      return { action: 'deny' }
    })
    win.webContents.on('will-navigate', (ev, url) => {
      if (url.startsWith(serverUrl()) || url.startsWith('file:')) return
      ev.preventDefault()
      if (/^https?:/.test(url)) shell.openExternal(url)
    })
    // F12 / Ctrl+Shift+I で開発者ツール、Ctrl+R で再読み込み (困ったとき用)
    win.webContents.on('before-input-event', (ev, input) => {
      if (input.type !== 'keyDown') return
      if (input.key === 'F12' || (input.control && input.shift && input.key.toLowerCase() === 'i')) win.webContents.toggleDevTools()
      if ((input.control && input.key.toLowerCase() === 'r') || input.key === 'F5') win.webContents.reload()
      if (input.control && (input.key === '=' || input.key === '+')) win.webContents.setZoomLevel(win.webContents.getZoomLevel() + 0.5)
      if (input.control && input.key === '-') win.webContents.setZoomLevel(win.webContents.getZoomLevel() - 0.5)
      if (input.control && input.key === '0') win.webContents.setZoomLevel(0)
    })
    for (const ev of ['resize', 'move', 'maximize', 'unmaximize']) win.on(ev, debounce(saveState, 400))
    win.on('close', ev => {
      saveState()
      // マイクラサーバーが動いているときは、止めてよいか聞く
      if (!closeConfirmed && server && server.serverRunning && server.serverRunning()) {
        const r = dialog.showMessageBoxSync(win, {
          type: 'question', title: 'Minecraft AI', buttons: ['サーバーを止めて終了', 'やめる'], defaultId: 1, cancelId: 1,
          message: 'マイクラのサーバーが動いています', detail: '終了すると、サーバーを安全に止めてから閉じます (少し時間がかかります)。'
        })
        if (r !== 0) { ev.preventDefault(); return }
        closeConfirmed = true
      }
    })
    win.on('closed', () => { win = null })
  }

  let url = ''
  const serverUrl = () => url || 'http://localhost'

  async function startServer() {
    process.env.NO_BROWSER = '1'
    // アプリを新しくしたのにライブラリが古いままなら、start.bat で更新してもらう (ソースから動かすときだけ)
    if (!app.isPackaged) try {
      const r = require('child_process').spawnSync(process.execPath, [path.join(ROOT, 'src', 'check-deps.js')], { env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' }, windowsHide: true })
      if (r.status === 1) {
        const ans = await dialog.showMessageBox(win, {
          type: 'info', title: 'Minecraft AI', buttons: ['更新する', 'このまま開く'], defaultId: 0, cancelId: 1,
          message: 'アプリが新しくなったので、ライブラリの更新が必要です',
          detail: '「更新する」を押すと黒いウィンドウ (start.bat) で更新して、終わったら自動でアプリが開きます (数分かかります)。'
        })
        if (ans.response === 0) {
          require('child_process').spawn('cmd.exe', ['/c', 'start', '""', path.join(ROOT, 'start.bat')], { cwd: ROOT, detached: true, stdio: 'ignore' }).unref()
          return app.exit(0)
        }
      }
    } catch (_) {}
    try {
      server = require(path.join(ROOT, 'src', 'index.js'))
      url = await server.ready
      if (win) win.loadURL(url)
    } catch (e) {
      const inUse = e && e.code === 'EADDRINUSE'
      await dialog.showMessageBox(win, {
        type: 'error',
        title: 'Minecraft AI',
        message: inUse ? 'コントロールパネルがもう動いています' : '起動できませんでした',
        detail: inUse
          ? `ポート ${(server && server.port) || ''} を別のプログラムが使っています。\n前の版の黒いウィンドウ (start.bat) が開いていたら閉じてから、もう一度起動してください。`
          : String(e && e.stack || e)
      })
      app.quit()
    }
  }

  // LM Studio を使う設定なら、LM Studio のサーバーも自動で起動する (前の start.bat と同じ)
  function startLmStudio() {
    try {
      const cfg = JSON.parse(fs.readFileSync(path.join(ROOT, 'config.json'), 'utf8'))
      const uses = [cfg.ai && cfg.ai.provider, ...((cfg.ai && cfg.ai.fallbacks) || []).map(f => f.provider)].includes('lmstudio')
      const lms = path.join(require('os').homedir(), '.lmstudio', 'bin', process.platform === 'win32' ? 'lms.exe' : 'lms')
      if (uses && fs.existsSync(lms)) require('child_process').execFile(lms, ['server', 'start'], { windowsHide: true }, () => {})
    } catch (_) {}
  }

  ipcMain.handle('pick-folder', async (_ev, { title, defaultPath } = {}) => {
    const r = await dialog.showOpenDialog(win, { title: title || 'フォルダを選ぶ', defaultPath: defaultPath || undefined, properties: ['openDirectory'] })
    return r.canceled ? null : r.filePaths[0]
  })

  app.whenReady().then(() => {
    Menu.setApplicationMenu(null)
    startLmStudio()
    createWindow()
    startServer()
  })

  // ウィンドウを閉じたら終了 (ボットはきちんと切断してから)
  let quitting = false
  app.on('window-all-closed', () => app.quit())
  app.on('before-quit', ev => {
    if (quitting || !server) return
    quitting = true
    ev.preventDefault()
    // マイクラサーバーを起動していたら、止まるのを待ってから終わる (最大35秒)
    const done = () => app.exit(0)
    Promise.race([Promise.resolve(server.shutdown()), new Promise(r => setTimeout(r, 35000))]).then(() => setTimeout(done, 300), done)
  })
}

function debounce(fn, ms) { let t; return () => { clearTimeout(t); t = setTimeout(fn, ms) } }
