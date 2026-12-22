# 樂譜閱讀器

在 iPad 上看 PDF 樂譜的網頁 App：全螢幕翻頁、Apple Pencil 標註、音樂符號、曲目單、鋼琴、節拍器和音高播放器。可以加到主畫面離線使用，並用 Dropbox 在自己的裝置之間同步。

這裡只有程式，沒有任何樂譜。樂譜和標註存在使用者自己的裝置和自己的 Dropbox。

## 檔案

- `index.html`：整個 App
- `dropbox.js`：連接與同步 Dropbox
- `config.js`：Dropbox 的 App key（公開識別碼；不要放 App secret）
- `sw.js`：把程式存到裝置，讓 App 能離線打開
- `glyphs.js`、`pdf.min.js`、`pdf.worker.min.js`、`piano/`：符號、PDF 元件、鋼琴取樣

## 使用的開源素材

- [PDF.js](https://mozilla.github.io/pdf.js/) 3.11.174，Apache License 2.0
- [Bravura](https://github.com/steinbergmedia/bravura)，SIL OFL 1.1（音樂符號外框）
- [Libre Baskerville](https://github.com/impallari/Libre-Baskerville)，SIL OFL 1.1（力度文字外框）
- Salamander Grand Piano，Alexander Holm（鋼琴取樣），CC BY 3.0
