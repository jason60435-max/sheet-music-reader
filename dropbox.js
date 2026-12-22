/* Dropbox as the place where scores live.
   Everything stays inside the app's own folder:
     /樂譜/曲名.pdf               the PDFs, readable and movable (they are followed by file id)
     /同步資料/<score>.json        title, bookmarks, page adjustments, which pages have marks
     /同步資料/<score>/<page>.json marks of one page
   Gives index.html the same small set of calls as the store it uses on claude.ai. */
(() => {
if (window.claude) return;
const KEY = (window.SCORE_CONFIG || {}).dropboxKey || '';
const DATA = '/同步資料', PDFS = '/樂譜';
const $ = id => document.getElementById(id), wait = ms => new Promise(r => setTimeout(r, ms));
const HOST = Object.assign({ api: 'https://api.dropboxapi.com', content: 'https://content.dropboxapi.com', notify: 'https://notify.dropboxapi.com', www: 'https://www.dropbox.com' }, window.SCORE_TEST_HOSTS);
const lsGet = k => { try { return localStorage.getItem('sp_' + k) } catch (e) { return null } };
const lsSet = (k, v) => { try { v == null ? localStorage.removeItem('sp_' + k) : localStorage.setItem('sp_' + k, v) } catch (e) {} };
const fail = (code, message) => Object.assign(new Error(message || code), { code });
let H = null, access = null, accessEnd = 0, C = null;

/* ---- signing in: OAuth with PKCE, so no secret is needed ---- */
const home = () => location.origin + location.pathname.replace(/index\.html$/, '');
const b64 = u => btoa(String.fromCharCode(...u)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
async function authUrl(redirect) {
  let v = redirect ? null : lsGet('dbx_v');
  if (!v) { v = b64(crypto.getRandomValues(new Uint8Array(48))); lsSet('dbx_v', v) }
  const q = new URLSearchParams({ client_id: KEY, response_type: 'code', token_access_type: 'offline', code_challenge_method: 'S256', code_challenge: b64(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(v)))) });
  if (redirect) { const s = b64(crypto.getRandomValues(new Uint8Array(12))); lsSet('dbx_s', s); q.set('redirect_uri', home()); q.set('state', s) }
  return HOST.www + '/oauth2/authorize?' + q;
}
async function tokenCall(o) {
  let r; try { r = await fetch(HOST.api + '/oauth2/token', { method: 'POST', body: new URLSearchParams({ client_id: KEY, ...o }) }) } catch (e) { throw fail('offline', '連不上 Dropbox') }
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw fail(j.error === 'invalid_grant' ? 'revoked' : 'auth', j.error_description || j.error || 'HTTP ' + r.status);
  access = j.access_token; accessEnd = Date.now() + (j.expires_in || 14400) * 1000 - 120000; return j;
}
async function finish(code, redirect) {
  const j = await tokenCall({ grant_type: 'authorization_code', code, code_verifier: lsGet('dbx_v') || '', ...(redirect ? { redirect_uri: home() } : {}) });
  if (!j.refresh_token) throw fail('auth', 'Dropbox 沒有給長期授權');
  lsSet('dbx_r', j.refresh_token); lsSet('dbx_v', null); lsSet('dbx_s', null);
}
const token = async () => { if (!access || Date.now() > accessEnd) await tokenCall({ grant_type: 'refresh_token', refresh_token: lsGet('dbx_r') || '' }); return access };

/* ---- calls ---- */
const asc = o => JSON.stringify(o).replace(/[\u007f-\uffff]/g, c => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0'));
async function call(ep, arg, body) {
  const kind = body !== undefined ? 'up' : ep === 'files/download' ? 'down' : 'rpc';
  for (let n = 0; ; n++) {
    const h = { Authorization: 'Bearer ' + await token() }; let b;
    if (kind === 'rpc') { if (arg) { h['Content-Type'] = 'application/json'; b = JSON.stringify(arg) } }
    else { h['Dropbox-API-Arg'] = asc(arg); if (kind === 'up') { h['Content-Type'] = 'application/octet-stream'; b = body } }
    let r; try { r = await fetch((kind === 'rpc' ? HOST.api : HOST.content) + '/2/' + ep, { method: 'POST', headers: h, body: b }) } catch (e) { throw fail('offline', '連不上 Dropbox') }
    if (r.ok) return kind === 'down' ? r : r.json();
    const t = await r.text(); let j = {}; try { j = JSON.parse(t) } catch (e) {}
    const why = j.error_summary || t.slice(0, 140) || 'HTTP ' + r.status;
    if (r.status === 401 && n < 1) { access = null; continue }
    if ((r.status === 429 || r.status >= 500 || /too_many_write/.test(why)) && n < 5) { await wait(Math.min(60, +r.headers.get('Retry-After') || (j.error && j.error.retry_after) || 1 + n * 2) * 1000 + Math.random() * 300); continue }
    throw fail(/insufficient_space/.test(why) ? 'quota_exceeded' : /not_found/.test(why) ? 'not_found' : /conflict/.test(why) ? 'conflict' : r.status === 401 ? 'revoked' : /^reset/.test(why) ? 'reset' : 'dropbox', why);
  }
}
const put = (path, data, mode) => call('files/upload', { path, mode, mute: true }, new Blob([JSON.stringify(data)]));
const read = async path => { const r = await call('files/download', { path }); let rev = ''; try { rev = JSON.parse(r.headers.get('Dropbox-API-Result') || '{}').rev || '' } catch (e) {} return { data: await r.json(), rev } };

/* ---- what is in the folder: kept on the device, brought up to date with a cursor ---- */
let saveT = 0; const keep = () => { clearTimeout(saveT); saveT = setTimeout(() => H.set('dbx', C), 400) };
/* the folder a PDF is in, below 樂譜 */
const dirOf = e => (e.path_display || '').normalize('NFC').split('/').slice(1, -1).filter((x, i) => !(i === 0 && '/' + x === PDFS)).join('/');
const docId = p => { const m = p.match(/^\/同步資料\/([^/]+)\.json$/); return m && m[1] };
async function refresh() {
  let changed = false, full = !C.cursor, r;
  const got = [], seenAll = new Set();
  try { r = full ? await call('files/list_folder', { path: '', recursive: true, limit: 1000 }) : await call('files/list_folder/continue', { cursor: C.cursor }) }
  catch (e) { if (e.code !== 'reset') throw e; full = true; r = await call('files/list_folder', { path: '', recursive: true, limit: 1000 }) }
  for (;;) { got.push(...r.entries); if (!r.has_more) break; r = await call('files/list_folder/continue', { cursor: r.cursor }) }
  const need = new Map();
  for (const e of got) {
    const p = (e.path_lower || '').normalize('NFC'), id = docId(p);
    if (e['.tag'] === 'deleted') {
      if (id && C.docs[id]) { delete C.docs[id]; changed = true } need.delete(id);
      for (const k in C.pdfs) if (C.pdfs[k].path === p || C.pdfs[k].path.startsWith(p + '/')) { delete C.pdfs[k]; changed = true }
      if (p === DATA) { C.docs = {}; changed = true } continue }
    if (e['.tag'] !== 'file') continue;
    seenAll.add(id ? 'd' + id : 'f' + e.id);
    if (id) { if (!C.docs[id] || C.docs[id].rev !== e.rev) need.set(id, e); else need.delete(id) }
    else if (/\.pdf$/.test(p) && !p.startsWith(DATA + '/')) { const f = { path: p, name: e.name.replace(/\.pdf$/i, '').normalize('NFC'), dir: dirOf(e), size: e.size, at: Date.parse(e.server_modified), hash: e.content_hash || '' }; if (JSON.stringify(C.pdfs[e.id]) !== JSON.stringify(f)) changed = true; C.pdfs[e.id] = f }
  }
  if (full) { for (const id in C.docs) if (!seenAll.has('d' + id)) { delete C.docs[id]; changed = true } for (const id in C.pdfs) if (!seenAll.has('f' + id)) delete C.pdfs[id] }
  const q = [...need]; await Promise.all([0, 1, 2, 3].map(async () => { while (q.length) { const [id] = q.shift(); try { C.docs[id] = await read(DATA + '/' + id + '.json'); changed = true } catch (e) { if (e.code !== 'not_found') throw e } } }));
  C.cursor = r.cursor; keep(); return changed;
}

/* ---- the store ---- */
let onSnap = null, onErr = null, loop = 0;
const emit = () => onSnap && onSnap({ metadata: { fromCache: false }, docs: Object.entries(C.docs).map(([id, d]) => ({ id, data: () => d.data })) });
const wake = [];
async function watch(me) {
  let first = true, slow = 0;
  while (me === loop) {
    try {
      const ch = await refresh(); if (me !== loop) return;
      if (ch || first) { first = false; emit() } slow = 0;
      if (document.hidden) { await new Promise(r => wake.push(r)); continue }
      const ctl = new AbortController(); let ok = false; wake.push(() => { ok = true; ctl.abort() });
      try { await fetch(HOST.notify + '/2/files/list_folder/longpoll', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ cursor: C.cursor, timeout: 60 }), signal: ctl.signal }).then(r => { if (!r.ok) throw 0; return r.json() }).then(j => { ok = true; return j.backoff && wait(j.backoff * 1000) }) } catch (e) {}
      wake.length = 0; if (!ok) await Promise.race([wait(15000), new Promise(r => wake.push(r))]);
    } catch (e) {
      if (e.code === 'revoked') { loop++; lsSet('dbx_r', null); draw(); onErr && onErr(e); H.show('要重新連接', 'Dropbox 的授權已失效，請到設定重新連接。樂譜和標註都還在這台裝置。'); return }
      slow = Math.min(120, slow ? slow * 2 : 5); await Promise.race([wait(slow * 1000), new Promise(r => wake.push(r))]);
    }
  }
}
const poke = () => { if (!document.hidden) wake.splice(0).forEach(f => f()) };
document.addEventListener('visibilitychange', poke); addEventListener('online', poke); addEventListener('focus', poke);
const uni = (a, b) => { const x = JSON.parse(a || '[]'), k = new Set(x.map(i => JSON.stringify(i))); return JSON.stringify(x.concat(JSON.parse(b || '[]').filter(i => !k.has(JSON.stringify(i))))) };
const page = (id, p) => { const path = `${DATA}/${id}/${p}.json`; return {
  async get() { try { const r = await read(path); C.seen[path] = r.rev; keep(); return { exists: true, data: () => r.data } } catch (e) { if (e.code === 'not_found') return { exists: false }; throw e } },
  /* if another device got there first, keep the marks of both */
  async set(b) { let merged = false;
    for (let n = 0; ; n++) try { const r = await put(path, b, C.seen[path] ? { '.tag': 'update', update: C.seen[path] } : 'add'); C.seen[path] = r.rev; keep(); return { merged } }
      catch (e) { if (e.code !== 'conflict' || n > 4) throw e; const o = await read(path).catch(x => { if (x.code !== 'not_found') throw x; return null });
        if (!o) { delete C.seen[path]; continue } C.seen[path] = o.rev; const u = { ...b, s: uni(o.data.s, b.s), p: uni(o.data.p, b.p), n: uni(o.data.n, b.n) }; if (u.s !== b.s || u.p !== b.p || u.n !== b.n) merged = true; b = u } },
  async delete() { delete C.seen[path]; await call('files/delete_v2', { path }).catch(e => { if (e.code !== 'not_found') throw e }) } } };
