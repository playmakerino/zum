#!/usr/bin/env node
// regress-engine.js - prove an edit to the compositor SHARED BLOCK did not change a single output byte.
//
//   node regress-engine.js run <page.html> <out.json> [key,key..]   run the block of that page over all garments (or those: split a run
//                                                       over a few processes)
//   node regress-engine.js compare <a.json> <b.json>      diff two runs (exit 1 when any hash differs, or when a run holds no view)
//   node regress-engine.js render <page.html> <outdir> [garmentKey] [scales.json]
//                                                       write a gingham composite of every view as JPEG (eyeball
//                                                       motif size; scales = {"<view name>": 0.8} multiplies the
//                                                       print file size of the json, as the Motif size slider)
//
// It extracts the block between the "// ===== GARMENT DATA" / "// ===== END SHARED BLOCK" markers (garment table +
// engine; on pattern-mockup-v2.html the engine header reads "V2 ENGINE" but the end marker is the same), runs it
// in node-canvas over every view of every garment in GARMENTS (flatlays + model photos, mocks and maps cached from the
// CDN in the OS temp dir), and hashes every analysis field (ids, box, extents on the print file, fabric white) plus the composed pixels of two compose() calls per view (with trim, and without).
// Those two are all-over, under the key "<garment>/<view>". A view whose json has files.Front (a body print box) gets two more
// under the key "<garment>/<view>#body": Body + rest with a solid rest (the body file = a portrait pattern with alpha) and
// Body + rest with a second pattern as the rest (a landscape one). The all-over keys are computed as before, so they stay
// comparable with runs that have no #body keys (those keys then show as DIFF). A run over zero views exits 1 and writes nothing.
// ~1 min per run (longer with many body views). Deterministic, so the same page twice gives the same json. Runs from before
// 2026-12-23 (r / bc / br dropped) are not comparable. Typical use:
//   node regress-engine.js run pattern-mockup.html before.json   (on the committed page)
//   ...edit the block...
//   node regress-engine.js run pattern-mockup.html after.json && node regress-engine.js compare before.json after.json
// Needs the `canvas` npm package resolvable from here (npm i canvas in a scratch dir, then NODE_PATH=<dir>/node_modules).
// The block only needs document.createElement('canvas'), Image, createImageBitmap and fetch, all shimmed below.
'use strict';
const fs = require('fs'), path = require('path'), os = require('os'), crypto = require('crypto');
const { createCanvas, loadImage, Image, ImageData } = require('canvas');

const [,, cmd, arg1, arg2, arg3, arg4] = process.argv;
if (cmd === 'compare') { process.exit(compare(arg1, arg2)); }
if (!['run', 'render'].includes(cmd) || !arg1 || !arg2) { console.error('usage: run <page.html> <out.json> | compare <a.json> <b.json> | render <page.html> <outdir> [key] [overrides.json]'); process.exit(2); }

function compare(a, b) {
  const strip = o => JSON.parse(JSON.stringify(o, (k, v) => (k === 'ms' || k === 'analyzeMs') ? undefined : v));
  const A = strip(JSON.parse(fs.readFileSync(a, 'utf8'))), B = strip(JSON.parse(fs.readFileSync(b, 'utf8')));
  let bad = 0;
  for (const k of new Set([...Object.keys(A), ...Object.keys(B)]))
    if (JSON.stringify(A[k]) !== JSON.stringify(B[k])) { bad++; console.log('DIFF', k); }
  const views = o => Object.keys(o).filter(k => k.includes('/')).length;   // "<garment>/<view>" and "<garment>/<view>#body"
  if (!views(A) || !views(B)) { console.log('NO VIEWS in ' + (views(A) ? b : a) + ': nothing was compared'); return 1; }
  console.log(bad ? 'MISMATCH ' + bad : 'IDENTICAL over ' + Object.keys(A).length + ' keys');
  return bad ? 1 : 0;
}

