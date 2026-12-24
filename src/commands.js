// ゲーム内コマンドの一覧。アプリの「コマンド」画面と、ゲーム内の !help の両方がここを読む
// cmd: 打つ文字 (頭文字の ! は付けない) / desc: 説明 / ex: 例 / note: 補足
const COMMAND_CATS = [
  { id: 'move', name: '移動', icon: 'compass' },
  { id: 'work', name: '仕事', icon: 'pickaxe' },
  { id: 'item', name: 'アイテム', icon: 'bag' },
  { id: 'fight', name: '戦う・守る', icon: 'shield' },
  { id: 'plan', name: 'ゴールとチーム', icon: 'target' },
  { id: 'info', name: '調べる', icon: 'info' }
]
const COMMANDS = [
  { cat: 'move', cmd: 'follow', desc: 'ついてくる' },
  { cat: 'move', cmd: 'come', desc: 'こっちに来る' },
  { cat: 'move', cmd: 'goto x y z', desc: '座標へ移動する', ex: 'goto 100 64 200' },
  { cat: 'move', cmd: 'stop', desc: '今やっていることを全部やめる' },
  { cat: 'move', cmd: 'jump', desc: 'ジャンプする' },
  { cat: 'move', cmd: 'look', desc: 'こっちを見る' },

  { cat: 'work', cmd: 'collect ブロック 数', desc: 'ブロックを掘って集める', ex: 'collect oak_log 10', note: 'dirt,sand のように複数書くと、順番に集めます' },
  { cat: 'work', cmd: 'chop 木の種類 本数', desc: '自然に生えた木だけを、まるごと切って苗木を植え直す', ex: 'chop oak,birch 5', note: '種類を書かないと全部の木、本数を書かないと5本。植えないときは「苗木なし」と書きます。家や柱の原木は切りません' },
  { cat: 'work', cmd: 'chop loop', desc: '止めるまで、木が育つのを待ちながら切り続ける', ex: 'chop loop oak 苗木あり', note: '座標を6つ書くと、その範囲の木だけを切ります' },
  { cat: 'work', cmd: 'mine x y z 数', desc: '丸石製造機など、同じ場所にできるブロックを何度も掘る', ex: 'mine 10 64 20 64', note: 'ツルハシは先に渡しておきます。座標は、丸石ができる場所。数を書かないと64個。cobblestone,stone のように書くと、その種類だけを掘ります' },
  { cat: 'work', cmd: 'mine x y z loop', desc: '止めるまで、ずっと掘り続ける', ex: 'mine 10 64 20 loop', note: 'やめるときは stop。持ち物がいっぱいになるか、ツルハシがなくなっても止まります' },
  { cat: 'work', cmd: 'farm', desc: '近くの畑で、育った作物を収穫して植え直す', note: '小麦・ニンジン・ジャガイモ・ビートルート・ネザーウォート。種を持っていれば、空いた畑にも植えます' },
  { cat: 'work', cmd: 'farm loop', desc: '止めるまで、畑の世話をずっと続ける', note: 'やめるときは stop' },
  { cat: 'work', cmd: 'fish 数', desc: '近くの水辺で魚を釣る', ex: 'fish 20', note: '釣りざおが必要。数を書かないと10回' },
  { cat: 'work', cmd: 'fish loop', desc: '止めるまで、ずっと釣る', note: 'やめるときは stop' },
  { cat: 'work', cmd: 'pos1 / pos2', desc: '立っている所を範囲の角として覚える。座標の代わりに pos と書くと使える', ex: 'pos1 → pos2 → clear pos', note: '!clear pos / !fill pos 土 / !torch pos 6 / !protect pos 家 のように使います。!pos で今の角を言います' },
  { cat: 'work', cmd: 'undo', desc: '最後の clear・fill・build を元に戻す', ex: 'undo', note: '掘った物は置き直し、置いた物は片付けます。置き直す物を持っていなければ !undo command でコマンドで戻します (OP権限が必要)' },
  { cat: 'work', cmd: 'ok / no', desc: '大きな作業の確認に答える', ex: 'ok', note: '設定の「大きな作業の前に確認する」より多いブロックを掘る・埋めるとき、ボットが聞いてきます' },
  { cat: 'work', cmd: 'protect x1 y1 z1 x2 y2 z2 名前', desc: '壊してほしくない範囲を登録する。中のブロックは、どの仕事でも壊さない', ex: 'protect 0 60 0 20 80 20 家', note: '半径を1つだけ書くと、言った人の周りを登録します (例: !protect 家 10)。!protect だけで一覧、!protect 消す 家 で消します' },
  { cat: 'work', cmd: '… 人のブロックを残す', desc: 'clear・mine・chop・build の後ろに付けると、人が置いたブロックを壊さない', ex: 'clear 5 63 111 15 70 122 人のブロックを残す', note: 'ボットが近くで見ていたときに置かれたブロックだけを覚えています。keep と書いても同じです' },
  { cat: 'work', cmd: 'clear x1 y1 z1 x2 y2 z2', desc: '2つの角の間のブロックを、手で掘って壊す', ex: 'clear 5 63 111 15 63 122 stone,dirt', note: 'stone,dirt のように書くとその種類だけ、書かないと全部壊します。元に戻せません。command を付けると /fill で一瞬で消します (OP権限が必要)' },
  { cat: 'work', cmd: 'fill x1 y1 z1 x2 y2 z2 ブロック', desc: '2つの角の間の空いている所に、ブロックを手で置いて埋める', ex: 'fill 5 63 111 15 63 122 stone', note: 'ブロックは先に渡しておきます。もとからあるブロックは壊しません。最後に command を付けると /fill で一瞬で埋めます (OP権限が必要)' },
  { cat: 'work', cmd: 'torch x1 y1 z1 x2 y2 z2 間隔', desc: '範囲の床に、松明を同じ間隔で置く', ex: 'torch 0 63 0 30 63 30 6', note: '6 なら6ブロックごと。松明は先に渡しておきます。最後に lantern などと書くと、松明の代わりに置きます' },
  { cat: 'work', cmd: 'build 設計図名', desc: '設計図の建物を建てる', note: '名前を書かないと、設計図の一覧を言います' },

  { cat: 'item', cmd: 'give アイテム 数', desc: 'アイテムを渡してもらう', ex: 'give bread 3' },
  { cat: 'item', cmd: 'drop アイテム 数', desc: 'アイテムを捨てさせる', ex: 'drop dirt 64', note: 'アイテムを all にすると全部捨てます' },
  { cat: 'item', cmd: 'equip アイテム', desc: '手に持つ・防具を着る', ex: 'equip iron_sword' },
  { cat: 'item', cmd: 'craft アイテム 数', desc: 'クラフトする', ex: 'craft stick 4' },
  { cat: 'item', cmd: 'deposit x y z アイテム', desc: 'チェストに物をしまう', ex: 'deposit 10 64 20 log,cobblestone', note: 'log は原木ぜんぶ、all は道具と防具以外ぜんぶ。最後に数を書くと、その数だけ手元に残します。紐づけブロックで名前を付けたチェストは、座標の代わりに名前でも書けます' },
  { cat: 'item', cmd: 'withdraw x y z アイテム 数', desc: 'チェストから取り出す', ex: 'withdraw 10 64 20 bread 5' },
  { cat: 'item', cmd: 'chest 名前', desc: '近くのチェストに名前を付ける。座標の代わりに名前で指定できる', ex: 'chest 原木用', note: 'チェストのそばで言います。!deposit 原木用 log / !withdraw 原木用 bread 5 のように使えます。名前だけ書かないと一覧を言います' },
  { cat: 'item', cmd: 'pickup 距離 アイテム', desc: 'まわりに落ちているアイテムを拾い集める', ex: 'pickup 20', note: '距離を書かないと16マス以内。pickup log のように書くと、その種類だけ拾います' },
  { cat: 'item', cmd: 'eat', desc: '食べ物を食べる' },
  { cat: 'item', cmd: 'sleep', desc: '近くのベッドで寝る' },

  { cat: 'fight', cmd: 'attack 対象', desc: '攻撃する', ex: 'attack zombie', note: '対象を書かないと、近くの敵モブ' },
  { cat: 'fight', cmd: 'guard', desc: 'あなたを守る' },
  { cat: 'fight', cmd: 'guard here', desc: '今いる場所を守る' },

  { cat: 'plan', cmd: 'goal 内容', desc: '大きな目標を、計画を立ててこなす', ex: 'goal 鉄のツルハシを作る' },
  { cat: 'plan', cmd: 'goal stop', desc: 'ゴールを中止する' },
  { cat: 'plan', cmd: 'team チーム名 内容', desc: 'グループに指示する', note: 'グループが1つなら、チーム名は省略できます' },
  { cat: 'plan', cmd: 'team チーム名 stop', desc: 'グループの仕事を中止する' },
  { cat: 'plan', cmd: 'program 名前', desc: '組み立て画面で作ったプログラムを動かす', ex: 'program 木こり', note: '名前を書かないと一覧を言います。止めるときは program stop か stop' },
  { cat: 'plan', cmd: 'auto on', desc: '自立モードをオンにする', note: 'オフにするときは auto off' },

  { cat: 'info', cmd: 'status', desc: '体力・満腹度・座標・行動を言う' },
  { cat: 'info', cmd: 'inv', desc: '持ち物を言う' },
  { cat: 'info', cmd: 'help', desc: 'コマンドの一覧を言う', ex: 'help fish', note: 'コマンド名を付けると、くわしい使い方を言います' }
]

// ゲーム内の !help / !help fish の返事 (1つが1行のチャット)
function helpLines(prefix, topic) {
  const t = String(topic || '').toLowerCase().replace(prefix, '')
  if (t) {
    const hit = COMMANDS.filter(c => c.cmd.split(' ')[0] === t)
    if (!hit.length) return [`「${t}」というコマンドはないよ。${prefix}help で一覧を見てね`]
    return hit.map(c => `${prefix}${c.cmd} … ${c.desc}${c.ex ? ` (例: ${prefix}${c.ex})` : ''}${c.note ? ` ※${c.note}` : ''}`)
  }
  return [
    ...COMMAND_CATS.map(cat => `[${cat.name}] ` + [...new Set(COMMANDS.filter(c => c.cat === cat.id).map(c => c.cmd.split(' ')[0]))].join(', ')),
    '座標・種類・数・loop は、どの順番で書いても大丈夫',
    `くわしくは ${prefix}help コマンド名 (例: ${prefix}help fish)`
  ]
}

module.exports = { COMMANDS, COMMAND_CATS, helpLines }