const doc = id => { const path = DATA + '/' + id + '.json'; return {
  async set(d) { d = JSON.parse(JSON.stringify(d)); const r = await put(path, d, 'overwrite'); C.docs[id] = { rev: r.rev, data: d }; keep() },
  async update(d) { let again = false;
    for (let n = 0; ; n++) { const c = C.docs[id]; if (!c) throw fail('not_found', id); const m = JSON.parse(JSON.stringify({ ...c.data, ...d, am: { ...c.data.am, ...d.am } }));
      try { const r = await put(path, m, { '.tag': 'update', update: c.rev }); C.docs[id] = { rev: r.rev, data: m }; keep(); if (again) setTimeout(emit, 50); return }
      catch (e) { if (e.code !== 'conflict' || n > 4) throw e; C.docs[id] = await read(path); again = true } } },
  collection: () => ({ doc: p => page(id, p) }) } };
let use = null, useAt = 0;
const X = window.SCORE_CLOUD = {
  name: 'Dropbox', ready: !!KEY,
  db: { collection: () => ({ doc, onSnapshot(cb, err) { onSnap = cb; onErr = err; watch(++loop) } }) },
  as: {
    async upload(blob, title) { if (!title) throw fail('dropbox', '沒有檔名'); const n = title.replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').replace(/[. ]+$/, '').slice(0, 120) || '樂譜';
      const r = await call('files/upload', { path: `${PDFS}/${n}.pdf`, mode: 'add', autorename: true, mute: true, strict_conflict: true }, blob); C.pdfs[r.id] = { path: r.path_lower.normalize('NFC'), name: r.name.replace(/\.pdf$/i, '').normalize('NFC'), dir: '', size: r.size, at: Date.now(), hash: r.content_hash || '' }; keep(); return { id: r.id } },
    fetch: id => call('files/download', { path: id }),
    async delete(id) { await call('files/delete_v2', { path: id }).catch(e => { if (e.code !== 'not_found') throw e }); delete C.pdfs[id]; keep() },
    async list() { if (Date.now() - useAt > 60000) try { const u = await call('users/get_space_usage'); use = { bytes: u.used, maxBytes: (u.allocation || {}).allocated || 0 }; useAt = Date.now() } catch (e) {} return { assets: Object.entries(C.pdfs).map(([id, f]) => ({ id, sizeBytes: f.size })), usage: use } } },
  pdfs: () => Object.entries(C.pdfs).map(([id, f]) => ({ id, ...f })),
  async start(h) { H = h; draw(); if (!KEY) return false;
    const q = new URLSearchParams(location.search);
    if (q.has('code') || q.has('error')) { history.replaceState(null, '', home());
      if (q.has('code')) { if (q.get('state') !== lsGet('dbx_s')) h.say('連接沒有完成，請再按一次「連接 Dropbox」'); else try { await finish(q.get('code'), true); h.say('已連接 Dropbox') } catch (e) { h.say('連接 Dropbox 沒有成功：' + e.message) } }
      else h.say('已取消連接 Dropbox') }
    draw(); if (!lsGet('dbx_r')) return false;
    C = Object.assign({ cursor: '', docs: {}, pdfs: {}, seen: {} }, await h.get('dbx')); if (C.ver !== 2) { C.ver = 2; C.cursor = '' } return true } };

