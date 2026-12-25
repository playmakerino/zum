// Local runs read keys from D:\keys (one file per key); on Render they are env vars and these files do not exist.
require('dotenv').config({ path: ['meta-ad-account', 'port', 'triplewhale', 'vid-thao-auth'].map(k => 'D:/keys/.env.' + k) });
const express   = require('express');
const axios     = require('axios');
const path      = require('path');
const crypto    = require('crypto');
const { pipeline } = require('stream');
const { getCredentials, findPurchaseAction, fetchAdRows, fetchAdMedia, sseLoad, dateRangeError } = require('./meta');

const app = express();
app.set('trust proxy', 1); // Render sits behind a proxy: req.secure + req.ip come from X-Forwarded-*
app.use(express.static(path.join(__dirname, 'public')));

// ── Login (one password per submitter) ───────────────────────────────────────
// SUBMITTER_PASSWORDS = JSON {"<email or submitted_by>": "<password>"} (only the part before @ counts,
// lower case); ADMIN_PASSWORD = the password of the name "admin", who sees every row. Both are env
// vars on Render (local: D:/keys/.env.vid-thao-auth). Neither set → no login, everyone sees all (as before).
// SUBMITTER_PASSWORDS set but not a JSON object → login stays on with no submitters (only admin, if set).
// A login is a signed cookie (30 days); the signing key comes from the passwords, so changing any
// password logs everyone out.
const AUTH_COOKIE = 'vt_auth';
const AUTH_TTL = 30 * 24 * 3600 * 1000;
// a login name = submitted_by: the email before @, lower case ("Minhn@ecomies.com" and "minhn" are the same user)
const loginName = name => String(name || '').trim().toLowerCase().split('@')[0];
// SUBMITTER_PASSWORDS as an object ({} when unset); null when it is set but is not a JSON object
function submitterPasswords() {
  try {
    const raw = JSON.parse(process.env.SUBMITTER_PASSWORDS || '{}');
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('not an object');
    return raw;
  } catch (err) {
    console.error('SUBMITTER_PASSWORDS is not valid JSON:', err.message);
    return null;
  }
}
function authUsers() {
  const users = Object.create(null); // no prototype: "__proto__" or "constructor" is not a user
  for (const [name, pw] of Object.entries(submitterPasswords() || {})) if (loginName(name) && pw) users[loginName(name)] = String(pw);
  if (process.env.ADMIN_PASSWORD) users.admin = process.env.ADMIN_PASSWORD;
  return users;
}
const authEnabled = () => Object.keys(authUsers()).length > 0 || !submitterPasswords();
const authKey = () => crypto.createHash('sha256').update('vid-thao|' + JSON.stringify(authUsers())).digest();
const b64url = s => Buffer.from(s).toString('base64url');
function signSession(user, now = Date.now()) {
  const body = b64url(JSON.stringify({ u: user, e: now + AUTH_TTL }));
  return body + '.' + crypto.createHmac('sha256', authKey()).update(body).digest('base64url');
}
// cookie value → user name, or null when missing, forged, expired or the user was removed
function verifySession(token, now = Date.now()) {
  const [body, sig] = String(token || '').split('.');
  if (!body || !sig) return null;
  const want = crypto.createHmac('sha256', authKey()).update(body).digest();
  const got = Buffer.from(sig, 'base64url');
  if (got.length !== want.length || !crypto.timingSafeEqual(got, want)) return null;
  try {
    const { u, e } = JSON.parse(Buffer.from(body, 'base64url').toString());
    return e > now && typeof u === 'string' && typeof authUsers()[u] === 'string' ? u : null;
  } catch { return null; }
}
function checkPassword(name, password) {
  const user = loginName(name);
  const pw = authUsers()[user];
  if (typeof pw !== 'string' || !pw) return null;
  const h = s => crypto.createHash('sha256').update(String(s)).digest();
  return crypto.timingSafeEqual(h(pw), h(password || '')) ? user : null;
}
function readCookie(req, name) {
  for (const part of String(req.headers.cookie || '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0 && part.slice(0, i).trim() === name) return decodeURIComponent(part.slice(i + 1).trim());
  }
  return null;
}
// who is asking: { user, admin }, null when not logged in; with no passwords set everyone is admin
function viewer(req) {
  if (!authEnabled()) return { user: null, admin: true };
  const user = verifySession(readCookie(req, AUTH_COOKIE));
  return user ? { user, admin: user === 'admin' } : null;
}
// rows a viewer may see: admin all, a submitter only the videos they sent
const visibleTo = (v, rows) => v.admin ? rows : rows.filter(r => r.submitted_by === v.user);

// 10 wrong passwords from one address → that address waits 15 minutes
const loginFails = new Map();
const LOGIN_MAX_FAILS = 10, LOGIN_LOCK_MS = 15 * 60 * 1000;

app.post('/api/login', express.json({ limit: '2kb' }), (req, res) => {
  const ip = req.ip || '';
  const f = loginFails.get(ip);
  const recent = f && Date.now() - f.at < LOGIN_LOCK_MS;
  if (recent && f.n >= LOGIN_MAX_FAILS) return res.status(429).json({ error: 'Too many attempts, try again in 15 minutes' });
  const user = checkPassword(req.body?.name, req.body?.password);
  if (!user) {
    loginFails.set(ip, { n: recent ? f.n + 1 : 1, at: Date.now() });
    return res.status(401).json({ error: 'Wrong name or password' });
  }
  loginFails.delete(ip);
  res.cookie(AUTH_COOKIE, signSession(user), { httpOnly: true, sameSite: 'lax', secure: req.secure, maxAge: AUTH_TTL, path: '/' });
  res.json({ user, admin: user === 'admin' });
});
app.post('/api/logout', (req, res) => {
  res.clearCookie(AUTH_COOKIE, { path: '/' });
  res.json({ ok: true });
});
app.get('/api/me', (req, res) => {
  const v = viewer(req);
  res.json({ authEnabled: authEnabled(), user: v?.user || null, admin: !!v?.admin });
});
// every other /api route needs a login
app.use('/api', (req, res, next) => {
  const v = viewer(req);
  if (!v) return res.status(401).json({ error: 'Not logged in' });
  req.viewer = v;
  next();
});

// ── In-memory caches ─────────────────────────────────────────────────────────
// Render free has no persistent disk (restart/spin-down wipes files), so caches
// live in memory only and last as long as the process.
// Creatives and thumbnails come from Triple Whale (fetchAdMedia); nothing here calls Meta.

const creativeCache = {}; // ad_id → { id, creative: {id, object_type, is_catalog, video_id, reel_id, mp4_url} | null, _cachedAt }
let insightsCache = {};   // 'since_until' → { current: rows }; only the last range read (the page always sends refresh=1)
const twThumbCache  = {}; // creative_id → Triple Whale thumbnail URL (does not expire)

// Triple Whale media (fetchAdMedia) → the creative shape groupByVideo reads. An ad is a video when
// Triple Whale types it 'video' or ad.info has an upload id for it (multi-asset video ads are typed
// 'dynamic'). Triple Whale names the video by the page's copy (reel id); the upload id comes from
// ad.info only, so an ad created today has none until the 03:00 sync.
function creativeFromMedia(m, uploadId) {
  const isVideo = m.type === 'video' || !!uploadId;
  return {
    id:          m.creative_id,
    object_type: isVideo ? 'VIDEO' : m.type === 'image' ? 'SHARE' : '',
    is_catalog:  m.type === 'dynamic' && !isVideo,
    video_id:    null,
    reel_id:     m.reel_id,
    mp4_url:     m.video_url, // Triple Whale's copy: a 360x640 preview, the last source of the viewer
  };
}

const FORMAT_MAP = { VIDEO: 'Video', SHARE: 'Image', PHOTO: 'Carousel' };

// ── Pure helpers (testable) ──────────────────────────────────────────────────

function dateStr(daysAgo) {
  const d = new Date();
  d.setDate(d.getDate() - daysAgo);
  return d.toISOString().split('T')[0];
}

function sumActionValue(arr) {
  if (!Array.isArray(arr)) return 0;
  return arr.reduce((s, a) => s + parseFloat(a.value || 0), 0);
}

// Sum action values matching a specific action_type. 3-second video views
// are exposed as `actions[].action_type === 'video_view'`.
function sumActionByType(arr, type) {
  if (!Array.isArray(arr)) return 0;
  return arr.filter(a => a.action_type === type).reduce((s, a) => s + parseFloat(a.value || 0), 0);
}

function aggregateMetrics(entry, rows) {
  const sum = fn => rows.reduce((s, r) => s + fn(r), 0);
  for (const f of ['impressions', 'clicks', 'spend']) {
    entry[f] = sum(r => parseFloat(r[f] || 0));
  }
  entry.ctr = entry.impressions ? (entry.clicks / entry.impressions * 100).toFixed(2) : '0';
  entry.cpc = entry.clicks      ? (entry.spend  / entry.clicks).toFixed(2)             : '0';
  entry.cpm = entry.impressions ? (entry.spend  / entry.impressions * 1000).toFixed(2) : '0';
  entry.purchase_count = sum(r => parseFloat(findPurchaseAction(r.actions)?.value       || 0));
  entry.purchase_value = sum(r => parseFloat(findPurchaseAction(r.action_values)?.value || 0));
  entry.roas = entry.spend > 0 && entry.purchase_value > 0 ? entry.purchase_value / entry.spend : 0;
  entry.cpr  = entry.purchase_count > 0 ? entry.spend / entry.purchase_count : 0;
  entry.aov  = entry.purchase_count > 0 ? entry.purchase_value / entry.purchase_count : 0;

  // Video metrics
  entry.video_3sec_views = sum(r => sumActionByType(r.actions, 'video_view'));
  entry.video_thruplays  = sum(r => sumActionValue(r.video_thruplay_watched_actions));
  entry.video_plays      = sum(r => sumActionValue(r.video_play_actions));
  entry.video_3sec_rate  = entry.impressions  > 0 ? entry.video_3sec_views / entry.impressions * 100 : 0;
  entry.thruplay_rate    = entry.video_plays  > 0 ? entry.video_thruplays  / entry.video_plays  * 100 : 0;
  return entry;
}

// One row per video: insights rows (one per ad) are grouped by video (+ submitter), so every
// ad/creative that uses the same uploaded video is summed together. The video is the upload id
// (ad.info, else the creative read from Meta); the submitter + Drive file come from media.video_submitter
// by that id; the reel plays the ad's own reel id. Creatives without a video fall back to their creative id. The thumbnail is the first HD thumbnail found among the group's
// current creatives (hdThumbMap is keyed by creative id), so a thumbnail changed in Ads Manager
// shows once the ad's creative is read again.
function groupByVideo(rows, creativeCache, hdThumbMap, videoTable = {}) {
  const byAd = videoTable.byAd || {};
  const byVideo = videoTable.byVideo || {};
  const map = {};
  const adVideo = videoTable.adVideo || {};
  const adReel = videoTable.adReel || {};
  for (const row of rows) {
    const c = creativeCache[row.ad_id]?.creative;
    // upload id + reel id of the ad's creative: ad.info (every ad), else the creative read from Meta
    // (an ad created today, before the 03:00 sync)
    const uploadId = adVideo[row.ad_id] || c?.video_id || null;
    const reelId = adReel[row.ad_id] || c?.reel_id || null;
    const bq = (uploadId && byVideo[uploadId]) || byAd[row.ad_id] || null;
    const videoId = uploadId || bq?.video_id || null;
    const id = videoId || c?.id || 'unknown';
    // submitter: BigQuery only; a video that is not there has no submitter
    const submittedBy = bq?.submitted_by || '';
    const key = `${id}|${submittedBy}`;
    if (!map[key]) {
      map[key] = {
        video_id:       videoId,
        creative_id:    c?.id || 'unknown',
        submitted_by:   submittedBy,
        // a video in BigQuery stays a video even when Meta no longer returns its creative
        format:         c ? (FORMAT_MAP[c.object_type] || 'Image') : (bq ? 'Video' : null),
        thumbnail_url:  null,
        is_catalog:     !!c?.is_catalog,
        ad_name:        row.ad_name || bq?.ad_name || '',
        drive_file_id:  null,
        drive_thumb_id: null,
        reel_url:       null,
        mp4_url:        null,
        created_at:     null,
        _creatives:     new Set(),
        _rows:          [],
      };
    }
    const g = map[key];
    if (c?.id) g._creatives.add(c.id);
    // rows come spend-descending, so the thumbnail is the top ad's that has one
    if (!g.thumbnail_url && c?.id && hdThumbMap[c.id]) g.thumbnail_url = hdThumbMap[c.id];
    if (!g.drive_file_id && bq?.drive_file_id) {
      g.drive_file_id  = bq.drive_file_id;
      g.drive_thumb_id = bq.drive_file_id;
    }
    if (!g.reel_url && reelId) g.reel_url = REEL_URL + reelId;
    if (!g.mp4_url && c?.mp4_url) g.mp4_url = c.mp4_url;
    if (!g.created_at && bq?.created_at) g.created_at = bq.created_at;
    g._rows.push(row);
  }
  return Object.values(map).map(({ _rows, _creatives, ...entry }) =>
    aggregateMetrics({ ...entry, creative_count: _creatives.size, ad_count: new Set(_rows.map(r => r.ad_id)).size }, _rows));
}

const REEL_URL = 'https://www.facebook.com/reel/';

// BigQuery rows → byVideo (upload id → submitter row of a form video), byAd (ads that use a form
// video: listed even without delivery), adVideo (ad_id → upload id) and adReel (ad_id → reel id) for
// every video ad in ad.info. A form video whose ad ad.info has not synced yet (Cloud Run runs at
// 03:00) has no ad_id: it is found by the creative's video from Meta once the ad delivers.
function indexVideoTable(rows) {
  const byAd = {}, byVideo = {}, adVideo = {}, adReel = {};
  for (const r of rows || []) {
    const adId = r?.ad_id ? String(r.ad_id) : null;
    const videoId = r?.video_id ? String(r.video_id) : null;
    if (adId && videoId) adVideo[adId] = videoId;
    if (adId && r?.reel_id) adReel[adId] = String(r.reel_id);
    if (r?.from_form === false || (!adId && !videoId)) continue;
    const row = {
      video_id:       videoId,
      ad_id:          adId,
      ad_name:        r.ad_name || '',
      submitted_by:   String(r.submitted_by || '').trim().toLowerCase(),
      drive_file_id:  r.drive_file_id || null,
      created_at:     r.created_at || null,
    };
    if (adId) byAd[adId] = row;
    if (videoId && (!byVideo[videoId] || (adId && !byVideo[videoId].ad_id))) byVideo[videoId] = row;
  }
  return { byAd, byVideo, adVideo, adReel };
}

// Only ads with video plays can be video ads; skipping the rest avoids reading
// creative info for image ads the dashboard never shows.
function hasVideoPlays(row) {
  return sumActionValue(row.video_play_actions) > 0;
}

// ── HTTP helpers ─────────────────────────────────────────────────────────────

// Video table read straight from BigQuery zum-media-log: ad.info (every ad's upload id, reel id and
// name, written daily by Cloud Run meta-ad-media) joined on video_id (upload id) to media.video_submitter
// (videos sent through the TC Vid form: submitter, Drive backup file). Service account n8n-bigquery: env BQ_SA_KEY = the key JSON (Render), or
// BQ_SA_KEY_FILE = path to the key file (local). No key → empty table: rows then have no submitter,
// no Drive video and no reel. A failed read → the last good table (status 'stale'), else the load fails.
const VIDEOS_SQL = `SELECT a.ad_id, a.ad_name, COALESCE(a.video_id, s.video_id) AS video_id, a.reel_id,
  LOWER(TRIM(SPLIT(IFNULL(s.submitter_email, ''), '@')[OFFSET(0)])) AS submitted_by, s.drive_file_id,
  FORMAT_TIMESTAMP('%Y-%m-%dT%H:%M:%SZ', COALESCE(s.created_at, a.created_at)) AS created_at,
  s.video_id IS NOT NULL AS from_form
FROM \`zum-media-log.ad.info\` a
FULL OUTER JOIN \`zum-media-log.media.video_submitter\` s ON s.video_id = a.video_id
WHERE a.video_id IS NOT NULL OR s.video_id IS NOT NULL`;
let _bq = null;
function bigQuery() {
  if (_bq) return _bq;
  let key = null;
  if (process.env.BQ_SA_KEY) key = JSON.parse(process.env.BQ_SA_KEY);
  else {
    const file = path.resolve(__dirname, process.env.BQ_SA_KEY_FILE || 'D:/keys/.env.bigquery-sa.json'); // local key file
    if (require('fs').existsSync(file)) key = JSON.parse(require('fs').readFileSync(file, 'utf8'));
  }
  if (!key) return null;
  const { BigQuery } = require('@google-cloud/bigquery');
  _bq = new BigQuery({ projectId: key.project_id, credentials: { client_email: key.client_email, private_key: key.private_key } });
  return _bq;
}
// The last video table, for the reel / Drive routes: a submitter may only open their own files.
// Read again when older than 10 minutes (a load refreshes it too).
let lastVideoTable = null, lastVideoTableAt = 0;
async function recentVideoTable() {
  if (!lastVideoTable || Date.now() - lastVideoTableAt > 10 * 60 * 1000) {
    // BigQuery down and no earlier table: an empty one, so a submitter opens nothing
    const t = await loadVideoTable().catch(() => ({ ...indexVideoTable([]), status: 'error' }));
    if (t.status !== 'ok') return t;
    lastVideoTable = t; lastVideoTableAt = Date.now();
  }
  return lastVideoTable;
}
// kind 'drive' (drive_file_id) or 'reel' (reel id of an ad): does the user own a video with it?
function ownsFile(table, user, kind, id) {
  if (kind === 'drive') {
    return [...Object.values(table.byVideo || {}), ...Object.values(table.byAd || {})]
      .some(r => r.submitted_by === user && r.drive_file_id === id);
  }
  return Object.entries(table.adReel || {}).some(([ad, reel]) => {
    if (reel !== id) return false;
    const up = table.adVideo?.[ad];
    return table.byAd?.[ad]?.submitted_by === user || (!!up && table.byVideo?.[up]?.submitted_by === user);
  });
}
async function mayOpen(v, kind, id) {
  if (!v || v.admin) return !!v;
  return ownsFile(await recentVideoTable(), v.user, kind, id);
}

async function loadVideoTable() {
  try {
    const bq = bigQuery();
    if (!bq) return { ...indexVideoTable([]), status: 'no key' };
    const [rows] = await bq.query({ query: VIDEOS_SQL, location: 'US', jobTimeoutMs: 20000 });
    return { ...indexVideoTable(rows), status: 'ok' };
  } catch (err) {
    console.error('BigQuery video table failed:', err.message);
    // an empty table would load "fine" with no submitter, Drive file or reel on any row
    if (lastVideoTable) return { ...lastVideoTable, status: 'stale' };
    throw new Error('BigQuery video table failed: ' + err.message);
  }
}

// ── Pipeline stages ──────────────────────────────────────────────────────────

async function loadOrFetchInsights({ forceRefresh, current, progress, elapsed, stopped }) {
  const cacheKey = `${current.since}_${current.until}`;
  const ic = insightsCache[cacheKey];
  if (!forceRefresh && ic) {
    progress(`Using cached ad data (${ic.current.length} rows) [${elapsed()}]`);
    return { rows: ic.current, source: 'cache' };
  }
  progress(`Reading Triple Whale... [${elapsed()}]`);
  const currRows = await fetchAdRows({ ...current, stopped });
  insightsCache = { [cacheKey]: { current: currRows } };
  progress(`Ads loaded from Triple Whale: ${currRows.length} rows [${elapsed()}]`);
  return { rows: currRows, source: 'api' };
}

// Creative + thumbnail of each ad from Triple Whale. force (Load Data) reads every ad again:
// editing an ad in Ads Manager (e.g. its thumbnail) attaches a new creative, which a cached entry would hide.
async function ensureCreativeInfo({ adIds, force = false, current, adVideo, progress, elapsed, stopped }) {
  const missingIds = force ? [...adIds] : adIds.filter(id => !creativeCache[id]);
  if (missingIds.length === 0) {
    progress(`All ${adIds.length} ads already cached [${elapsed()}]`);
    return;
  }
  progress(`Reading creatives of ${missingIds.length} ads from Triple Whale (${force ? 'all, Load Data' : 'new'}) [${elapsed()}]`);
  const media = await fetchAdMedia(missingIds, current.since, current.until, stopped);
  const now = Date.now();
  for (const [id, m] of media) {
    const creative = creativeFromMedia(m, adVideo[id]);
    creativeCache[id] = { id, creative, _cachedAt: now };
    if (creative.id && m.image_url) twThumbCache[creative.id] = m.image_url;
  }
  for (const id of missingIds) {
    if (!creativeCache[id]) creativeCache[id] = { id, creative: null, _cachedAt: now };
  }
  progress(`Creatives read (${media.size} ads) [${elapsed()}]`);
}

// ── Routes ────────────────────────────────────────────────────────────────────

app.get('/api/config', (req, res) => {
  res.json({
    hasTripleWhaleKey: !!process.env.TRIPLE_WHALE_API_KEY, // a load reads only Triple Whale (+ BigQuery)
  });
});

// GET /api/reel-thumb/:id — the reel's poster frame (what the reel player shows before play).
// Facebook's video plugin page carries it as an fbcdn link (expires after a few days) and needs no
// token, so no Meta API call; the link is read again after 24h. 302 to the image, 404 when not found.
const reelThumbCache = {};
const REEL_THUMB_TTL = 24 * 3600 * 1000;
function reelPosterFromPluginHtml(html) {
  const m = String(html || '').match(/<img[^>]+src="(https:\/\/[^"]*fbcdn\.net\/v\/t15\.5256-10\/[^"]+)"/);
  return m ? m[1].replace(/&amp;/g, '&') : null;
}
app.get('/api/reel-thumb/:id', async (req, res) => {
  const id = String(req.params.id || '');
  if (!/^\d+$/.test(id)) return res.status(400).end();
  if (!(await mayOpen(req.viewer, 'reel', id))) return res.status(404).end();
  let hit = reelThumbCache[id];
  if (!hit || Date.now() - hit._cachedAt > REEL_THUMB_TTL) {
    try {
      const href = encodeURIComponent(`https://www.facebook.com/reel/${id}`);
      const page = await axios.get(`https://www.facebook.com/plugins/video.php?href=${href}&show_text=false&width=480&height=600`, {
        timeout: 15000, responseType: 'text',
        headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36' },
      });
      hit = reelThumbCache[id] = { url: reelPosterFromPluginHtml(page.data), _cachedAt: Date.now() };
    } catch (err) {
      console.error('Reel thumb failed:', id, err.message);
      return res.status(502).end();
    }
  }
  if (!hit.url) return res.status(404).end();
  res.setHeader('Cache-Control', 'private, max-age=3600');
  res.redirect(302, hit.url);
});

// GET|HEAD /api/drive-video/:id — the original video from Google Drive. Browsers are refused when they
// load drive.usercontent.google.com directly; the server is not. Range is passed through so the
// player can seek; HEAD gives the size for the viewer's Details line.
app.get('/api/drive-video/:id', async (req, res) => {
  const id = String(req.params.id || '');
  if (!/^[\w-]{20,}$/.test(id)) return res.status(400).end();
  if (!(await mayOpen(req.viewer, 'drive', id))) return res.status(404).end();
  const url = `https://drive.usercontent.google.com/download?id=${id}&export=download&confirm=t`;
  try {
    const up = await axios({
      method: req.method === 'HEAD' ? 'head' : 'get', url, responseType: 'stream', timeout: 30000,
      headers: req.headers.range ? { Range: req.headers.range } : {}, validateStatus: s => s < 500,
    });
    if (!/^video\//.test(up.headers['content-type'] || '')) { up.data?.destroy?.(); return res.status(404).end(); }
    res.status(up.status);
    for (const h of ['content-type', 'content-length', 'content-range', 'accept-ranges']) if (up.headers[h]) res.setHeader(h, up.headers[h]);
    res.setHeader('Cache-Control', 'private, max-age=3600');
    if (req.method === 'HEAD') return res.end();
    // pipeline: a dropped Google connection ends the response instead of crashing the process
    pipeline(up.data, res, () => {});
    req.on('close', () => up.data.destroy());
  } catch (err) {
    console.error('Drive video proxy failed:', err.message);
    if (!res.headersSent) res.status(502).end();
  }
});

// GET /api/dashboard?since=YYYY-MM-DD&until=YYYY-MM-DD (date picker; days=N still works): SSE with
// progress updates; a second request for the same period joins the running load (see sseLoad in meta.js)
app.get('/api/dashboard', (req, res) => {
  if (!process.env.TRIPLE_WHALE_API_KEY) return res.status(400).json({ error: 'Missing TRIPLE_WHALE_API_KEY' });
  const { accountId } = getCredentials(); // shown in the debug line only
  const current = periodFromQuery(req.query);
  const bad = current ? dateRangeError(current.since, current.until) : 'Bad date range';
  if (bad) return res.status(400).json({ error: bad });
  const forceRefresh = req.query.refresh === '1';
  const v = req.viewer;
  // one load per viewer: the result is cut to the viewer's own rows, so two viewers never share one
  sseLoad(res, `${current.since}_${current.until} refresh=${forceRefresh} user=${v.admin ? '*' : v.user}`, ctx => loadDashboard({ accountId, current, forceRefresh, viewer: v, ...ctx }));
});

// since/until from the date picker, else the last `days` days (old clients). null when the dates are bad.
function periodFromQuery(q) {
  const re = /^\d{4}-\d{2}-\d{2}$/;
  if (q.since || q.until) return re.test(q.since) && re.test(q.until) && q.since <= q.until ? { since: q.since, until: q.until } : null;
  const days = Number(q.days) || 7;
  return { since: dateStr(days), until: dateStr(0) };
}

async function loadDashboard({ accountId, current, forceRefresh, viewer: v = { admin: true }, progress, send, elapsed, startTime, stopped }) {
  // The BigQuery video table loads while Triple Whale answers (neither needs the other).
  const videoTablePending = loadVideoTable();
  videoTablePending.catch(() => {}); // a failure while Triple Whale runs would crash Node as unhandled; it is rethrown below
  const { rows: rawRows, source: insightsSource } = await loadOrFetchInsights({ forceRefresh, current, progress, elapsed, stopped });
  progress(`Loading videos from BigQuery... [${elapsed()}]`);
  const videoTable = await videoTablePending;
  if (videoTable.status === 'ok') { lastVideoTable = videoTable; lastVideoTableAt = Date.now(); }
  // Form videos (BigQuery): every ad that delivered, plus ads created in the period with no
  // delivery yet. Other video ads: spend > 1 with video plays, as before.
  const formRows  = rawRows.filter(r => videoTable.byAd[r.ad_id]);
  const otherRows = rawRows.filter(r => !videoTable.byAd[r.ad_id] && parseFloat(r.spend || 0) > 1 && hasVideoPlays(r));
  // ads that have not delivered are not listed: their post is not public yet, so the reel does not play
  const currRows  = [...formRows, ...otherRows];

  const allAdIds = currRows.map(r => r.ad_id).filter(Boolean);
  const cachedAdsBefore  = forceRefresh ? 0 : allAdIds.filter(id => creativeCache[id]).length;
  await ensureCreativeInfo({ adIds: allAdIds, force: forceRefresh, current, adVideo: videoTable.adVideo, progress, elapsed, stopped });
  const allAds = allAdIds.map(id => creativeCache[id]).filter(Boolean);

  // only the creatives of this load (the cache keeps every creative read since the process started)
  const hdThumbMap = {};
  for (const ad of allAds) {
    const cid = ad.creative?.id;
    if (cid && twThumbCache[cid]) hdThumbMap[cid] = twThumbCache[cid];
  }

  // only video ads go on (same rule as the Video format in groupByVideo): an ad with video plays can
  // still be a catalog, image or carousel ad, which the table would only hide
  const isVideoAd = r => {
    const c = creativeCache[r.ad_id]?.creative;
    if (c) return c.object_type === 'VIDEO';
    const up = videoTable.adVideo?.[r.ad_id];
    return !!((up && videoTable.byVideo?.[up]) || videoTable.byAd?.[r.ad_id]);
  };
  const videoRows = currRows.filter(isVideoAd);

  progress(`Processing data... [${elapsed()}]`);
  const grouped = visibleTo(v, groupByVideo(videoRows, creativeCache, hdThumbMap, videoTable));
  const videoCount    = grouped.filter(c => c.format === 'Video').length;
  const imageCount    = grouped.filter(c => c.format === 'Image').length;
  const carouselCount = grouped.filter(c => c.format === 'Carousel').length;
  const missingCount  = grouped.filter(c => !c.format).length;
  const result = {
    creatives: { current: grouped },
    period:    { current },
    cached_at: new Date().toISOString(),
  };
  progress(`Done [${elapsed()}]`);
  const debug = {
    account: accountId,
    period: current,
    refresh: forceRefresh,
    insights:  { source: insightsSource, raw: rawRows.length, formAds: formRows.length, otherVideoAds: otherRows.length },
    ads:       { cached: cachedAdsBefore, fetched: allAdIds.length - cachedAdsBefore, video: videoRows.length, notVideo: currRows.length - videoRows.length },
    bigquery:  { status: videoTable.status, videos: Object.keys(videoTable.byVideo).length, ads: Object.keys(videoTable.byAd).length },
    thumbs:    { total: Object.keys(hdThumbMap).length },
    creatives: { total: grouped.length, video: videoCount, image: imageCount, carousel: carouselCount, missing: missingCount },
    elapsedMs: Date.now() - startTime,
  };
  send({ debug });
  send({ result });
}

// ── Start ─────────────────────────────────────────────────────────────────────

if (require.main === module) {
  const PORT = process.env.PORT || 3000;
  app.listen(PORT, () => console.log(`Meta Ads Dashboard running on http://localhost:${PORT}`));
}

// Export for testing
module.exports = {
  reelPosterFromPluginHtml,
  authEnabled,
  signSession,
  verifySession,
  checkPassword,
  visibleTo,
  ownsFile,
  dateStr,
  periodFromQuery,
  findPurchaseAction,
  sumActionValue,
  sumActionByType,
  aggregateMetrics,
  groupByVideo,
  indexVideoTable,
  creativeFromMedia,
  hasVideoPlays,
};