const html = fs.readFileSync(arg1, 'utf8');
// The page-local GARMENT DATA block (CDN, V, GARMENTS, FLAT_KEYS, model helpers) sits just above the SHARED
// BLOCK engine; eval both together so GARMENTS/FLAT_KEYS resolve. The engine itself stays equal
// across pages (sync-shared.ps1); the garment table differs (the dev tool lists more garments than the form).
const a = html.indexOf('// ===== GARMENT DATA'), b = html.indexOf('// ===== END SHARED BLOCK =====');
if (a < 0 || b < a) throw new Error('garment-data / shared-block markers missing in ' + arg1);
const shared = html.slice(a, b);

const document = { createElement: () => createCanvas(1, 1) };
const createImageBitmap = async blob => loadImage(Buffer.from(await blob.arrayBuffer()));
global.window = {};
const ASSETS = path.join(os.tmpdir(), 'zum-regress-assets'); fs.mkdirSync(ASSETS, { recursive: true });
// CDN -> local cache -> data URI. loadImg sets Image.src, loadPng does fetch(url).blob(): node's fetch takes data: URIs.
async function cached(url) {
  if (!/^https?:/.test(url)) return 'data:' + (/\.png/.test(url) ? 'image/png' : 'image/jpeg') + ';base64,' + fs.readFileSync(path.join(path.dirname(path.resolve(arg1)), url)).toString('base64');   // a PSD package next to the page
  const name = url.split('/').pop().replace(/\?v=/, '_v'), p = path.join(ASSETS, name);
  if (!fs.existsSync(p)) {
    // maps: format=png, as loadPng does (the Accept header alone can get a lossy JPEG from the CDN)
    const r = await fetch(/\.png/.test(name) ? url + (url.includes('?') ? '&' : '?') + 'format=png' : url, { headers: { Accept: 'image/png' } });
    if (!r.ok) throw new Error('download failed: ' + url);
    fs.writeFileSync(p, Buffer.from(await r.arrayBuffer()));
  }
  return 'data:' + (/\.png/.test(name) ? 'image/png' : 'image/jpeg') + ';base64,' + fs.readFileSync(p).toString('base64');
}
const eng = new Function('document', 'Image', 'ImageData', 'createImageBitmap', 'fetch', 'window',
  shared + '\nreturn {GARMENTS,FLAT_KEYS,analyzeGarment,compose,dominantColor,trimHexFrom,genderFromHex,parseHex,hexToRgb,rgbToHsv,hsvToRgb,printJob:typeof printJob==="function"?printJob:null};')
  (document, Image, ImageData, createImageBitmap, (u, o) => /^(https?|data|blob):/.test(u) ? fetch(u, o) : Promise.resolve(new Response(fs.readFileSync(path.join(path.dirname(path.resolve(arg1)), u)))), global.window);   // relative = a json next to the page

const modelName = m => m.name || m.mock.split('/').pop().replace(/^zum-model-/, '').replace(/\.(jpg|png).*$/, '');