/* ---- the buttons in Settings and in the empty library ---- */
function draw() {
  const b = $('cloudBox'); if (!b) return; $('shBox').classList.add('hide'); const on = !!lsGet('dbx_r');
  if (!KEY) { b.innerHTML = '<p class="note" style="margin:0">Dropbox 還沒有設定好（缺少 App key）。</p>'; return }
  b.innerHTML = on ? '<button id="dbOff">中斷連接 Dropbox</button>' : '<button class="btn" id="dbOn">連接 Dropbox</button><button id="dbCode">沒有自動跳回來？改用授權碼</button>';
  $('emC').innerHTML = on ? '' : '<br><button class="btn" id="dbOn2" style="margin-top:14px">連接 Dropbox</button>';
  const go = async () => { if (!navigator.onLine) { H.say('請先連上網路'); return } location.href = await authUrl(true) };
  if (!on) { $('dbOn').onclick = $('dbOn2').onclick = go;
    $('dbCode').onclick = async () => { const u = await authUrl(false), a = await H.ask('用授權碼連接', '按「確定」會打開 Dropbox。同意之後會看到一串授權碼，複製它，再回到這裡貼上。'); if (!a) return; window.open(u, '_blank');
      const c = await H.ask('貼上授權碼', '把 Dropbox 顯示的授權碼貼在這裡：', true); if (!c) return; try { await finish(c.trim(), false); location.reload() } catch (e) { H.say('授權碼不正確或過期了，請再試一次（' + e.message + '）') } } }
  else $('dbOff').onclick = async () => { if (!await H.ask('中斷連接 Dropbox？', '樂譜和標註會留在這台裝置，Dropbox 上的檔案也不會刪除，但不再同步。')) return; loop++; onSnap = null; call('auth/token/revoke').catch(() => {}); lsSet('dbx_r', null); access = null; C = null; clearTimeout(saveT); await H.set('dbx', null); await H.unlink(); location.reload() };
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
  addEventListener('DOMContentLoaded', () => { const b = $('upB'); if (!b) return; b.classList.remove('hide'); b.onclick = async () => {
    if (!navigator.onLine) { H && H.say('請先連上網路'); return } asked = true; b.disabled = true; b.textContent = '檢查中…'; let found = false;
    try { const r = await navigator.serviceWorker.getRegistration(); r.addEventListener('updatefound', () => { found = true; b.textContent = '下載新版本中…' }); await r.update(); await wait(1500); found = found || !!(r.installing || r.waiting) } catch (e) { H && H.say('檢查更新沒有成功，請稍後再試') }
    if (!found) { b.textContent = '已是最新版'; asked = false; setTimeout(() => { b.disabled = false; b.textContent = '檢查更新' }, 3000) } else setTimeout(() => location.reload(), 60000) } });
  let looked = Date.now(); document.addEventListener('visibilitychange', () => { if (!document.hidden && Date.now() - looked > 600000) { looked = Date.now(); navigator.serviceWorker.getRegistration().then(r => r && r.update()).catch(() => {}) } });
  if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
}
})();
