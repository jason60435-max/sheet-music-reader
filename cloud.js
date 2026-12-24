/* Chooses where scores are kept (Dropbox or Google Drive), shows the buttons for it, and keeps the app working offline and up to date. */
(() => {
if (window.claude) return;
const P = window.SCORE_PROVIDERS || {}, ready = Object.values(P).filter(p => p.ready), $ = id => document.getElementById(id), wait = ms => new Promise(r => setTimeout(r, ms));
const lsGet = k => { try { return localStorage.getItem('sp_' + k) } catch (e) { return null } }, pick = v => { try { v ? localStorage.setItem('sp_cloud', v) : localStorage.removeItem('sp_cloud') } catch (e) {} };
const home = () => location.origin + location.pathname.replace(/index\.html$/, '');
let H = null;
const now = () => ready.find(p => p.id === lsGet('cloud') && p.linked()) || ready.find(p => p.linked()) || null;
const go = async p => { if (!navigator.onLine) { H.say('請先連上網路'); return } try { await p.connect() } catch (e) { H.say('連接' + p.name + '沒有成功：' + e.message) } };
window.SCORE_CLOUD = {
  ready: ready.length > 0, up: false, list: ready.map(p => ({ id: p.id, name: p.name })), get on() { const p = now(); return p ? p.id : '' }, link: id => go(ready.find(p => p.id === id)),
  get name() { const p = now(); return p ? p.name : ready.map(p => p.name).join('或') || '雲端' },
  get cap() { return now().cap }, get trash() { return now().trash }, get db() { return now().db }, get as() { return now().as }, pdfs: () => now().pdfs(), hash: b => now().hash(b),
  again: () => { const p = now(); return !!(p && p.again()) }, connect: () => go(now()),
  async start(h) { H = Object.assign(h, { draw, pick }); if (!ready.length) { this.up = true; draw(); return false }
    const q = new URLSearchParams(location.search), f = new URLSearchParams(location.hash.slice(1)), a = q.has('state') ? q : f.has('state') ? f : null;
    if (a) { history.replaceState(null, '', home()); const p = ready.find(p => p.id[0] === (a.get('state') || '')[0]);
      if (p) try { if (await p.callback(a)) { pick(p.id); h.say('已連接 ' + p.name) } else h.say('已取消連接 ' + p.name) } catch (e) { h.say('連接 ' + p.name + ' 沒有成功：' + e.message) } }
    draw(); this.up = true; const p = now(); if (!p) return false; await p.open(H); return true } };
function draw() {
  const b = $('cloudBox'); if (!b) return; $('shBox').classList.add('hide'); const p = now(), em = $('emC'); b.innerHTML = ''; em.innerHTML = '';
  const add = (box, text, f, main) => { const x = document.createElement('button'); x.textContent = text; if (main) x.className = 'btn'; x.onclick = f; box.appendChild(x); return x };
  if (!ready.length) { b.innerHTML = '<p class="note" style="margin:0">雲端同步還沒有設定好。</p>'; return }
  if (!p) { for (const x of ready) { add(b, '連接 ' + x.name, () => go(x), true).id = 'on-' + x.id; if (x.code) add(b, x.name + ' 沒有自動跳回來？改用授權碼', () => x.code(H)).id = 'code-' + x.id }
    em.appendChild(document.createElement('br')); const w = document.createElement('span'); w.style.cssText = 'display:inline-flex;flex-wrap:wrap;gap:8px;justify-content:center;margin-top:14px'; for (const x of ready) add(w, '連接 ' + x.name, () => go(x), true); em.appendChild(w); return }
  if (p.again()) add(b, '重新連線 ' + p.name, () => go(p), true).id = 'cAgain';
  add(b, '中斷連接 ' + p.name, async () => { if (!await H.ask('中斷連接 ' + p.name + '？', '樂譜和標註會留在這台裝置，' + p.name + ' 上的檔案也不會刪除，但不再同步。')) return; await p.close(H); pick(null); await H.unlink(); location.reload() }).id = 'cOff';
}

/* ---- offline: keep the program itself on the device ---- */
if ('serviceWorker' in navigator && isSecureContext) {
  let had = !!navigator.serviceWorker.controller; const show = t => { const f = () => { const e = $('offI'); if (e) e.textContent = t; return e }; if (!f()) addEventListener('DOMContentLoaded', f) };
  show('離線使用：準備中…');
  navigator.serviceWorker.register('sw.js').then(() => navigator.serviceWorker.ready).then(() => show('離線使用：已準備好，沒有網路也能打開。')).catch(e => show('離線使用：還沒準備好（' + e.message + '）'));
  /* a new version takes over as soon as nothing is open; it never interrupts a score */
  let fresh = false, asked = false; const free = () => !document.body.classList.contains('viewing') && !document.querySelector('.dlg:not(.hide)');
  navigator.serviceWorker.addEventListener('controllerchange', () => { if (!had) { had = true; return } if (asked || free()) { location.reload(); return } if (!fresh && H) H.say('已下載新版本，回到樂譜庫時會自動更新'); fresh = true });
  setInterval(() => { if (fresh && free()) location.reload() }, 2000);
  addEventListener('DOMContentLoaded', () => { const b = $('upB'); if (!b) return; b.classList.remove('hide'); for (const k of ['pvA', 'pvB']) if ($(k)) $(k).classList.remove('hide'); b.onclick = async () => {
    if (!navigator.onLine) { H && H.say('請先連上網路'); return } asked = true; b.disabled = true; b.textContent = '檢查中…'; let found = false;
    try { const r = await navigator.serviceWorker.getRegistration(); r.addEventListener('updatefound', () => { found = true; b.textContent = '下載新版本中…' }); await r.update(); await wait(1500); found = found || !!(r.installing || r.waiting) } catch (e) { H && H.say('檢查更新沒有成功，請稍後再試') }
    if (!found) { b.textContent = '已是最新版'; asked = false; setTimeout(() => { b.disabled = false; b.textContent = '檢查更新' }, 3000) } else setTimeout(() => location.reload(), 60000) } });
  let looked = Date.now(); document.addEventListener('visibilitychange', () => { if (!document.hidden && Date.now() - looked > 600000) { looked = Date.now(); navigator.serviceWorker.getRegistration().then(r => r && r.update()).catch(() => {}) } });
  if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
}
})();
