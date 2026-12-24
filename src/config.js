// 設定ファイル (config.json) の読み書き
const fs = require('fs')
const path = require('path')

const CONFIG_PATH = require('./paths').data('config.json')

const DEFAULTS = {
  server: {
    host: 'localhost',
    port: 25565,
    auth: 'offline', // offline | microsoft
    version: '1.20.1',
    autoReconnect: true
  },
  ai: {
    provider: 'lmstudio', // none | lmstudio | ollama | openai | gemini | anthropic | custom
    baseUrl: '',
    apiKey: '',
    model: '',
    temperature: 0.7,
    maxHistory: 20,
    personality:
      'あなたはMinecraftの世界にいるフレンドリーで頼れる仲間です。明るく、短めのタメ口で話します。プレイヤーを手伝うのが大好きです。',
    replyMode: 'mention',
    independence: 'normal', // low(素直) | normal | high(頑固) // mention(名前を呼ばれたら) | all(全チャット) | whisper(ささやきのみ) | off
    language: '日本語',
    // 話すだけのときに使う軽いモデル (同じサービス・同じキー)。Groq はモデルごとに上限が別なので節約になる
    lightModel: '',
    // 予備のAI: メインが回数制限・残高切れ・エラーのとき、上から順に自動で切り替える
    // [{ id, provider, model, apiKey, baseUrl, dailyTokens, enabled }]
    fallbacks: []
  },
  // ボットは何人でも追加できる (personality が空なら AI設定の性格を使う)
  bots: [{ id: 'bot1', username: 'AI_Bot', personality: '' }],
  // 紐づけブロック (チェスト・ベッドなどの場所と、使っていいボット)
  places: [],
  quickActions: [], // ホーム画面の「クイック操作」に自分で足したボタン
  // グループ: [{ id, name, color, members: [ボットのid] }]
  groups: [],
  behavior: {
    commandPrefix: '!',
    autoEat: true,
    digWithoutDrop: false, // 道具がないと物が手に入らないブロック (石など) も、道具がなければ素手で壊す
    autoDefend: true,
    defendRange: 16, // スケルトンなど遠くから撃つ敵に気づく距離 (マス)
    confirmOver: 500, // これより多いブロックを掘る・埋めるときは、!ok を待つ (0 で聞かない)
    keepPlacedDefault: false, // 人が置いたブロックを、いつも壊さない
    lookAtPlayers: true,
    announceResults: true,
    owner: '',
    craftByCommand: true,
    // 死んだら: 落とした物を拾いに戻って、やっていたこと (ゴール・建築・ついて行く) を途中から続ける
    resumeAfterDeath: true,
    retrieveItems: true,
    skinViaServer: true, // サーバーにFabricTailorがあれば /skin でスキンを変える
    skinModel: 'classic', // classic(スティーブ型) | slim(アレックス型・腕が細い)
    buildMode: 'survival', // survival(材料を置いていく) | command(コマンドで一瞬で建てる) // クラフトがサーバーに無視されたらコマンドで代用する
    autoIdleSeconds: 60 // 自立モード: この秒数ひまだったら自分でやることを決める
  },
  gui: {
    port: 47530, // ほかのアプリとぶつかりにくい番号 (使われていたら自動で別の番号にする)
    openBrowser: true,
    skinFolders: [] // CustomSkinLoaderを入れたMinecraftのフォルダ (自動で見つからないときに追加)
  }
}

// ボットごとの、使っていいチェストとベッド { chests: [{name,x,y,z}], beds: [...] }
function cleanLimits(l) {
  const list = v => (Array.isArray(v) ? v : []).slice(0, 50)
    .map(p => ({ name: String((p && p.name) || '').trim().slice(0, 20), x: Math.floor(Number(p && p.x)), y: Math.floor(Number(p && p.y)), z: Math.floor(Number(p && p.z)) }))
    .filter(p => [p.x, p.y, p.z].every(Number.isFinite))
  return { chests: list(l && l.chests), beds: list(l && l.beds) }
}

