// ================= 機能一覧 =================
// page: 開く画面 / itab: インスタンスのタブ / cmd: ゲーム内のチャットで使うコマンド / say: 話しかける例
const FEATURE_CATS = [
  { id: 'talk', name: '会話と命令', icon: 'chat' },
  { id: 'goal', name: 'ゴールと自立', icon: 'target' },
  { id: 'team', name: 'グループ', icon: 'users' },
  { id: 'build', name: '建築', icon: 'build' },
  { id: 'server', name: 'サーバーとMOD', icon: 'server' },
  { id: 'ai', name: 'AI', icon: 'spark' },
  { id: 'look', name: '見た目とアプリ', icon: 'monitor' }
]
const FEATURES = [
  // 会話と命令
  { cat: 'talk', icon: 'chat', title: 'チャットで話しかける', desc: 'マイクラのチャットでボットの名前を呼んで話しかけると、AIが考えて返事や行動をします。', say: 'AI_Bot 木を集めてきて', page: 'home' },
  { cat: 'talk', icon: 'send', title: 'パソコンの画面から話しかける', desc: 'ホーム画面のチャット欄から、ゲームに入らなくてもボットに指示を出せます。', page: 'home' },
  { cat: 'talk', icon: 'zap', title: 'AIなしで動くコマンド', desc: 'ついてくる・来る・集める・攻撃・守る・渡す・クラフト・食べる・寝るなどは、AIを使わずにすぐ動きます。', cmd: '!follow / !collect oak_log 10 / !guard', page: 'help' },
  { cat: 'talk', icon: 'pickaxe', title: '持っている道具を使う', desc: '掘るときや戦うときは、持ち物の中のいちばん良い道具・武器を自動で持ちかえます。', page: 'inventory' },
  { cat: 'talk', icon: 'bag', title: '持ち物を見る・渡す', desc: 'ボットの持ち物をアイテムの絵つきで見られます。アイテムを選んで渡してもらったり、捨てさせたりできます。', page: 'inventory' },
  { cat: 'talk', icon: 'hammer', title: 'クラフト (足りない材料も集める)', desc: '作業台が要るか、材料が足りるかを調べて、足りなければ集めたり先に作ったりしてからクラフトします。', cmd: '!craft stick 4', page: 'help' },
  { cat: 'talk', icon: 'bot', title: 'ボットを何人でも', desc: 'ボットを増やして、それぞれ名前と性格を決められます。特定のボットにだけ命令もできます。', cmd: '!ボット名 follow', page: 'bots' },
  // ゴールと自立
  { cat: 'goal', icon: 'target', title: 'ゴール (何段階もある仕事)', desc: '「鉄のツルハシを作る」のような大きな目標を、AIが計画に分けて順番にこなします。進み具合はホーム画面に出ます。', cmd: '!goal 鉄のツルハシを作る', page: 'home' },
  { cat: 'goal', icon: 'flag', title: '自立モード', desc: '指示がないときも、ボットが自分でやることを決めて動きます。', cmd: '!auto on / !auto off', page: 'bots' },
  { cat: 'goal', icon: 'heart', title: '死んだら続きから', desc: 'ボットが死んだら、落とした物を拾いに戻ってから、ゴールや建築を途中から再開します。なくした物があれば、その手前からやり直します。', page: 'settings' },
  { cat: 'goal', icon: 'shield', title: '守る・ついていく', desc: 'あなたや決めた場所を守ったり、ついて来させたりできます。死んだあとも元の役目に戻ります。', cmd: '!guard / !guard here', page: 'help' },
  // グループ
  { cat: 'team', icon: 'users', title: 'グループで協力', desc: '2〜3人のボットでチームを作ると、AIが役割を分けて同時に作業します。グループの中では見つけた物や進み具合を共有します。', page: 'groups' },
  { cat: 'team', icon: 'hand', title: 'ドラッグでグループを作る', desc: 'ボットのカードを別のボットに重ねるとグループになります。外にドラッグすると外れます。', page: 'groups' },
  { cat: 'team', icon: 'crown', title: 'グループに指示', desc: 'グループの画面か、ゲーム内のコマンドで、チーム全体に仕事を出せます。', cmd: '!team チーム名 内容', page: 'groups' },
  // 建築
  { cat: 'build', icon: 'layers', title: '設計図から建築', desc: '設計図を選んで場所を決めると、ボットが材料を集めて建てます。コマンドで一気に建てることもできます。', page: 'blueprints' },
  { cat: 'build', icon: 'download', title: 'Litematica の設計図を読み込む', desc: '.litematic ファイルを設計図の画面に入れると、そのまま建築に使えます。必要な材料の数も出ます。', page: 'blueprints' },
  { cat: 'build', icon: 'compass', title: '向きを合わせて置く', desc: '階段・ハーフブロック・トラップドア・ボタンなどを、設計図どおりの向きで置きます。', page: 'blueprints' },
  { cat: 'build', icon: 'wand', title: 'AIに設計図を作ってもらう', desc: 'お城や家などの設計図を作って、設計図フォルダに入れればすぐ使えます。', page: 'blueprints' },
  // サーバーとMOD
  { cat: 'server', icon: 'refresh', title: '1.8.8〜26.4.1 に対応', desc: '1.8.8〜26.1.x のサーバーには直接、26.2〜26.4.1 のサーバーには変換ソフト ViaProxy を自動で使ってつなぎます。設定のバージョンを「auto」にすると、サーバーに合わせて自動で決めます。', page: 'settings' },
  { cat: 'server', icon: 'box', title: 'インスタンス', desc: 'サーバー・バージョン・ボット・グループ・AIの設定を、ランチャーのようにまとめて切りかえられます。', page: 'instances' },
  { cat: 'server', icon: 'play', title: 'サーバーの起動と停止', desc: 'インスタンスのサーバーをアプリから起動・停止できます。ログを見たり、コマンドを送ったり、起動が終わったらボットを自動でつなぐこともできます。', page: 'instances', itab: 'server' },
  { cat: 'server', icon: 'gear', title: 'サーバーの設定を変える', desc: '難易度・ゲームモード・最大人数・オンラインモードなど、server.properties のよく使う項目を画面で変えられます。', page: 'instances', itab: 'server' },
  { cat: 'server', icon: 'download', title: 'MODをさがして入れる', desc: 'Modrinth からMODをさがして入れられます。必要な前提MODもいっしょに入り、更新やオン/オフもできます。', page: 'instances', itab: 'mods' },
  { cat: 'server', icon: 'plug', title: 'Fabric・Forge・NeoForge のサーバーに入る', desc: 'MODサーバーにもボットが入れます。MODのブロックも、ふつうのブロックとして歩いたり掘ったりできます。', page: 'instances' },
  { cat: 'server', icon: 'folder', title: 'MODフォルダは自動', desc: 'フォルダを決めなくても、MinecraftAI の instances フォルダの中に、インスタンスごとのMODフォルダが作られます。', page: 'instances', itab: 'mods' },
  // AI
  { cat: 'ai', icon: 'spark', title: 'いろいろなAIを使える', desc: 'Groq・OpenAI・Gemini・Claude・Mistral・LM Studio・Ollama など、好きなAIを選べます。', page: 'settings' },
  { cat: 'ai', icon: 'refresh', title: 'AIの自動切りかえ', desc: 'AIを何個か登録しておくと、1つが使い切りや故障になったとき、すぐ次のAIに切りかわります。', page: 'settings' },
  { cat: 'ai', icon: 'zap', title: '会話用の軽いAI', desc: 'おしゃべりは軽いAI、計画づくりはかしこいAI、と使い分けて、使う量をへらせます。', page: 'settings' },
  { cat: 'ai', icon: 'info', title: '残りの使用量', desc: 'AIの今日の残りの回数・トークンを、左のメニューの下に表示します。', page: 'home' },
  // 見た目とアプリ
  { cat: 'look', icon: 'shirt', title: 'ボットのスキン', desc: 'ボットに好きなスキンを付けられます (FabricTailor を使うサーバー)。', page: 'bots' },
  { cat: 'look', icon: 'users', title: '入った人に本当のスキン', desc: 'オンラインモードがオフのサーバーでも、アプリから起動したサーバーなら、入った人に本当のスキンを自動で付けます (FabricTailor が必要)。', page: 'instances', itab: 'server' },
  { cat: 'look', icon: 'monitor', title: 'デスクトップアプリ', desc: 'ふつうのアプリのように、専用のウィンドウで開きます。デスクトップとスタートメニューにショートカットがあります。', page: 'settings' },
  { cat: 'look', icon: 'wifi', title: 'スマホから操作', desc: '同じWi-Fiのスマホやほかのパソコンから、秘密のコードを入れて、設定の変更やサーバーの起動など全部できます。', page: 'remote' },
  { cat: 'look', icon: 'list', title: '機能一覧', desc: 'このページです。できることをさがして、その画面に移れます。', page: 'features' }
]

