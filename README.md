# 樂譜閱讀器

在 iPad 上看 PDF 樂譜的網頁 App：全螢幕翻頁、Apple Pencil 標註、音樂符號、曲目單、鋼琴、節拍器和音高播放器。可以加到主畫面離線使用，並用 Dropbox 或 Google 雲端硬碟在自己的裝置之間同步。

這裡只有程式，沒有任何樂譜。樂譜和標註存在使用者自己的裝置和自己的雲端硬碟。

## 檔案

- `index.html`：整個 App
- `cloud.js`：選擇雲端、離線與更新
- `dropbox.js`、`gdrive.js`：連接與同步 Dropbox、Google 雲端硬碟
- `config.js`：Dropbox App key 和 Google 用戶端 ID（公開識別碼；不要放密鑰）
- `sw.js`：把程式存到裝置，讓 App 能離線打開
- `glyphs.js`、`pdf.min.js`、`pdf.worker.min.js`、`piano/`：符號、PDF 元件、鋼琴取樣

## 使用的開源素材

- [PDF.js](https://mozilla.github.io/pdf.js/) 3.11.174，Apache License 2.0
- [pdf-lib](https://pdf-lib.js.org/) 1.17.1，MIT License（匯出 PDF）
- [Bravura](https://github.com/steinbergmedia/bravura)，SIL OFL 1.1（音樂符號外框）
- [Libre Baskerville](https://github.com/impallari/Libre-Baskerville)，SIL OFL 1.1（力度文字外框）
- Salamander Grand Piano，Alexander Holm（鋼琴取樣），CC BY 3.0