// 紐づけブロック: チェストやベッドの場所と、使っていいボット
// [{ id, kind: 'chest'|'bed'|'table'|'furnace', name, x, y, z, all: 全員が使える, bots: [ボットのid] }]
const PLACE_KINDS = ['chest', 'bed', 'table', 'furnace']
function cleanPlaces(l) {
  const ids = new Set(), spots = new Set()
  return (Array.isArray(l) ? l : []).slice(0, 300).map((p, i) => {
    const o = { id: String((p && p.id) || ''), kind: p && p.kind, name: String((p && p.name) || '').replace(/[\u0000-\u001f\s,、]+/g, ' ').trim().slice(0, 20), x: Math.floor(Number(p && p.x)), y: Math.floor(Number(p && p.y)), z: Math.floor(Number(p && p.z)), all: !!(p && p.all), bots: [...new Set((Array.isArray(p && p.bots) ? p.bots : []).map(String))] }
    if (!/^[\w-]{1,40}$/.test(o.id) || ids.has(o.id)) o.id = 'pl' + Date.now().toString(36) + i
    ids.add(o.id)
    return o
  }).filter(p => {
    const k = `${p.kind},${p.x},${p.y},${p.z}`
    if (!PLACE_KINDS.includes(p.kind) || ![p.x, p.y, p.z].every(Number.isFinite) || spots.has(k)) return false
    return spots.add(k)
  })
}
// 自分で作ったクイック操作のボタン
function cleanQuick(l) {
  return (Array.isArray(l) ? l : []).slice(0, 40).map((q, i) => ({
    id: q && q.id != null && /^[\w-]{1,40}$/.test(String(q.id)) && String(q.id) !== 'undefined' ? String(q.id) : 'qa' + Date.now().toString(36) + i,
    label: String((q && q.label) || '').replace(/[\u0000-\u001f]/g, '').trim().slice(0, 20),
    icon: q && typeof q.icon === 'string' && /^[a-z0-9]{2,20}$/.test(q.icon) ? q.icon : 'play',
    kind: q && q.kind === 'ai' ? 'ai' : 'cmd',
    text: String((q && q.text) || '').replace(/[\u0000-\u001f]/g, ' ').trim().replace(/^[!！]/, '').slice(0, 200)
  })).filter(q => q.label && q.text)
}
// 前の形 (ボットごとの limits) から移す
function migratePlaces(cfg) {
  if (!Array.isArray(cfg.places)) cfg.places = []
  for (const b of cfg.bots || []) {
    const l = b.limits
    if (!l) continue
    for (const [key, kind] of [['chests', 'chest'], ['beds', 'bed']]) {
      for (const p of l[key] || []) {
        const same = cfg.places.find(q => q.kind === kind && q.x === p.x && q.y === p.y && q.z === p.z)
        if (same) { if (!same.bots.includes(b.id)) same.bots.push(b.id) } else cfg.places.push({ id: 'pl' + Math.random().toString(36).slice(2, 10), kind, name: p.name || '', x: p.x, y: p.y, z: p.z, all: false, bots: [b.id] })
      }
    }
    delete b.limits
  }
  cfg.places = cleanPlaces(cfg.places)
  return cfg.places
}

function deepMerge(base, extra) {
  const out = Array.isArray(base) ? [...base] : { ...base }
  for (const [k, v] of Object.entries(extra || {})) {
    if (v && typeof v === 'object' && !Array.isArray(v) && base[k] && typeof base[k] === 'object') {
      out[k] = deepMerge(base[k], v)
    } else {
      out[k] = v
    }
  }
  return out
}

function loadConfig() {
  try {
    if (fs.existsSync(CONFIG_PATH)) {
      const raw = JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8'))
      const cfg = deepMerge(DEFAULTS, raw)
      // 古い設定 (ボット1人だけ) からの移行
      if (!Array.isArray(raw.bots) || !raw.bots.length) {
        cfg.bots = [{ id: 'bot1', username: (raw.server && raw.server.username) || 'AI_Bot', personality: '' }]
      }
      delete cfg.server.username
      cfg.groups = (Array.isArray(raw.groups) ? raw.groups : []).filter(g => g && g.id && g.name).map(g => ({ id: String(g.id), name: String(g.name), color: g.color || '#1bd96a', members: Array.isArray(g.members) ? g.members.map(String) : [], collapsed: !!g.collapsed }))
      cfg.bots = cfg.bots.filter(b => b && b.username).map((b, i) => ({ id: b.id || 'bot' + (i + 1), username: String(b.username), personality: b.personality || '', autonomous: !!b.autonomous, limits: cleanLimits(b.limits) }))
      cfg.quickActions = cleanQuick(raw.quickActions)
      return cfg
    }
  } catch (e) {
    console.error('[config] config.json の読み込みに失敗しました。初期設定を使います:', e.message)
  }
  const cfg = deepMerge(DEFAULTS, {})
  saveConfig(cfg)
  return cfg
}

function saveConfig(cfg) {
  fs.writeFileSync(CONFIG_PATH, JSON.stringify(cfg, null, 2), 'utf8')
}

module.exports = { cleanQuick, cleanLimits, cleanPlaces, migratePlaces, loadConfig, saveConfig, deepMerge, DEFAULTS }