let featCat = 'all'
function renderFeatures() {
  const q = $('#featSearch').value.trim().toLowerCase()
  $('#featCats').innerHTML = [{ id: 'all', name: 'すべて', icon: 'list' }, ...FEATURE_CATS]
    .map(c => `<button type="button" role="tab" class="feat-cat ${featCat === c.id ? 'active' : ''}" data-cat="${c.id}" aria-selected="${featCat === c.id}">${icon(c.icon, 'inline')}${esc(c.name)}</button>`).join('')
  $$('#featCats [data-cat]').forEach(b => b.onclick = () => { featCat = b.dataset.cat; renderFeatures() })
  const hit = f => !q || [f.title, f.desc, f.cmd, f.say].join(' ').toLowerCase().includes(q)
  const cats = FEATURE_CATS.filter(c => featCat === 'all' || c.id === featCat)
  const html = cats.map(c => {
    const list = FEATURES.filter(f => f.cat === c.id && hit(f))
    if (!list.length) return ''
    return `<section class="feat-group"><h2>${icon(c.icon, 'inline')}${esc(c.name)}<span class="muted small">${list.length}</span></h2><div class="feat-grid">${list.map(f => {
      const i = FEATURES.indexOf(f)
      return `<article class="feat"><div class="feat-ic">${icon(f.icon)}</div><div class="feat-body"><h3>${esc(f.title)}</h3><p>${esc(f.desc)}</p>
        ${f.cmd ? `<div class="feat-cmd"><span class="muted small">コマンド</span><code>${esc(f.cmd)}</code></div>` : ''}
        ${f.say ? `<div class="feat-cmd"><span class="muted small">話しかけ方</span><code>${esc(f.say)}</code></div>` : ''}
        ${f.page !== 'features' ? `<button type="button" class="btn btn-sm feat-go" data-feat="${i}">開く</button>` : ''}</div></article>`
    }).join('')}</div></section>`
  }).join('')
  $('#featList').innerHTML = html || `<div class="mod-empty">「${esc(q)}」に合う機能は見つかりませんでした</div>`
  $$('#featList [data-feat]').forEach(b => b.onclick = () => {
    const f = FEATURES[b.dataset.feat]
    if (f.itab && typeof openInstDetail === 'function' && typeof activeInst === 'function' && activeInst()) {
      goPage('instances')
      openInstDetail(activeInst().id, f.itab)
    } else goPage(f.page)
  })
}
$('#featSearch').addEventListener('input', renderFeatures)
renderFeatures()