// grid + directional glyph pattern: shows grain, phase and seam behaviour; a symmetric print would hide them
function makePattern() {
  const n = 480, cell = 60, c = createCanvas(n, n), d = c.getContext('2d');
  d.fillStyle = '#faf3ea'; d.fillRect(0, 0, n, n);
  const cols = ['#4678c8', '#d25a50', '#5aa06e', '#b48c3c']; let ci = 0;
  d.font = 'bold 40px sans-serif'; d.textBaseline = 'top';
  for (let gy = 0; gy < n; gy += cell) for (let gx = 0; gx < n; gx += cell) {
    d.strokeStyle = '#969696'; d.strokeRect(gx, gy, cell, cell);
    d.fillStyle = cols[ci++ % 4]; d.fillText('A', gx + 16, gy + 8);
  }
  return c;
}
// 8x8 gingham, 480px tile: count checks across the chest to compare motif size between views
function makeGingham() {
  const n = 480, cell = 60, c = createCanvas(n, n), d = c.getContext('2d');
  d.fillStyle = '#ffffff'; d.fillRect(0, 0, n, n);
  for (let gy = 0; gy < n; gy += cell) for (let gx = 0; gx < n; gx += cell) {
    const i = (gx / cell) & 1, j = (gy / cell) & 1;
    d.fillStyle = i === j ? (i ? '#e02020' : '#ffffff') : 'rgba(224,32,32,0.45)'; d.fillRect(gx, gy, cell, cell);
  }
  return c;
}
// Body + rest runs: a portrait file with alpha (clear ground, solid discs, a half-clear band) as the body file, and a
// landscape, opaque one as the second pattern of the rest
function makeAlphaPattern() {
  const w = 360, hh = 480, c = createCanvas(w, hh), d = c.getContext('2d');
  d.fillStyle = 'rgba(40,90,160,0.5)'; d.fillRect(0, 200, w, 80);
  const cols = ['#d25a50', '#5aa06e', '#b48c3c', '#202020']; let ci = 0;
  for (let y = 60; y < hh; y += 120) for (let x = 60; x < w; x += 120) { d.fillStyle = cols[ci++ % 4]; d.beginPath(); d.arc(x, y, 44, 0, 2 * Math.PI); d.fill(); }
  return c;
}
function makeWidePattern() {
  const w = 600, hh = 300, c = createCanvas(w, hh), d = c.getContext('2d');
  d.fillStyle = '#f2ead8'; d.fillRect(0, 0, w, hh);
  for (let x = 0; x < w; x += 100) { d.fillStyle = x % 200 ? '#4678c8' : '#d25a50'; d.fillRect(x, 0, 40, hh); }
  d.fillStyle = '#303030'; d.fillRect(0, 130, w, 20);
  return c;
}
const h = buf => crypto.createHash('sha1').update(Buffer.from(buf.buffer, buf.byteOffset, buf.byteLength)).digest('hex').slice(0, 16);
// G.ids covers the ebox only since 2026-10-07 (memory): rebuilt to the frame so hashes stay comparable with older runs
const fullIds = G => { if (G.ids.length === G.w * G.h) return G.ids; const [x0, y0, x1, y1] = G.ebox, EW = x1 - x0 + 1, f = new Uint8Array(G.w * G.h);
  for (let y = y0; y <= y1; y++) f.set(G.ids.subarray((y - y0) * EW, (y - y0 + 1) * EW), y * G.w + x0); return f; };
const hj = v => crypto.createHash('sha1').update(JSON.stringify(v)).digest('hex').slice(0, 16);

