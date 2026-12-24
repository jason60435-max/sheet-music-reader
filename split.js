/* Notes written in other score readers: telling them apart from the score in an exported PDF, and turning them into marks of this app.
   Most apps on an iPad lay the notes of a page over the score as one transparent picture; others write ordinary PDF annotations.
   split()  gives the score without them, and a second PDF that holds nothing but the notes
   trace()  turns a picture of those notes into outlines, one item for every word or stroke */
(() => {
const REG = new Uint8Array(256).fill(1); for (const c of '\0\t\n\f\r ()<>[]{}/%') REG[c.charCodeAt(0)] = 0;
const WS = c => c === 32 || c === 10 || c === 13 || c === 9 || c === 12 || c === 0;
const PATH = new Set(['f', 'F', 'f*', 'S', 's', 'B', 'B*', 'b', 'b*']), TEXT = new Set(['Tj', 'TJ', "'", '"']), OTHER = new Set(['sh', 'EI']);
/* the operators of a page, each with where it starts and ends */
function scan(t) {
  const out = [], n = t.length; let i = 0, s = -1, nm = '';
  while (i < n) {
    const c = t.charCodeAt(i);
    if (WS(c)) { i++; continue }
    if (c === 37) { while (i < n && t.charCodeAt(i) !== 10 && t.charCodeAt(i) !== 13) i++; continue }
    if (s < 0) s = i;
    if (c === 40) { let d = 0; for (; i < n; i++) { const x = t.charCodeAt(i); if (x === 92) i++; else if (x === 40) d++; else if (x === 41 && !--d) { i++; break } } continue }
    if (c === 60) { if (t.charCodeAt(i + 1) === 60) i += 2; else { i = t.indexOf('>', i) + 1; if (!i) return null } continue }
    if (c === 62) { i += 2; continue }
    if (c === 47) { let j = i + 1; while (j < n && REG[t.charCodeAt(j) & 255]) j++; nm = t.slice(i + 1, j); i = j; continue }
    if (!REG[c & 255]) { i++; continue }
    let j = i + 1; while (j < n && REG[t.charCodeAt(j) & 255]) j++; let w = t.slice(i, j); i = j;
    if (c >= 48 && c <= 57 || c === 43 || c === 45 || c === 46 || w === 'true' || w === 'false' || w === 'null') continue;
    if (w === 'BI') { const re = /\sID\s/g; re.lastIndex = i; const a = re.exec(t); if (!a) return null; const e = /\sEI(?=[\s]|$)/g; e.lastIndex = re.lastIndex; if (!e.exec(t)) return null; i = e.lastIndex; w = 'EI' }
    out.push({ o: w, s, e: i, nm }); s = -1;
  }
  return out;
}
const paints = o => PATH.has(o) || TEXT.has(o) || OTHER.has(o);
const MARK = new Set(['/FreeText', '/Ink', '/Highlight', '/Underline', '/StrikeOut', '/Squiggly', '/Line', '/Square', '/Circle', '/Polygon', '/PolyLine', '/Stamp', '/Caret']);
const l1 = u => { let s = ''; for (let i = 0; i < u.length; i += 32768) s += String.fromCharCode.apply(null, u.subarray(i, i + 32768)); return s };
const bytes = s => { const u = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) u[i] = s.charCodeAt(i); return u };

/* looks through every page. only: stop after having found out whether there is anything */
async function find(L, D, step) {
  const N = x => L.PDFName.of(x), pages = D.getPages(), out = [], seen = new Map(), kinds = new Map();
  const text = c => { const st = c instanceof L.PDFArray ? Array.from({ length: c.size() }, (_, i) => c.lookup(i)) : c ? [c] : []; let t = ''; for (const x of st) { if (x instanceof L.PDFRawStream) t += l1(L.decodePDFRawStream(x).decode()) + '\n'; else if (x && x.getUnencodedContents) t += l1(x.getUnencodedContents()) + '\n' } return t };
  /* a picture that covers all of its frame, such as a QR code or a scanned page, is not a layer of notes */
  const full = m => { try { const u = L.decodePDFRawStream(m).decode(), st = Math.max(1, Math.floor(u.length / 4000)); let n = 0, k = 0; for (let i = 0; i < u.length; i += st) { k++; if (u[i] > 200) n++ } return n > k * .8 } catch (e) { return true } };
  /* 1 = a transparent picture, or a form with nothing else in it; 0 = part of the score */
  const kind = (v, deep) => { if (!v || !v.dict) return 0; const t = String(v.dict.lookup(N('Subtype'))); if (t === '/Image') { const m = v.dict.lookup(N('SMask')); return m instanceof L.PDFRawStream && !full(m) ? 1 : 0 } if (t !== '/Form' || deep > 2) return 0;
    if (v.contents && v.contents.length > 4096) return 0; let ops; try { ops = scan(text(v)) } catch (e) { return 0 } if (!ops) return 0; const r = v.dict.lookup(N('Resources')), xo = r && r.lookup && r.lookup(N('XObject')); let any = 0;
    for (const o of ops) { if (paints(o.o)) return 0; if (o.o === 'Do') { if (!(xo instanceof L.PDFDict) || !kind(xo.lookup(N(o.nm)), deep + 1)) return 0; any = 1 } } return any };
  for (let i = 0; i < pages.length; i++) {
    if (i % 8 === 7) { step && step(i + 1, pages.length); await new Promise(r => setTimeout(r, 0)) }
    const node = pages[i].node, p = { i, ops: null, t: '', hit: [], refs: [], ann: [], hl: [] }; out.push(p);
    const an = node.lookup(N('Annots')); if (an instanceof L.PDFArray) for (let k = 0; k < an.size(); k++) { const a = an.lookup(k); if (!(a instanceof L.PDFDict)) continue; const st = String(a.lookup(N('Subtype'))), f = a.lookup(N('F')); if (MARK.has(st) && !(f && f.asNumber && f.asNumber() & 2)) (st === '/Highlight' ? p.hl : p.ann).push(k) }
    const res = node.Resources(), xo = res && res.lookup(N('XObject')); if (!(xo instanceof L.PDFDict)) continue;
    const kn = new Map(); let any = false; for (const k of xo.keys()) { const r = String(xo.get(k)); if (!kinds.has(r)) kinds.set(r, kind(xo.lookup(k), 0)); kn.set(String(k), [r, kinds.get(r), xo.get(k)]); any = any || kinds.get(r) } if (!any) continue;
    let t, ops; try { t = text(node.Contents()); ops = scan(t) } catch (e) { continue } if (!ops) continue;
    let hit = [], under = 0, M = [1, 0, 0, 1, 0, 0]; const st = [], pos = new Map(); ops.forEach((o, k) => { if (o.o === 'q') st.push(M); else if (o.o === 'Q') M = st.pop() || M; else if (o.o === 'cm') { const b = t.slice(o.s, o.e).trim().split(/\s+/).map(Number); M = [b[0] * M[0] + b[1] * M[2], b[0] * M[1] + b[1] * M[3], b[2] * M[0] + b[3] * M[2], b[2] * M[1] + b[3] * M[3], b[4] * M[0] + b[5] * M[2] + M[4], b[4] * M[1] + b[5] * M[3] + M[5]] }
      if (o.o === 'Do') { const x = kn.get(String(N(o.nm))); if (x && x[1]) { hit.push(k); pos.set(k, M.map(v => Math.round(v)).join()); return } } else if (!paints(o.o)) return; hit = []; under++ });
    if (under && hit.length) { p.t = t; p.ops = ops; p.hit = hit; p.refs = hit.map(k => kn.get(String(N(ops[k].nm)))[0] + '@' + pos.get(k)); for (const r of new Set(p.refs)) seen.set(r, (seen.get(r) || 0) + 1) }
  }
  /* the same picture at the same place on several pages is a watermark or a logo, not something written */
  for (const p of out) if (p.hit.length) { const ok = p.refs.map(r => seen.get(r) < 2); p.hit = p.hit.filter((_, k) => ok[k]) }
  return out.filter(p => p.hit.length || p.ann.length || p.hl.length);
}

/* takes the notes out. D is changed into the clean score */
async function split(L, D, found, step) {
  const N = x => L.PDFName.of(x), C = D.context, pages = D.getPages(), notes = await L.PDFDocument.create({ updateMetadata: false }), map = [], gone = new Map();
  const make = async (p, contents, xo, ann) => { const node = pages[p.i].node, keep = ['Contents', 'Resources', 'Annots'].map(k => [N(k), node.get(N(k))]), res = node.Resources();
    node.set(N('Contents'), C.register(C.flateStream(bytes(contents)))); const tmp = node.get(N('Contents')); if (res) { const r = res.clone(C); r.set(N('XObject'), xo); r.delete(N('Font')); node.set(N('Resources'), r) } if (ann.length) { const src = node.lookup(N('Annots')), a = C.obj([]); for (const k of ann) { const d = src.lookup(k).clone(C); for (const x of ['P', 'Popup', 'Parent', 'IRT']) d.delete(N(x)); a.push(d) } node.set(N('Annots'), a) } else node.delete(N('Annots'));
    const [pg] = await notes.copyPages(D, [p.i]); notes.addPage(pg); C.delete(tmp); for (const [k, v] of keep) v === undefined ? node.delete(k) : node.set(k, v) };
  for (const p of found) {
    step && step(p.i + 1, pages.length); await new Promise(r => setTimeout(r, 0));
    const node = pages[p.i].node, xo = C.obj({}); for (const k of p.hit) xo.set(N(p.ops[k].nm), node.Resources().lookup(N('XObject')).get(N(p.ops[k].nm)));
    if (p.hit.length || p.ann.length) { let t = ''; if (p.hit.length) { const h = new Set(p.hit); let at = 0; p.ops.forEach((o, k) => { const kill = o.o === 'Do' ? !h.has(k) : paints(o.o); if (!kill) return; t += p.t.slice(at, o.s) + (PATH.has(o.o) ? 'n' : ''); at = o.e }); t += p.t.slice(at) } await make(p, t, xo, p.ann); map.push({ n: p.i + 1, h: 0 }) }
    if (p.hl.length) { await make(p, '', C.obj({}), p.hl); map.push({ n: p.i + 1, h: 1 }) }
    if (p.hit.length) { let t = '', at = 0; for (const k of p.hit) { t += p.t.slice(at, p.ops[k].s) + ' '; at = p.ops[k].e } t += p.t.slice(at);
      const old = node.get(N('Contents')); for (const r of old instanceof L.PDFRef ? [old, ...(node.lookup(N('Contents')) instanceof L.PDFArray ? node.lookup(N('Contents')).asArray() : [])] : old instanceof L.PDFArray ? old.asArray() : []) if (r instanceof L.PDFRef) gone.set(String(r), r);
      node.set(N('Contents'), C.register(C.flateStream(bytes(t)))); const res = node.Resources().clone(C), src = res.lookup(N('XObject')), nx = C.obj({}), dead = new Set(p.hit.map(k => String(N(p.ops[k].nm)))), used = new Set(p.ops.filter((o, k) => o.o === 'Do' && !p.hit.includes(k)).map(o => String(N(o.nm))));
      for (const k of src.keys()) { if (dead.has(String(k)) && !used.has(String(k))) { const r = src.get(k); if (r instanceof L.PDFRef) { gone.set(String(r), r); const m = src.lookup(k).dict.get(N('SMask')); if (m instanceof L.PDFRef) gone.set(String(m), m) } } else nx.set(k, src.get(k)) } res.set(N('XObject'), nx); node.set(N('Resources'), res) }
    if (p.ann.length || p.hl.length) { const an = node.lookup(N('Annots')), out = new Set([...p.ann, ...p.hl]), keep = C.obj([]); for (let k = 0; k < an.size(); k++) { const a = an.lookup(k), par = a instanceof L.PDFDict && String(a.lookup(N('Subtype'))) === '/Popup' ? a.get(N('Parent')) : null; if (out.has(k)) { const r = an.get(k); if (r instanceof L.PDFRef) gone.set(String(r), r); continue } if (par && [...out].some(x => String(an.get(x)) === String(par))) continue; keep.push(an.get(k)) } keep.size() ? node.set(N('Annots'), keep) : node.delete(N('Annots')) }
  }
  /* what no other page still uses leaves the file as well, or the notes would stay inside it unseen */
  const live = new Set(), mark = v => { if (v instanceof L.PDFRef) live.add(String(v)) };
  for (const g of pages) { const c = g.node.get(N('Contents')); mark(c); const cl = g.node.Contents(); if (cl instanceof L.PDFArray) cl.asArray().forEach(mark); const r = g.node.Resources(), x = r && r.lookup(N('XObject')); if (x instanceof L.PDFDict) for (const k of x.keys()) { mark(x.get(k)); const d = x.lookup(k); if (d && d.dict) mark(d.dict.get(N('SMask'))) } }
  for (const [k, r] of gone) if (!live.has(k)) C.delete(r);
  return { map, notes: await notes.save() };
}

/* ---- from picture to outlines ---- */
const K = 12000, hex = c => '#' + c.map(v => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join('');
const TO = [null, [[3, 0]], [[0, 1]], [[3, 1]], [[1, 2]], [[3, 0], [1, 2]], [[0, 2]], [[3, 2]], [[2, 3]], [[2, 0]], [[0, 1], [2, 3]], [[2, 1]], [[1, 3]], [[1, 0]], [[0, 3]]];
/* closed outlines of the area where at(x, y) >= lv; the ink lies on the left hand */
function contours(at, x0, y0, x1, y1, lv) {
  const w = x1 - x0 + 3, next = new Map(), X0 = x0 - 1, Y0 = y0 - 1, id = (x, y, e) => e === 0 ? 2 * (y * w + x) : e === 1 ? 2 * (y * w + x + 1) + 1 : e === 2 ? 2 * ((y + 1) * w + x) : 2 * (y * w + x) + 1;
  for (let y = 0; y <= y1 - Y0; y++) { let a = at(X0, Y0 + y) >= lv, d = at(X0, Y0 + y + 1) >= lv; for (let x = 0; x <= x1 - X0; x++) { const b = at(X0 + x + 1, Y0 + y) >= lv, c = at(X0 + x + 1, Y0 + y + 1) >= lv, k = (a ? 1 : 0) | (b ? 2 : 0) | (c ? 4 : 0) | (d ? 8 : 0); if (k && k < 15) for (const [f, t] of TO[k]) next.set(id(x, y, f), id(x, y, t)); a = b; d = c } }
  const out = [], pt = e => { const v = e & 1, q = e >> 1, x = X0 + q % w, y = Y0 + Math.floor(q / w), a = at(x, y), b = v ? at(x, y + 1) : at(x + 1, y), t = a === b ? .5 : (lv - .5 - a) / (b - a), u = Math.max(0, Math.min(1, t)); return v ? [x + .5, y + u + .5] : [x + u + .5, y + .5] };
  for (const s of next.keys()) { if (!next.has(s)) continue; const p = []; let e = s; while (next.has(e)) { const n = next.get(e); next.delete(e); p.push(pt(e)); e = n } if (p.length > 2) out.push(p) }
  return out;
}
function thin(p, tol) {
  const n = p.length; if (n < 8) return p; let far = 0, best = -1; for (let i = 1; i < n; i++) { const d = (p[i][0] - p[0][0]) ** 2 + (p[i][1] - p[0][1]) ** 2; if (d > best) { best = d; far = i } }
  const q = p.concat([p[0]]), keep = new Uint8Array(n + 1), st = [[0, far], [far, n]]; keep[0] = keep[far] = keep[n] = 1; const t2 = tol * tol;
  while (st.length) { const [a, b] = st.pop(); if (b - a < 2) continue; const [ax, ay] = q[a], dx = q[b][0] - ax, dy = q[b][1] - ay, l = dx * dx + dy * dy; let m = -1, md = t2; for (let i = a + 1; i < b; i++) { let u = l ? ((q[i][0] - ax) * dx + (q[i][1] - ay) * dy) / l : 0; u = u < 0 ? 0 : u > 1 ? 1 : u; const d = (ax + u * dx - q[i][0]) ** 2 + (ay + u * dy - q[i][1]) ** 2; if (d > md) { md = d; m = i } } if (m > 0) { keep[m] = 1; st.push([a, m], [m, b]) } }
  return p.filter((_, i) => keep[i]);
}
const area = p => { let s = 0; for (let i = 0, j = p.length - 1; i < p.length; j = i++) s += p[j][0] * p[i][1] - p[i][0] * p[j][1]; return Math.abs(s) / 2 };
/* outlines (in page widths) to one item: middle, size, and whole-number steps inside it */
function item(cs, c, a) {
  let x0 = 9e9, y0 = 9e9, x1 = -9e9, y1 = -9e9; for (const p of cs) for (const [x, y] of p) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y) }
  const x = Math.round((x0 + x1) * 5e4) / 1e5, y = Math.round((y0 + y1) * 5e4) / 1e5, u = Math.max(1, Math.round(Math.max(x1 - x0, y1 - y0) * K));
  const d = cs.map(p => { let a = 0, b = 0; const r = []; for (const [px, py] of p) { const X = Math.round((px - x) * K), Y = Math.round((py - y) * K); if (r.length && X === a && Y === b) continue; r.push(X - a, Y - b); a = X; b = Y } return r }).filter(r => r.length > 4);
  return { t: 'v', x, y, z: u / K, u, c, ...(a < 1 ? { a } : {}), d };
}
function trace(img, hl) {
  const { data: q, width: W, height: H } = img, lab = new Int32Array(W * H), parts = [], pal = [], A = 24, stack = []; let nl = 0;
  for (let s = 0; s < W * H; s++) {
    if (lab[s] || q[s * 4 + 3] <= A) continue; const px = [], tmp = ++nl; lab[s] = tmp; stack.push(s); let top = 0;
    while (stack.length) { const i = stack.pop(), x = i % W, y = (i - x) / W; px.push(i); if (q[i * 4 + 3] > top) top = q[i * 4 + 3]; for (let dy = -1; dy < 2; dy++) for (let dx = -1; dx < 2; dx++) { const X = x + dx, Y = y + dy; if (X < 0 || Y < 0 || X >= W || Y >= H) continue; const j = Y * W + X; if (!lab[j] && q[j * 4 + 3] > A) { lab[j] = tmp; stack.push(j) } } }
    if (px.length < 9 || top < 40) continue;
    /* the inside of a stroke tells its colour and how transparent it is; its soft edge does not */
    const solid = i => { const x = i % W, y = (i - x) / W, v = q[i * 4 + 3] * 1.06 + 2; for (let dy = -1; dy < 2; dy++) for (let dx = -1; dx < 2; dx++) { const X = x + dx, Y = y + dy; if (X >= 0 && Y >= 0 && X < W && Y < H && q[(Y * W + X) * 4 + 3] > v) return false } return true };
    const core = px.filter(solid), isCore = new Set(core), bins = new Map(), far = (m, r, g, b, a) => Math.hypot(m[0] - r, m[1] - g, m[2] - b, (m[3] - a) * .9);
    for (const i of core) { const r = q[i * 4], g = q[i * 4 + 1], b = q[i * 4 + 2], a = q[i * 4 + 3], k = r >> 4 << 12 | g >> 4 << 8 | b >> 4 << 4 | a >> 4, v = bins.get(k) || [0, 0, 0, 0, 0]; v[0]++; v[1] += r; v[2] += g; v[3] += b; v[4] += a; bins.set(k, v) }
    const cen = []; for (const v of [...bins.values()].sort((a, b) => b[0] - a[0])) { const m = [1, 2, 3, 4].map(i => v[i] / v[0]); let c = null, bd = 75; for (const k of cen) { const d = far(k.m, ...m); if (d < bd) { bd = d; c = k } } if (c) { c.n += v[0]; for (let i = 0; i < 4; i++) c.s[i] += v[i + 1] } else if (cen.length < 8) cen.push({ m, n: v[0], s: v.slice(1) }) }
    const min = Math.max(14, core.length * .015); let cs = cen.filter((c, i) => !i || c.n >= min);
    cs = cs.map(c => { const m = c.s.map(v => v / c.n); let e = pal.find(e => far(e, ...m) < 36); if (!e) pal.push(e = m); return e }); cs = [...new Set(cs)];
    const ids = cs.map(() => ++nl), box = cs.map(() => [9e9, 9e9, -1, -1]), hs = cs.map(() => new Uint32Array(256));
    for (const i of px) { let k = 0; if (cs.length > 1) { let bd = 1e9; const r = q[i * 4], g = q[i * 4 + 1], b = q[i * 4 + 2]; for (let j = 0; j < cs.length; j++) { const d = (cs[j][0] - r) ** 2 + (cs[j][1] - g) ** 2 + (cs[j][2] - b) ** 2 + Math.max(0, q[i * 4 + 3] - cs[j][3]) ** 2; if (d < bd) { bd = d; k = j } } }
      lab[i] = ids[k]; const x = i % W, y = (i - x) / W, B = box[k]; if (x < B[0]) B[0] = x; if (x > B[2]) B[2] = x; if (y < B[1]) B[1] = y; if (y > B[3]) B[3] = y; if (isCore.has(i)) hs[k][q[i * 4 + 3]]++ }
    cs.forEach((c, k) => { const B = box[k]; if (B[2] < 0) return; let sum = 0, m = 0; for (const v of hs[k]) sum += v; if (!sum) return; for (let t = 0, i = 0; i < 256; i++) { t += hs[k][i]; if (t >= sum / 2) { m = i; break } } const me = ids[k], at = (x, y) => { if (x < 0 || y < 0 || x >= W || y >= H) return 0; const i = y * W + x; return lab[i] === me ? q[i * 4 + 3] : 0 };
      const l = contours(at, B[0], B[1], B[2], B[3], Math.max(A + 1, m / 2)).filter(p => area(p) > 4).map(p => thin(p, .55)); if (l.length) parts.push({ c, a: m > 234 ? 1 : Math.max(.1, Math.round(m / 2.55 / 5) / 20), l }) });
  }
  /* letters of a word, and the dots and stems that belong together, become one item */
  const G = Math.max(5, W * .0042), cell = new Map(), up = parts.map((_, i) => i), root = i => { while (up[i] !== i) i = up[i] = up[up[i]]; return i };
  parts.forEach((p, i) => { p.k = pal.indexOf(p.c) + '/' + p.a; for (const c of p.l) for (let j = 0; j < c.length; j++) { const [ax, ay] = c[j], [bx, by] = c[(j + 1) % c.length], n = Math.ceil(Math.hypot(bx - ax, by - ay) / G) || 1; for (let s = 0; s < n; s++) { const x = Math.floor((ax + (bx - ax) * s / n) / G), y = Math.floor((ay + (by - ay) * s / n) / G); for (let dy = -1; dy < 2; dy++) for (let dx = -1; dx < 2; dx++) { const o = cell.get(p.k + '|' + (x + dx) + ',' + (y + dy)); if (o !== undefined) up[root(i)] = root(o) } cell.set(p.k + '|' + x + ',' + y, i) } } });
  const g = new Map(); parts.forEach((p, i) => { const r = root(i); if (!g.has(r)) g.set(r, { c: p.c, a: p.a, l: [] }); g.get(r).l.push(...p.l) });
  return [...g.values()].map(p => { const white = Math.min(p.c[0], p.c[1], p.c[2]) > 236, it = item(p.l.map(c => c.map(([x, y]) => [x / W, y / W])), white ? '#ffffff' : hex(p.c.slice(0, 3)), p.a); if (hl) { it.h = 1; it.a = p.a } return it }).filter(i => i.d.length);
}
/* the outlines of an item again, in page widths */
const points = it => it.d.map(r => { let x = 0, y = 0; const o = []; for (let i = 0; i < r.length; i += 2) { x += r[i]; y += r[i + 1]; o.push([it.x + x * it.z / it.u, it.y + y * it.z / it.u]) } return o });
window.SCORE_SPLIT = { find, split, trace, item, points };
})();
