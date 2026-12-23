# Minecraft AI

Minecraft Java版の世界に **AIのプレイヤー (ボット)** を参加させて、ゲーム内のチャットで話しかけたり、専用のアプリから操作したりできる Windows 向けのツールです。

- ボットに話しかけると、AIが考えて返事をしたり、木を集める・クラフトする・建築するなどの行動をします
- 「鉄のツルハシを作る」のような大きなゴールを、計画を立てて順番にこなします
- 2〜3人のボットでグループを作り、役割を分けて協力させられます
- 設計図 (Litematica の `.litematic` にも対応) から、向きまで合わせて建築します
- ランチャーのような「インスタンス」で、サーバー・バージョン・MOD・ボット・AIの設定を切りかえられます
- Fabric / Forge / NeoForge のMODサーバーにも入れます。Modrinth からMODをさがして入れられます
- アプリからマイクラのサーバーを起動・停止できます
- 同じWi-Fiのスマホから、秘密のコードを入れて操作できます

アプリの「機能一覧」の画面で、できることを全部見られます。

## 必要なもの

- Windows 10 / 11
- **Node.js 22 以上** — https://nodejs.org/ から「LTS」をインストール
- **Minecraft Java版のサーバー** (1.8.8〜26.4.1 に対応)
- **AI** (どれか1つ)
  - Groq (無料枠あり)・OpenAI・Google Gemini・Anthropic Claude・Mistral など (APIキーが必要)
  - LM Studio / Ollama (無料・パソコンの中で動く)
  - AIなしでも `!follow` などのコマンドは使えます

## はじめかた

1. このページの **Code → Download ZIP** でダウンロードして、好きな場所に展開します
2. `start.bat` をダブルクリックします (初回はライブラリのインストールで数分かかります)
3. アプリのウィンドウが開いたら、**設定** でサーバーのアドレス・ポートとAIを入れて **保存**
4. 左下の **全員接続** を押します

2回目からは、デスクトップの「Minecraft AI」アイコンから起動できます。

> `server-only.bat` を使うと、ウィンドウを作らずにブラウザで開くこともできます。

## 対応しているバージョン

| サーバーのバージョン | つなぎ方 |
| --- | --- |
| 1.8.8〜26.1.x | ボットが直接つなぎます |
| 26.2〜26.4.1 | 変換ソフト [ViaProxy](https://github.com/ViaVersion/ViaProxy) を通してつなぎます。初めて使うときに自動でダウンロードされます (約50MB) |

- 設定の「バージョン」を **auto** にすると、サーバーに聞いて自動で決めます
- ViaProxy を使うには **Java 17 以上** が必要です (26.x のサーバーを動かせるパソコンなら入っています)
- ViaProxy 経由でつなげるのは、ログイン方式が「オフライン」のボットだけです。Microsoftアカウントのボットで 26.2 以降のサーバーに入るときは、サーバーに ViaVersion と ViaBackwards (Fabricなら ViaFabric と ViaBackwards) を入れて、バージョンを auto にしてください
- 26.2 以降の Forge / NeoForge サーバーには、まだ入れません (Fabric とバニラは入れます)

## サーバーについて (大事)

ボットは正規のMicrosoftアカウントを持っていないので、ふつうは次の方法で入れます。

- サーバーの `server.properties` で `online-mode=false` にして、ログイン方式を「オフライン」にする
- または、ボット用に別のMicrosoftアカウント (Minecraft購入済み) を用意して、ログイン方式を「Microsoftアカウント」にする

> ⚠ `online-mode=false` のサーバーは誰でも好きな名前で入れてしまいます。インターネットに公開せず、自分や友だちだけで使ってください。

## ゲーム内のコマンド (AIなしでも動く)

| コマンド | できること |
| --- | --- |
| `!goal 内容` / `!goal stop` | ゴールを設定 / 中止 |
| `!team チーム名 内容` | グループに指示 |
| `!auto on` / `!auto off` | 自立モードの切りかえ |
| `!follow` / `!come` / `!stop` | ついてくる / 来る / 止まる |
| `!goto x y z` | 座標へ移動 |
| `!clear x1 y1 z1 x2 y2 z2` | 2つの角の間のブロックを、手で掘って全部壊す (元に戻せない)。最後に `command` を付けると `/fill` で一瞬で消す (OP権限が必要) |
| `!collect oak_log 10` | ブロックを集める |
| `!guard` / `!guard here` | あなた / その場所を守る |
| `!craft stick 4` | クラフトする |
| `!give bread 3` | アイテムをもらう |
| `!status` / `!inv` | 状態 / 持ち物を言う |

## スマホから操作

1. アプリの **スマホから操作** で「秘密のコード」を決めて、スイッチをオンにします
2. 表示された QRコード をスマホで読み取り、秘密のコードを入れます

同じWi-Fiの中からだけつながります (家の外のネットからはつながりません)。はじめてオンにしたときに Windows のファイアウォールが聞いてきたら、「プライベート ネットワーク」を許可してください。

## スキンについて (オンラインモードがオフのとき)

`online-mode=false` のサーバーでは、ふつうは全員が初期スキンになってしまいます。サーバーに [FabricTailor](https://modrinth.com/mod/fabrictailor) (Fabric用) を入れておくと、次のようになります。

- **ボット**: アプリで設定したスキンを、ボットが自分で付けます
- **人**: アプリからサーバーを起動していれば、初めて入ったときに、その人の本当のスキンを自動で付けます (インスタンスの「サーバー」タブでオン/オフできます)
- アプリを使わずにサーバーを起動したときは、各自がゲーム内で `/skin set player 自分の名前` を1回だけ入力してください

## 自分のデータについて

APIキーなどの設定は `config.json` に保存されます。このファイルや、インスタンス・スキンなどのフォルダは `.gitignore` に入っているので、GitHubにはアップされません。

## 使っているもの

[mineflayer](https://github.com/PrismarineJS/mineflayer)、[ViaProxy](https://github.com/ViaVersion/ViaProxy) (GPL-3.0、必要なときにダウンロード)、Electron、Express、Socket.IO、[QR Code Generator](https://github.com/kazuhikoarase/qrcode-generator) (MIT) など

## ライセンス

[MIT License](LICENSE) です。自由に使ったり、改造したり、配ったりできます (著作権の表示は残してください)。

Minecraft は Mojang Studios の商標です。このツールは Mojang・Microsoft とは関係ありません。