(async () => {
  if (cmd === 'render') {
    fs.mkdirSync(arg2, { recursive: true });
    const ov = arg4 ? JSON.parse(fs.readFileSync(arg4, 'utf8')) : {};
    // PAT=<image file> renders a real pattern instead of the gingham; TRIM=#rrggbb recolours the trim; COMPOSE_OPT='{"quads":false}' passes an opt
    // object to compose() (the testing page: quads:false = the production column, unset = the map's cyan dots).
    const patImg = await loadImage(process.env.PAT ? fs.readFileSync(process.env.PAT) : makeGingham().toBuffer('image/png'));
    const copt = process.env.COMPOSE_OPT ? JSON.parse(process.env.COMPOSE_OPT) : undefined;
    const ctrim = process.env.TRIM ? eng.hexToRgb(eng.parseHex(process.env.TRIM)) : null;   // TRIM=#rrggbb recolours the trim (unset = keep the mock's)
    for (const key of eng.FLAT_KEYS) {
      if (arg3 && key !== arg3) continue;
      const g = eng.GARMENTS[key], flats = g.flats || [g.flat];
      const specs = [...flats.map((f, i) => ['flat' + (i + 1), f]), ...g.models.map(m => [modelName(m), m])];
      for (const [name, spec] of specs) {
        const s = { ...spec, mock: await cached(spec.mock), map: await cached(spec.map) };
        const G = await eng.analyzeGarment(s);
        const J = eng.printJob(G, { scale: ov[name] || 1 }, patImg, copt, null), disp = eng.compose(J.G, patImg, J.size, ctrim, J.o);
        const outW = +process.env.OUTW || 900, small = createCanvas(outW, Math.round(disp.height * outW / disp.width));   // OUTW=0/unset = 900 px wide contact size; OUTW=1900 = full
        small.getContext('2d').drawImage(disp, 0, 0, small.width, small.height);
        const f = path.join(arg2, key + '-' + name + '.jpg');
        fs.writeFileSync(f, small.toBuffer('image/jpeg', { quality: 0.85 }));
        console.log(f, 'size=' + J.size.toFixed(3));
      }
    }
    return;
  }
  const out = {};
  const patImg = await loadImage(makePattern().toBuffer('image/png'));
  const c = eng.dominantColor(patImg); out.dominant = c; out.trimHex = c && eng.trimHexFrom(...c);
  out.gender = { blue: eng.genderFromHex('#4678c8'), pink: eng.genderFromHex('#d070b0'), grey: eng.genderFromHex('#888888'), bad: eng.genderFromHex('zz') };
  out.hsv = hj([eng.rgbToHsv(255, 250, 240), eng.hsvToRgb(0.3, 0.5, 0.7), eng.parseHex(' #AbCdEf '), eng.hexToRgb('ABCDEF')]);
  const trim = eng.hexToRgb('4678C8');
  const patAlpha = await loadImage(makeAlphaPattern().toBuffer('image/png')), patWide = await loadImage(makeWidePattern().toBuffer('image/png'));
  const bg = [236, 228, 214];
  let views = 0, bodies = 0;
  for (const key of eng.FLAT_KEYS) {
    if (arg3 && !arg3.split(',').includes(key)) continue;
    const g = eng.GARMENTS[key];
    const flats = g.flats || [g.flat];   // dev tool: flats:[...]; form: flat (single)
    const specs = [...flats.map((f, i) => [flats.length > 1 ? 'flat' + (i + 1) : 'flat', f]),
                   ...g.models.map(m => [modelName(m), m])];
    for (const [name, spec] of specs) {
      const s = { ...spec, mock: await cached(spec.mock), map: await cached(spec.map) };
      const t0 = Date.now();
      const G = await eng.analyzeGarment(s);
      const analyzeMs = Date.now() - t0;
      const rec = {
        w: G.w, h: G.h, ids: h(fullIds(G)), box: G.box, Fref: G.Fref,
        analyzeMs, runs: [],
      };
      for (const [sc, tr] of [[1.0, trim], [0.7, null]]) {
        const t1 = Date.now();
        const J = eng.printJob(G, { scale: sc }, patImg, undefined, null), disp = eng.compose(J.G, patImg, J.size, tr, J.o);   // sc = the Motif-size slider
        const d = disp.getContext('2d').getImageData(0, 0, disp.width, disp.height).data;
        rec.runs.push({ sc, at: hj(J.G.at), trim: !!tr, w: disp.width, h: disp.height, px: h(d), ms: Date.now() - t1 });
      }
      out[key + '/' + name] = rec; views++;
      console.log(key, name, 'analyze', analyzeMs + 'ms', 'compose', rec.runs.map(r => r.ms + 'ms').join('/'), rec.runs[0].px);
      // Body + rest, for a view with a body print box: its own key, so the all-over key above stays as it was
      if (G.print && G.print.files && G.print.files.Front) {
        const runs = [];
        for (const [how, pat, o, tr] of [['solid', patAlpha, { body: { frac: 0.75, bg }, rest: { solid: bg } }, trim],
                                         ['pat', patImg, { body: { frac: 0.6, bg }, rest: { pat: patWide } }, null]]) {
          const t1 = Date.now();
          const J = eng.printJob(G, { scale: 1 }, pat, o, 'default'), disp = eng.compose(J.G, pat, J.size, tr, J.o);
          const d = disp.getContext('2d').getImageData(0, 0, disp.width, disp.height).data;
          runs.push({ how, at: hj(J.G.at), none: !!(J.o.body && J.o.body.none), trim: !!tr, w: disp.width, h: disp.height, px: h(d), ms: Date.now() - t1 });
        }
        out[key + '/' + name + '#body'] = { runs }; bodies++;
        console.log(key, name, 'body + rest', runs.map(r => r.ms + 'ms').join('/'), runs[0].px, runs[1].px);
      }
    }
  }
  if (!views) { console.error('ERR no view ran: GARMENTS of ' + arg1 + ' holds no view' + (arg3 ? ' under ' + arg3 : '')); process.exit(1); }
  console.log(views + ' views, ' + bodies + ' with Body + rest');
  fs.writeFileSync(arg2, JSON.stringify(out, null, 1));
  console.log('wrote', arg2);
})().catch(e => { console.error('ERR', e); process.exit(1); });
