# 配布版 (exe) の作り方

できるもの: インストール版 (Setup)・ポータブル版 (Portable)・Zip版

1. このフォルダの外で、ビルド用のコピーを作り、`package.json` の `electron` を `devDependencies` に移す (electron-builder の決まり)
2. `npm install --omit=dev` でライブラリを入れる
3. `npx electron-builder --win dir --x64 --config build/electron-builder.yml` で `dist/win-unpacked` を作る
   (exe のアイコンとバージョン情報は `afterPack.js` が resedit で書き込む)
4. ポータブル版: `npx electron-builder --win portable --x64 --config build/electron-builder.yml --prepackaged dist/win-unpacked`
5. インストール版: `makensis -INPUTCHARSET UTF8 build/installer.nsi` (プロジェクトの一番上で実行)
6. Zip版: `dist/win-unpacked` を「Minecraft AI」フォルダにして zip にする

データの保存場所は `src/paths.js` と `desktop/main.js` を見てください。
