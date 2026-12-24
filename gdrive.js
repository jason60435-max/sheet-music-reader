/* Google Drive as the place where scores live.
   The app asks only for files it made itself (drive.file), kept in one folder:
     樂譜閱讀器/樂譜/曲名.pdf        the PDFs
     樂譜閱讀器/同步資料/<id>.json   one file per score or set list: { d: its record, p: { page: marks } }
   Files are recognised by appProperties, so people may rename or move them.
   Google gives a plain web page a pass that lasts about an hour; after that the person taps once to go on. */
(() => {
if (window.claude) return;
const KEY = (window.SCORE_CONFIG || {}).googleClientId || '';
const HOST = Object.assign({ acc: 'https://accounts.google.com', api: 'https://www.googleapis.com', oauth: 'https://oauth2.googleapis.com' }, window.SCORE_TEST_GOOGLE);
const API = HOST.api + '/drive/v3', UP = HOST.api + '/upload/drive/v3', SCOPE = 'https://www.googleapis.com/auth/drive.file', FOLDER = 'application/vnd.google-apps.folder';
const wait = ms => new Promise(r => setTimeout(r, ms)), copy = x => JSON.parse(JSON.stringify(x));
const lsGet = k => { try { return localStorage.getItem('sp_' + k) } catch (e) { return null } };
const lsSet = (k, v) => { try { v == null ? localStorage.removeItem('sp_' + k) : localStorage.setItem('sp_' + k, v) } catch (e) {} };
const fail = (code, message) => Object.assign(new Error(message || code), { code });
let H = null, C = null;
const home = () => location.origin + location.pathname.replace(/index\.html$/, '');

/* ---- the pass ---- */
const pass = () => { try { const t = JSON.parse(lsGet('gd_t') || 'null'); return t && t.end > Date.now() + 30000 ? t.a : null } catch (e) { return null } };
const drop = () => { lsSet('gd_t', null); H && H.draw(); if (H) H.show('要重新連線', 'Google 每隔一段時間要你再確認一次。按「重新連線 Google 雲端硬碟」就會繼續同步，標註都還在這台裝置。') };

/* ---- calls ---- */
async function call(method, url, o = {}) {
  for (let n = 0; ; n++) {
    const a = pass(); if (!a) throw fail('again', '要重新連線');
    const h = { Authorization: 'Bearer ' + a, ...o.headers }; let b = o.body; if (o.json) { h['Content-Type'] = 'application/json; charset=UTF-8'; b = JSON.stringify(o.json) }
    let r; try { r = await fetch(url, { method, headers: h, body: b }) } catch (e) { throw fail('offline', '連不上 Google 雲端硬碟') }
    if (r.ok) return o.raw ? r : r.status === 204 ? {} : r.json();
    const t = await r.text(); let j = {}; try { j = JSON.parse(t).error || {} } catch (e) {} const why = (j.errors && j.errors[0] && j.errors[0].reason) || j.status || '';
    if (r.status === 401) { drop(); throw fail('again', '要重新連線') }
    if ((r.status === 429 || r.status >= 500 || /rateLimit/i.test(why)) && n < 5) { await wait(Math.min(32, 2 ** n) * 1000 + Math.random() * 500); continue }
    throw fail(/storageQuota/i.test(why) ? 'quota_exceeded' : r.status === 404 || r.status === 410 ? 'not_found' : 'google', (j.message || 'HTTP ' + r.status) + (why ? ' ' + why : ''));
  }
}
/* Google lists the MD5 of every file; browsers have no call for it */
const MK = Array.from({ length: 64 }, (_, i) => Math.floor(Math.abs(Math.sin(i + 1)) * 4294967296) | 0), MR = [7, 12, 17, 22, 5, 9, 14, 20, 4, 11, 16, 23, 6, 10, 15, 21];
function md5(u) {
  const n = u.length, end = new Uint8Array(((n + 8 >> 6) + 1 << 6) - (n & ~63)), v = new DataView(end.buffer); end.set(u.subarray(n & ~63)); end[n & 63] = 128; v.setUint32(end.length - 8, n * 8 >>> 0, true); v.setUint32(end.length - 4, Math.floor(n / 536870912), true);
  let a = 0x67452301, b = 0xefcdab89 | 0, c = 0x98badcfe | 0, d = 0x10325476; const w = new Int32Array(16);
  const run = (x, len) => { const t = new DataView(x.buffer, x.byteOffset); for (let o = 0; o < len; o += 64) { for (let i = 0; i < 16; i++) w[i] = t.getInt32(o + i * 4, true); let A = a, B = b, C = c, D = d;
    for (let i = 0; i < 64; i++) { const q = i >> 4; let f, g; if (q === 0) { f = B & C | ~B & D; g = i } else if (q === 1) { f = D & B | ~D & C; g = 5 * i + 1 & 15 } else if (q === 2) { f = B ^ C ^ D; g = 3 * i + 5 & 15 } else { f = C ^ (B | ~D); g = 7 * i & 15 } f = f + A + MK[i] + w[g] | 0; const s = MR[q * 4 + (i & 3)]; A = D; D = C; C = B; B = B + (f << s | f >>> 32 - s) | 0 }
    a = a + A | 0; b = b + B | 0; c = c + C | 0; d = d + D | 0 } };
  run(u, n & ~63); run(end, end.length); const o = new DataView(new ArrayBuffer(16)); [a, b, c, d].forEach((x, i) => o.setInt32(i * 4, x, true)); return [...new Uint8Array(o.buffer)].map(x => x.toString(16).padStart(2, '0')).join('') }
const F = 'id,name,size,createdTime,md5Checksum,mimeType,trashed,appProperties', q = o => '?' + new URLSearchParams(o);
const meta = (m, blob) => { const f = new FormData(); f.append('metadata', new Blob([JSON.stringify(m)], { type: 'application/json' })); f.append('file', blob); return f };

/* ---- what the app has in Drive: a copy on the device, kept up to date from the list of changes ---- */
let saveT = 0; const keep = () => { clearTimeout(saveT); saveT = setTimeout(() => C && H.set('gd', C), 800) };
const uni = (a, b) => { const x = JSON.parse(a || '[]'), k = new Set(x.map(i => JSON.stringify(i))); return JSON.stringify(x.concat(JSON.parse(b || '[]').filter(i => !k.has(JSON.stringify(i))))) };
/* h = the versions a page's marks were built on, newest first */
const line = (...x) => [...new Set(x.flatMap(b => [b.mt, ...(b.h || [])]))].sort((a, b) => b - a).slice(0, 20);
const both = (old, neu) => ({ ...neu, s: uni(old.s, neu.s), p: uni(old.p, neu.p), n: uni(old.n, neu.n) });
/* Drive cannot refuse a write that is based on an old copy, so two devices may overwrite each other. Every device therefore checks what came back against what it had, and puts back whatever got lost.
   own[page] = time of a page written here that has not been seen coming back yet */
function merge(mine, got) {
  if (!mine) return { v: got, fix: false }; const v = { d: got.d, p: { ...got.p } }, own = mine.own || {}, left = {}; let fix = false;
  /* the tags of all scores: am[score] = "[time, …]", the newest of each wins */
  if (got.d.k === 't' && mine.d.k === 't') { const am = { ...got.d.am }, at = x => { try { return JSON.parse(x)[0] || 0 } catch (e) { return 0 } }; for (const k in mine.d.am) if (at(mine.d.am[k]) > at(am[k])) { am[k] = mine.d.am[k]; fix = true } return { v: { d: { ...got.d, am }, p: {} }, fix } }
  if (mine.d.del && !got.d.del) return { v: mine, fix: true }; if (got.d.del) return { v: { d: got.d, p: {} }, fix: false };
  if (mine.ownD && (mine.d.mt || 0) > (got.d.mt || 0)) { v.d = { ...mine.d }; fix = true }
  for (const p in mine.p) { const m = mine.p[p], g = got.p[p]; if (g && g.mt === m.mt) continue; if (!own[p]) { if (!g || m.mt > g.mt) { v.p[p] = m; fix = true } continue }
    if (!g) { v.p[p] = m; left[p] = own[p]; fix = true } else if (!(g.h || []).includes(m.mt) && !(m.h || []).includes(g.mt)) { const [a, b] = m.mt > g.mt ? [g, m] : [m, g]; v.p[p] = { ...both(a, b), mt: Date.now(), h: line(m, g) }; left[p] = v.p[p].mt; fix = true } else if (m.mt > g.mt) { v.p[p] = m; left[p] = own[p]; fix = true } }
  v.d = { ...v.d, am: Object.fromEntries(Object.entries(v.p).map(([p, b]) => [p, b.mt])) }; if (v.d.k !== 's') delete v.d.am; v.own = left; return { v, fix };
}
const body = v => new Blob([JSON.stringify({ d: v.d, p: v.p })], { type: 'application/json' });
async function readDoc(id, f) { const got = await call('GET', `${API}/files/${f.id}${q({ alt: 'media' })}`), m = merge(C.docs[id], got); C.docs[id] = m.v; C.files[id] = { id: f.id, md5: f.md5Checksum, at: f.createdTime }; if (m.fix) await write(id, true); keep() }
async function dir(name) { if (C.dirs[name]) return C.dirs[name]; const parent = name === 'root' ? null : await dir('root'); const r = await call('POST', `${API}/files${q({ fields: 'id' })}`, { json: { name: { root: '樂譜閱讀器', pdf: '樂譜', data: '同步資料（請勿更動）', back: '原檔備份' }[name], mimeType: FOLDER, appProperties: { sr: 'dir', dir: name }, ...(parent ? { parents: [parent] } : {}) } }); keep(); return C.dirs[name] = r.id }
/* make sure the copy here is the newest before changing it */
async function latest(id) { const f = C.files[id]; if (!f) return; let m; try { m = await call('GET', `${API}/files/${f.id}${q({ fields: 'id,md5Checksum,createdTime,trashed' })}`) } catch (e) { if (e.code !== 'not_found') throw e; m = { trashed: true } } if (m.trashed) { delete C.files[id]; return } if (m.md5Checksum !== f.md5) await readDoc(id, m) }
async function write(id, fresh) { if (!fresh) await latest(id); const v = C.docs[id], f = C.files[id], n = JSON.stringify(v); let r;
  if (f) r = await call('PATCH', `${UP}/files/${f.id}${q({ uploadType: 'media', fields: 'id,md5Checksum,createdTime' })}`, { body: body(v) });
  else r = await call('POST', `${UP}/files${q({ uploadType: 'multipart', fields: 'id,md5Checksum,createdTime' })}`, { body: meta({ name: id + '.json', mimeType: 'application/json', parents: [await dir('data')], appProperties: { sr: 'doc', doc: id } }, body(v)) });
  C.files[id] = { id: r.id, md5: r.md5Checksum, at: r.createdTime }; keep(); return n }
async function take(f, need) { const a = f.appProperties || {};
  if (a.sr === 'dir') { if (f.trashed) { if (C.dirs[a.dir] === f.id) delete C.dirs[a.dir] } else C.dirs[a.dir] = C.dirs[a.dir] || f.id; return false }
  if (a.sr === 'pdf') { const had = JSON.stringify(C.pdfs[f.id]); if (f.trashed) delete C.pdfs[f.id]; else C.pdfs[f.id] = { name: f.name.replace(/\.pdf$/i, '').normalize('NFC'), dir: '', size: +f.size, at: Date.parse(f.createdTime), hash: f.md5Checksum || '' }; return had !== JSON.stringify(C.pdfs[f.id]) }
  if (a.sr === 'bak') { const had = !!C.pdfs[f.id]; delete C.pdfs[f.id]; return had }
  if (a.sr !== 'doc') return false; const k = C.files[a.doc];
  if (f.trashed) { if (k && k.id === f.id) { delete C.files[a.doc]; delete C.docs[a.doc]; return true } return false }
  if (k && k.id !== f.id) need.push([a.doc, f, 'twin']); else if (!k || k.md5 !== f.md5Checksum) need.push([a.doc, f]); else if (C.docs[a.doc]) { C.docs[a.doc].own = {}; delete C.docs[a.doc].ownD } return false }
async function refresh() {
  let ch = false; const need = [], seen = new Set();
  if (C.page) try { let page = C.page; for (;;) { const r = await call('GET', `${API}/changes${q({ pageToken: page, spaces: 'drive', pageSize: 1000, fields: `nextPageToken,newStartPageToken,changes(fileId,removed,file(${F}))` })}`);
    for (const c of r.changes || []) { if (c.removed || !c.file) { if (C.pdfs[c.fileId]) { delete C.pdfs[c.fileId]; ch = true } for (const id in C.files) if (C.files[id].id === c.fileId) { delete C.files[id]; delete C.docs[id]; ch = true } } else if (await take(c.file, need)) ch = true }
    if (r.newStartPageToken) { C.page = r.newStartPageToken; break } page = r.nextPageToken } } catch (e) { if (e.code !== 'not_found') throw e; C.page = '' }
  if (!C.page) { const start = (await call('GET', `${API}/changes/startPageToken`)).startPageToken; let page = ''; do { const r = await call('GET', `${API}/files${q({ q: 'trashed=false', spaces: 'drive', pageSize: 1000, orderBy: 'createdTime', fields: `nextPageToken,files(${F})`, ...(page ? { pageToken: page } : {}) })}`); for (const f of r.files) { seen.add(f.id); if (await take(f, need)) ch = true } page = r.nextPageToken } while (page);
    for (const id in C.files) if (!seen.has(C.files[id].id)) { delete C.files[id]; delete C.docs[id]; ch = true } for (const id in C.pdfs) if (!seen.has(id)) { delete C.pdfs[id]; ch = true } C.page = start }
  const last = new Map(); for (const [id, f, twin] of need) last.set(twin ? id + f.id : id, [id, f, twin]); const jobs = [...last.values()], one = jobs.filter(j => !j[2]), twins = jobs.filter(j => j[2]);
  await Promise.all([0, 1, 2, 3].map(async () => { while (one.length) { const [id, f] = one.shift(); try { await readDoc(id, f); ch = true } catch (e) { if (e.code !== 'not_found') throw e } } }));
  /* two devices made the record at the same moment: fold both into the older one */
  for (const [id, f] of twins) { const k = C.files[id]; if (k && k.id === f.id) continue; const got = await call('GET', `${API}/files/${f.id}${q({ alt: 'media' })}`).catch(e => { if (e.code !== 'not_found') throw e }); if (!got) continue; const old = k && (k.at < f.createdTime || k.at === f.createdTime && k.id < f.id) ? k.id : f.id, bad = k ? (old === k.id ? f.id : k.id) : null;
    const mine = C.docs[id]; if (mine) mine.own = Object.fromEntries(Object.keys(mine.p).map(p => [p, mine.p[p].mt])); C.docs[id] = merge(mine, got).v; if (old === f.id) C.files[id] = { id: f.id, md5: '', at: f.createdTime }; await write(id, true); if (bad) await call('PATCH', `${API}/files/${bad}`, { json: { trashed: true } }).catch(() => {}); ch = true }
  keep(); return ch;
}

/* ---- the store ---- */
let onSnap = null, loop = 0; const wake = [], nap = ms => Promise.race([wait(ms), new Promise(r => wake.push(r))]);
const emit = () => onSnap && onSnap({ metadata: { fromCache: false }, docs: Object.entries(C.docs).map(([id, v]) => ({ id, data: () => v.d })) });
async function watch(me) { let first = true, slow = 0; while (me === loop) try {
    if (!pass()) { drop(); await nap(3600000); continue }
    const ch = await refresh(); if (me !== loop) return; if (ch || first) { first = false; emit() } slow = 0;
    if (document.hidden) await new Promise(r => wake.push(r)); else await nap(20000) } catch (e) { if (e.code === 'again') { await nap(3600000); continue } console.warn('drive', e); slow = Math.min(120, slow ? slow * 2 : 5); await nap(slow * 1000) } }
const poke = () => { if (!document.hidden) wake.splice(0).forEach(f => f()) };
document.addEventListener('visibilitychange', poke); addEventListener('online', poke); addEventListener('focus', poke);
const page = (id, p) => ({
  async get() { const b = C.docs[id] && C.docs[id].p[p]; if (!b) return { exists: false }; C.seen[id + '/' + p] = b.mt; keep(); return { exists: true, data: () => copy(b) } },
  /* kept here until the record itself is written, which follows at once */
  async set(b) { await latest(id); const v = C.docs[id], k = id + '/' + p, was = v.p[p]; let merged = false; if (was && was.mt !== C.seen[k]) { const u = both(was, b); merged = u.s !== b.s || u.p !== b.p || u.n !== b.n; b = u } v.p[p] = { ...copy(b), h: was ? line(was) : [] }; (v.own = v.own || {})[p] = b.mt; C.seen[k] = b.mt; return { merged } },
  async delete() { if (C.docs[id]) delete C.docs[id].p[p] } });
const doc = id => ({
  async set(d) { const was = C.docs[id]; C.docs[id] = { d: copy(d), p: d.del || !was ? {} : was.p, ownD: 1, own: {} }; await write(id, true) },
  async update(d) { const v = C.docs[id]; if (!v) throw fail('not_found', id); if (!d.am || v.d.k === 't') await latest(id); const c = C.docs[id]; c.d = { ...c.d, ...copy(d), am: { ...c.d.am, ...d.am } }; if (!d.am) c.ownD = 1; await write(id, true) },
  collection: () => ({ doc: p => page(id, p) }) });
let use = null, useAt = 0;
(window.SCORE_PROVIDERS = window.SCORE_PROVIDERS || {}).gdrive = {
  hash: async b => md5(new Uint8Array(b)),
  id: 'gdrive', name: 'Google 雲端硬碟', ready: !!KEY, cap: 150, trash: '「垃圾桶」',
  db: { collection: () => ({ doc, onSnapshot(cb) { onSnap = cb; watch(++loop) } }) },
  as: {
    async upload(blob, title) { if (!title) throw fail('google', '沒有檔名'); const name = title.replace(/[\\/\u0000-\u001f]/g, '_').slice(0, 150) + '.pdf';
      const r = await call('POST', `${UP}/files${q({ uploadType: 'resumable', fields: F })}`, { raw: true, json: { name, mimeType: 'application/pdf', parents: [await dir('pdf')], appProperties: { sr: 'pdf' } }, headers: { 'X-Upload-Content-Type': 'application/pdf', 'X-Upload-Content-Length': String(blob.size) } });
      const at = r.headers.get('Location'); if (!at) throw fail('google', '沒有拿到上傳位置'); let u; try { u = await fetch(at, { method: 'PUT', body: blob }) } catch (e) { throw fail('offline', '上傳中斷了') } if (!u.ok) throw fail('google', '上傳失敗 HTTP ' + u.status); const f = await u.json(); await take(f, []); keep(); return { id: f.id } },
    fetch: id => call('GET', `${API}/files/${id}${q({ alt: 'media' })}`, { raw: true }),
    async backup(id) { let m; try { m = await call('GET', `${API}/files/${id}${q({ fields: 'id,parents' })}`) } catch (e) { if (e.code !== 'not_found') throw e; return } const to = await dir('back'), from = (m.parents || []).filter(p => p !== to); await call('PATCH', `${API}/files/${id}${q({ addParents: to, ...(from.length ? { removeParents: from.join(',') } : {}), fields: 'id' })}`, { json: { appProperties: { sr: 'bak' } } }); delete C.pdfs[id]; keep() },
    async delete(id) { await call('PATCH', `${API}/files/${id}`, { json: { trashed: true } }).catch(e => { if (e.code !== 'not_found') throw e }); delete C.pdfs[id]; keep() },
    async list() { if (pass() && Date.now() - useAt > 60000) try { const s = (await call('GET', `${API}/about${q({ fields: 'storageQuota' })}`)).storageQuota || {}; use = { bytes: +s.usage || 0, maxBytes: +s.limit || 0 }; useAt = Date.now() } catch (e) {} return { assets: Object.entries(C.pdfs).map(([id, f]) => ({ id, sizeBytes: f.size })), usage: use } } },
  pdfs: () => Object.entries(C.pdfs).map(([id, f]) => ({ id, ...f })),
  linked: () => !!lsGet('gd_on'), again: () => !pass(),
  async connect() { const s = 'g.' + Array.from(crypto.getRandomValues(new Uint8Array(12)), b => b.toString(16).padStart(2, '0')).join(''), hint = lsGet('gd_on'); lsSet('gd_s', s); location.href = HOST.acc + '/o/oauth2/v2/auth' + q({ client_id: KEY, redirect_uri: home(), response_type: 'token', scope: SCOPE, state: s, ...(hint && hint !== '1' ? { login_hint: hint } : {}) }) },
  async callback(a) { const s = lsGet('gd_s'); lsSet('gd_s', null); if (a.has('error')) { if (a.get('error') === 'access_denied') return false; throw fail('auth', a.get('error')) } if (!s || a.get('state') !== s || !a.get('access_token')) throw fail('auth', '請再按一次連接'); if (a.get('scope') && !a.get('scope').includes(SCOPE)) throw fail('auth', '需要同意讓 App 存取它自己建立的檔案');
    lsSet('gd_t', JSON.stringify({ a: a.get('access_token'), end: Date.now() + (+a.get('expires_in') || 3600) * 1000 })); const was = lsGet('gd_on'); let me = '';
    try { me = (await call('GET', `${API}/about${q({ fields: 'user(emailAddress)' })}`)).user.emailAddress } catch (e) {} if (was && was !== '1' && me && me !== was) { lsSet('gd_t', null); throw fail('auth', '這次登入的是 ' + me + '，原本連接的是 ' + was + '。要換帳號，請先中斷連接') } lsSet('gd_on', me || was || '1'); return true },
  async open(h) { H = h; C = Object.assign({ page: '', files: {}, docs: {}, pdfs: {}, dirs: {}, seen: {} }, await h.get('gd')); if (C.ver !== 2) { C.ver = 2; C.page = '' } },
  async close(h) { H = null; loop++; onSnap = null; const a = pass(); if (a) fetch(HOST.oauth + '/revoke' + q({ token: a }), { method: 'POST', mode: 'no-cors' }).catch(() => {}); C = null; clearTimeout(saveT); lsSet('gd_t', null); lsSet('gd_on', null); await h.set('gd', null) } };
})();
