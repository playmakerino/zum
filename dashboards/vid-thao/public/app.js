// Strip server-sent "[1.2s]" suffix; the popup runs its own timer.
const STRIP_TIMER_RE = /\s*\[[\d.]+s\]\s*$/;

let _loadTimer = null;
function startLoadTimer() {
  stopLoadTimer();
  const start = performance.now();
  $$('.load-timer').forEach(el => el.textContent = '0s');
  _loadTimer = setInterval(() => {
    const s = Math.floor((performance.now() - start) / 1000);
    $$('.load-timer').forEach(el => el.textContent = s + 's');
  }, 1000);
}
function stopLoadTimer() {
  if (_loadTimer) { clearInterval(_loadTimer); _loadTimer = null; }
}

// API error logging
function logApiError(context, err, extra = {}) {
  console.group(`[API Error] ${context}`);
  console.error('Message:', err?.message || err);
  if (extra.url !== undefined)        console.error('URL:', extra.url);
  if (extra.status !== undefined)     console.error('Status:', extra.status, extra.statusText || '');
  if (extra.body !== undefined)       console.error('Response body:', extra.body);
  if (extra.detail !== undefined)     console.error('Detail:', extra.detail);
  if (extra.elapsedMs !== undefined)  console.error('Elapsed:', extra.elapsedMs + 'ms');
  if (err?.stack)                     console.error('Stack:', err.stack);
  console.groupEnd();
}

const state = {
  ready: false,
  creatives: { current: [], period: null },
  sort: { creatives: { key: 'spend', dir: 1 } },
  filters: { creatives: {} },
  pageLimit: { creatives: PAGE_SIZE },
};

// Table config
const TABLES = {
  creatives: {
    cols: 13,
    // a click anywhere on a row with a video opens the viewer (i = index in state.rendered)
    row: (r, i) => `<tr${canPlay(r) ? ` class="row-play" onclick="openVideo(${i})"` : ''}><td>${thumb(r)}</td><td class="td-name col-fill">${esc(r.ad_name)}</td>${createdCell(r)}${metrics(r)}</tr>`
  }
};

const isVideo = r => (r.format || '').toLowerCase() === 'video';

// Cache: one saved result per date range ('since_until')
const cacheKey = (t, d) => `meta_cache_${t}_${d}`;
const saveCache = (t, d, v) => {
  const save = () => localStorage.setItem(cacheKey(t, d), JSON.stringify(v));
  try { save(); } catch {
    // storage full: drop the saved results of the other ranges, then try once more
    try {
      Object.keys(localStorage).filter(k => /^meta_cache_(creatives|debug)_/.test(k) && !k.endsWith('_' + d)).forEach(k => localStorage.removeItem(k));
      save();
    } catch {}
  }
};
const loadCache = (t, d) => { try { return JSON.parse(localStorage.getItem(cacheKey(t, d))); } catch { return null; } };

// Show the result saved in this browser for the range; false when there is none.
function showSaved(key) {
  const cached = loadCache('creatives', key);
  if (!cached) return false;
  state.creatives = { ...cached, current: (cached.current || []).filter(isVideo) };
  renderTable('creatives');
  showCacheTime(cached.cached_at);
  renderDebug(loadCache('debug', key));
  return true;
}

// Date range picker (shared.js DateRange, Shopify Analytics picker); the choice is kept in this browser
// its footer button is Load Data while the chosen range has no saved result (or is the one on screen)
const dateRange = DateRange.mount($('dateRange'), {
  storageKey: 'vidthao_range', onChange: onPeriodChange,
  isLoaded: r => !!loadCache('creatives', r.key), onLoad: () => fetchAll(),
  tip: ['Load Data', 'Reloads spend, sales, video views and creatives from Triple Whale in a few seconds. Triple Whale runs a few hours behind Ads Manager.'],
});
const rangeKey = () => dateRange.get().key;

// Metrics in the side panel: unticked = column hidden (kept in this browser).
// pos = the column's 1-based position in the header row.
// column descriptions: the ⓘ of the column in the Controls panel (Shopify shows none on the column name)
const COL_TIPS = {
  created_on: 'Date the video was added, from BigQuery. A row that groups several ads shows the earliest.',
  spend: 'Amount spent on the ads that use this video',
  roas: 'Purchase value divided by spend',
  cpr: 'Spend divided by purchases',
  aov: 'Purchase value divided by purchases',
  cr: 'Purchases divided by clicks',
  cpm: 'Spend per 1,000 impressions',
  ctr: 'Clicks divided by impressions',
  cpc: 'Spend divided by clicks',
  video_3sec_rate: '3-second video plays divided by impressions',
  thruplay_rate: 'ThruPlays divided by video plays',
};
// fmt = how a filter value is typed: money "$", pct "%", ratio "x" (Shopify filter fields)
const METRIC_COLS = [
  ['created_on', 'Created', 'date'], ['spend', 'Spend', 'money'], ['roas', 'ROAS', 'ratio'], ['cpr', 'CPR', 'money'],
  ['aov', 'AOV', 'money'], ['cr', 'CR', 'pct'], ['cpm', 'CPM', 'money'], ['ctr', 'CTR', 'pct'], ['cpc', 'CPC', 'money'],
  ['video_3sec_rate', '3s/Impr', 'pct'], ['thruplay_rate', 'ThruPlay', 'pct'],
].map(([key, label, fmt], i) => ({ key, label, kind: fmt === 'date' ? 'date' : 'number', fmt, pos: i + 3, tip: COL_TIPS[key] }));
let hiddenCols = (() => { try { return JSON.parse(localStorage.getItem('vidthao_hidden_cols')) || []; } catch { return []; } })();
function renderMetricPanel() {
  ReportPanel.section($('metricSec'), {
    title: 'Metrics', options: METRIC_COLS,
    value: new Set(METRIC_COLS.filter(c => !hiddenCols.includes(c.key)).map(c => c.key)),
    onChange: shown => {
      hiddenCols = METRIC_COLS.filter(c => !shown.has(c.key)).map(c => c.key);
      try { localStorage.setItem('vidthao_hidden_cols', JSON.stringify(hiddenCols)); } catch {}
      renderMetricPanel();
    },
  });
  hideColumns('creativesTable', METRIC_COLS.filter(c => hiddenCols.includes(c.key)).map(c => c.pos));
}
renderMetricPanel();
// Filters (Controls panel): ad name contains, created date, every metric; Submitted by only for
// admin (a submitter's table holds only their own videos)
function mountFilters(admin) {
  ReportPanel.filters($('filterSec'), { type: 'creatives', fields: [
    { key: 'ad_name', label: 'Video', kind: 'text' }, // the name shown = the ad with the most spend
    ...(admin ? [{ key: 'submitted_by', label: 'Submitted by', kind: 'select', options: submitterOptions }] : []),
    ...METRIC_COLS,
  ] });
}
ReportPanel.toggle($('controlsBtn'), $('reportLayout'), 'vidthao_controls');

// ── Login (server.js: one password per submitter, admin sees all) ────────────
// Results saved in this browser belong to the user who loaded them: another user logging in here
// clears them, so a submitter never sees rows saved by admin.
function clearSavedResults() {
  try { Object.keys(localStorage).filter(k => k.startsWith('meta_cache_')).forEach(k => localStorage.removeItem(k)); } catch {}
}
function showLogin(msg) {
  $('loginView').hidden = false;
  $('userChip').hidden = true;
  $('loginError').hidden = !msg;
  $('loginError').textContent = msg || '';
  $('loginName').focus();
}
async function login(e) {
  e.preventDefault();
  const btn = $('loginBtn');
  btn.disabled = true;
  try {
    const res = await fetch('/api/login', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: $('loginName').value, password: $('loginPassword').value }),
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) return showLogin(body.error || `HTTP ${res.status}`);
    $('loginPassword').value = '';
    $('loginView').hidden = true;
    startSession(body);
  } catch (err) {
    showLogin(err.message);
  } finally {
    btn.disabled = false;
  }
}
// user name button: opens a menu with Log out (like Shopify "More actions")
function setUserMenu(open) {
  $('userChip').classList.toggle('open', open);
  $('userMenu').hidden = !open;
  $('userBtn').setAttribute('aria-expanded', open);
}
function toggleUserMenu(e) {
  e.stopPropagation();
  setUserMenu($('userMenu').hidden);
}
document.addEventListener('click', e => { if (!e.target.closest('#userChip')) setUserMenu(false); });
document.addEventListener('keydown', e => { if (e.key === 'Escape') setUserMenu(false); });

async function logout() {
  setUserMenu(false);
  await fetch('/api/logout', { method: 'POST' }).catch(() => {});
  clearSavedResults();
  state.filters.creatives = {}; // the next user starts without this user's filters
  onPeriodChange();
  showLogin();
}
let configLoaded = Promise.resolve();
async function loadConfig() {
  try {
    const res = await fetch('/api/config');
    if (!res.ok) {
      const body = await res.text().catch(() => null);
      logApiError('GET /api/config', new Error(`HTTP ${res.status}`), { url: '/api/config', status: res.status, statusText: res.statusText, body });
    } else {
      const cfg = await res.json();
      state.ready = !!cfg.hasTripleWhaleKey;
    }
  } catch (err) {
    logApiError('GET /api/config', err, { url: '/api/config' });
  }
}
// a logged-in user (or everyone, when no passwords are set): read the config, show their saved result
function startSession(me) {
  configLoaded = loadConfig(); // only Load Data waits for it (fetchAll): the saved result shows without it
  let prev = null;
  try { prev = localStorage.getItem('vidthao_user'); } catch {}
  const who = me.user || '*';
  if (prev !== who) { clearSavedResults(); try { localStorage.setItem('vidthao_user', who); } catch {} }
  $('userChip').hidden = !me.user;
  $('userName').textContent = me.user || '';
  mountFilters(me.admin);
  // Opening the page never calls Meta: show the result saved in this browser, else an empty
  // table with the "Load Data" hint (user choice 2026-10-14)
  onPeriodChange();
}

// Init
window.addEventListener('DOMContentLoaded', async () => {
  let me = null;
  try {
    const res = await fetch('/api/me');
    if (res.ok) me = await res.json();
  } catch (err) {
    logApiError('GET /api/me', err, { url: '/api/me' });
  }
  if (me?.authEnabled && !me.user) return showLogin();
  startSession(me || { admin: true });
});

// Swap to the saved result of the chosen range, or clear the table when there is none.
function onPeriodChange() {
  if (showSaved(rangeKey())) return;
  state.creatives = { current: [], period: null };
  state.pageLimit.creatives = PAGE_SIZE;
  $('creativesBody').innerHTML = ''; // hint shows in the card footer (data-empty)
  showCacheTime(null);
  buildTotalRow('creatives', []);
  renderDebug(null);
}

function showCacheTime(iso) {
  const el = $('cachedAt');
  if (!iso) { el.textContent = ''; return; }
  el.textContent = refreshedText(iso);
}

function renderDebug(d) {
  const el = $('debugLine');
  if (!el) return;
  if (!d) { el.textContent = ''; return; }
  // one part per step, in the order loadDashboard (server.js) runs them; same pattern on all three
  // dashboards (user's wording 2026-11-03; the full telemetry is in the console: showDebug)
  const ins = d.insights, c = d.creatives, bq = d.bigquery;
  if (ins.formAds == null) { el.textContent = `${c.video} video ids`; return; } // saved before 2026-10-15
  const parts = [
    `${ins.raw} ads from Triple Whale`,
    // every video ever sent through the TC Vid form (media.video_submitter), not only this period
    bq?.status === 'ok' ? `${bq.videos} video ids from BigQuery` : `BigQuery ${bq?.status}`,
    `${ins.formAds} ads with BigQuery videos, ${ins.otherVideoAds} ads with video plays`,
    d.ads?.video != null && `${d.ads.video} actual video ads`, // non-video ads dropped on the server
    `${c.video} video ids`, // 1 row per video id (groupByVideo)
  ];
  el.textContent = parts.filter(Boolean).join(' · ');
}

function showDebug(d) {
  console.log('[dashboard]', d);
  renderDebug(d);
  saveCache('debug', rangeKey(), d);
}

function fmtDateLabel(d) {
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
}

// Fetch
async function fetchAll() {
  await configLoaded;
  if (!state.ready)
    return toast('Backend not configured (TRIPLE_WHALE_API_KEY missing)', 'error');

  const range = dateRange.get();

  // Show loading overlay
  const wrap = $('creativesTable').closest('.table-wrap');
  let ov = wrap.querySelector('.load-overlay');
  if (!ov) { ov = document.createElement('div'); ov.className = 'load-overlay'; wrap.appendChild(ov); }
  ov.innerHTML = `<div class="load-popup"><div class="load-status">Connecting...</div><div class="load-timer">0s</div></div>`;
  ov.style.display = 'flex';
  startLoadTimer();
  lockLoadButtons(true);

  const startTime = performance.now();
  const url = `/api/dashboard?since=${range.since}&until=${range.until}&refresh=1`;
  try {
    const res = await fetch(url);
    if (res.status === 401) { // the login expired or a password changed
      stopLoadTimer();
      $$('.load-overlay').forEach(el => el.style.display = 'none');
      return showLogin('Please log in again');
    }
    if (!res.ok) throw await httpError(res);

    let data = null;
    await readSSE(res, j => {
      if (j.progress) {
        const msg = j.progress.replace(STRIP_TIMER_RE, '');
        $$('.load-status').forEach(el => el.textContent = msg);
      }
      if (j.debug) showDebug(j.debug);
      if (j.result) data = j.result;
      if (j.error) {
        const err = new Error(j.error);
        err.detail = j.detail;
        err.elapsedMs = j.elapsedMs;
        throw err;
      }
    });
    if (!data) throw new Error('No data received');

    const fullCreatives = { current: data.creatives.current, period: data.period, cached_at: data.cached_at };
    saveCache('creatives', range.key, fullCreatives);
    state.creatives = { ...fullCreatives, current: fullCreatives.current.filter(isVideo) };

    renderTable('creatives');
    showCacheTime(data.cached_at);

    stopLoadTimer();
    $$('.load-overlay').forEach(el => el.style.display = 'none');
    const elapsed = ((performance.now() - startTime) / 1000).toFixed(1);
    toast(`Loaded ${state.creatives.current.length} video creatives in ${elapsed}s`, 'success');
  } catch (err) {
    stopLoadTimer();
    $$('.load-overlay').forEach(el => el.style.display = 'none');
    logApiError('GET /api/dashboard', err, {
      url,
      status: err.status,
      statusText: err.statusText,
      body: err.body,
      detail: err.detail,
      elapsedMs: err.elapsedMs,
    });
    const detailStr = formatErrorDetail(err.detail);
    const statusStr = err.status ? ` (HTTP ${err.status})` : '';
    toast(`Error${statusStr}: ${err.message}${detailStr ? ': ' + detailStr : ''}`, 'error');
    if (!state.creatives.current.length) $('creativesBody').innerHTML = empty(TABLES.creatives.cols); // else the rows on screen stay
  } finally {
    lockLoadButtons(false);
  }
}

// Data helpers
function enrichRow(row) {
  const clicks = parseFloat(row.clicks || 0);
  return {
    ...row,
    roas: parseFloat(row.roas || 0),
    cpr: parseFloat(row.cpr || 0),
    aov: parseFloat(row.aov || 0),
    cr: clicks ? parseFloat(row.purchase_count || 0) / clicks * 100 : 0,
    created_on: localDay(row.created_at),
  };
}

// Render
function renderTable(type) {
  const cfg = TABLES[type];
  const { key, dir } = state.sort[type];
  const sorted = state[type].current.map(enrichRow).sort((a, b) => (parseFloat(b[key] || 0) - parseFloat(a[key] || 0)) * dir);

  const filtered = applyFilters(type, sorted);
  const limit = state.pageLimit[type];
  const page = filtered.slice(0, limit);

  state.rendered = page;
  let html = page.map((r, i) => cfg.row(r, i)).join('');
  if (filtered.length > limit) {
    html += `<tr class="show-more-row"><td colspan="${cfg.cols}"><button class="btn-show-more" onclick="showMore('${type}')">Show more (${filtered.length - limit} remaining)</button></td></tr>`;
  }
  $(type + 'Body').innerHTML = html || empty(cfg.cols);

  $$(`#${type}Table thead th`).forEach(th => {
    th.classList.toggle('sorted', th.dataset.sort === key);
    th.classList.toggle('asc', th.dataset.sort === key && dir === -1);
  });
  buildTotalRow(type, filtered);
  fitTable();
}

// Submitted by = a list filter in the Controls panel (who sent the video through the form, from BigQuery)
function submitterOptions() {
  const rows = state.creatives?.current || [];
  const names = [...new Set(rows.map(r => r.submitted_by).filter(Boolean))].sort();
  return [...names.map(n => ({ key: n, label: n })), ...(rows.some(r => !r.submitted_by) ? [{ key: '__none__', label: '(no email)' }] : [])];
}

function totals(rows) {
  const s = k => rows.reduce((a, r) => a + parseFloat(r[k] || 0), 0);
  const spend = s('spend'), impr = s('impressions'), clicks = s('clicks');
  const pc = s('purchase_count'), pv = s('purchase_value');
  const v3sec = s('video_3sec_views');
  const vthru = s('video_thruplays');
  const vplays = s('video_plays');
  return {
    spend,
    roas: spend ? pv / spend : 0,
    cpr:  pc ? spend / pc : 0,
    aov:  pc ? pv / pc : 0,
    cr:   clicks ? pc / clicks * 100 : 0,
    cpm: impr ? spend / impr * 1000 : 0,
    ctr:  impr ? clicks / impr * 100 : 0,
    cpc:  clicks ? spend / clicks : 0,
    video_3sec_rate: impr   ? v3sec  / impr   * 100 : 0,
    thruplay_rate:   vplays ? vthru  / vplays * 100 : 0,
  };
}

// Total row sits in <thead> right under the column names (like Shopify's Summary row),
// so it sticks with the header while the page scrolls.
function buildTotalRow(type, filtered) {
  const thead = document.querySelector(`#${type}Table thead`);
  thead.querySelector('.total-row')?.remove();
  if (filtered.length === 0) return;
  const tr = document.createElement('tr');
  tr.className = 'total-row';
  tr.innerHTML = `<td colspan="2">Summary</td><td class="td-metric"></td>${metrics(totals(filtered))}`;
  thead.appendChild(tr);
}

// Helpers
// Created = the video's date from BigQuery (form submit, else ad.info), shown as the local day
const localDay = iso => { const d = iso ? new Date(iso) : null; return d && !isNaN(d) ? d.getFullYear() * 10000 + (d.getMonth() + 1) * 100 + d.getDate() : 0; };
const createdCell = r => `<td class="td-metric">${r.created_on ? fmtDay(r.created_on) : '–'}</td>`;
const fmtF = n => parseFloat(parseFloat(n || 0).toFixed(2)).toString();
const fmtMoney = n => '$' + parseFloat(n || 0).toLocaleString('en-US', { minimumFractionDigits: 0, maximumFractionDigits: 2 });
const fmtMoneyInt = n => '$' + Math.round(parseFloat(n || 0)).toLocaleString('en-US');
const fmtPctInt = v => Math.round(parseFloat(v || 0)) + '%';

// Thumbnail = the ad's thumbnail from Triple Whale (read again on Load Data; a thumbnail changed in
// Ads Manager shows once Triple Whale syncs, a few hours later). A broken thumbnail falls back to the
// Drive thumbnail of the original file.
// drive.google.com/thumbnail loads in browsers; lh3.googleusercontent.com answers 429 to pages that send a Referer
const DRIVE_THUMB = id => `https://drive.google.com/thumbnail?id=${encodeURIComponent(id)}&sz=w480`;
// the original mp4 goes through our server (browsers are refused by drive.usercontent.google.com)
const DRIVE_MP4 = id => `/api/drive-video/${encodeURIComponent(id)}`;
const DRIVE_VIEW = id => `https://drive.google.com/file/d/${encodeURIComponent(id)}/view`;
const DRIVE_DOWNLOAD = id => `https://drive.usercontent.google.com/download?id=${encodeURIComponent(id)}&export=download&confirm=t`;
// the ad's reel through Facebook's video plugin: plays without a Facebook login, no Meta API call
const REEL_EMBED = (url, w, h) => `https://www.facebook.com/plugins/video.php?href=${encodeURIComponent(url)}&show_text=false&width=${w}&height=${h}`;
const canPlay = r => !!(r.reel_url || r.drive_file_id || r.mp4_url);

// the reel's poster frame through our server (read from Facebook's video plugin, no Meta call)
const REEL_THUMB = url => { const id = String(url || '').match(/\/reel\/(\d+)/)?.[1]; return id ? `/api/reel-thumb/${id}` : ''; };

// Thumbnail order: reel poster → Triple Whale (or Meta) thumbnail → Drive thumbnail; each failure tries the next one
function thumb(r) {
  const srcs = [REEL_THUMB(r.reel_url), r.thumbnail_url, r.drive_thumb_id ? DRIVE_THUMB(r.drive_thumb_id) : ''].filter(Boolean);
  if (!srcs.length) return `<div class="thumb-placeholder">${PLACEHOLDER_SVG}</div>`;
  const hover = r.is_catalog ? '' : ' onmouseenter="showThumbPreview(event)" onmouseleave="hideThumbPreview()"';
  return `<img class="thumb" src="${esc(srcs[0])}" data-fallback="${esc(srcs.slice(1).join(' '))}"${hover} alt="" loading="lazy" onerror="thumbError(this)">`;
}
function thumbError(img) {
  const [next, ...rest] = (img.dataset.fallback || '').split(' ').filter(Boolean);
  if (next) { img.dataset.fallback = rest.join(' '); img.src = next; return; }
  const div = document.createElement('div');
  div.className = 'thumb-placeholder';
  div.innerHTML = PLACEHOLDER_SVG;
  img.replaceWith(div);
}

// ── Video viewer = Shopify Content → Files viewer (measured 2026-10-14) ─────────
// The ad's reel when there is one; otherwise the original file from Drive (free, no Meta call);
// otherwise Triple Whale's mp4 (a 360x640 preview, link does not expire; Details says so).
const fmtSize = n => n >= 1e6 ? (n / 1e6).toFixed(2) + ' MB' : (n / 1e3).toFixed(1) + ' kB';

function openVideo(i) {
  const r = state.rendered?.[i];
  if (!r || !canPlay(r)) return;
  hideThumbPreview();
  const src = r.drive_file_id ? DRIVE_MP4(r.drive_file_id) : r.mp4_url;
  const driveThumb = r.drive_thumb_id ? DRIVE_THUMB(r.drive_thumb_id) : '';
  const viewer = $('videoViewer');
  const token = String(Date.now());
  viewer.dataset.token = token;

  $('viewerTitle').textContent = r.ad_name || '';
  const download = r.drive_file_id ? DRIVE_DOWNLOAD(r.drive_file_id) : r.mp4_url;
  $('viewerDownload').href = download || '#';
  $('viewerDownload').style.display = download ? '' : 'none'; // a reel with no Drive file and no mp4
  $('viName').textContent = r.ad_name || '';
  // Details: only the date when the reel plays; otherwise like Shopify ("JPG • 1600 × 2000 • 521.8 kB"):
  // MP4 • size × size • duration • file size, each part filled in as it becomes known.
  // The Drive file is only a backup of the original: its own section, "Google Drive • 5.2 MB", links to Drive.
  const fmt = { size: '', dims: '', dur: '' };
  const showFormat = () => {
    const preview = !r.drive_file_id && 'Triple Whale preview';
    $('viFormat').textContent = r.reel_url ? '' : ['MP4', fmt.dims, fmt.dur, fmt.size, preview].filter(Boolean).join(' • ');
    $('viFormat').hidden = !!r.reel_url;
    $('viBackup').textContent = ['Google Drive', fmt.size].filter(Boolean).join(' • ');
  };
  $('viBackupSec').hidden = !r.drive_file_id;
  $('viBackup').href = r.drive_file_id ? DRIVE_VIEW(r.drive_file_id) : '#';
  showFormat();
  if (r.drive_file_id) {
    fetch(DRIVE_MP4(r.drive_file_id), { method: 'HEAD' }).then(res => {
      const n = +res.headers.get('content-length');
      if (n && viewer.dataset.token === token) { fmt.size = fmtSize(n); showFormat(); }
    }).catch(() => {});
  }
  $('viAdded').textContent = r.created_at ? 'Added ' + fmtDateLabel(new Date(r.created_at)) : '';
  $('viAdded').hidden = !r.created_at;
  $('viSubmitter').textContent = r.submitted_by || '';
  $('viSubmitterSec').hidden = !r.submitted_by;
  // Thumbnail: the ad's thumbnail from Triple Whale when there is one, else the Drive file's
  // thumbnail; the label says which.
  viewer.dataset.driveThumb = driveThumb;
  $('viThumbSec').hidden = !(r.thumbnail_url || driveThumb);
  if (r.thumbnail_url) showViewerThumb(r.thumbnail_url, 'tw'); else showViewerThumb(driveThumb, 'drive');
  const ads = r.ad_count || 1;
  $('viUsedIn').textContent = `${ads} ${ads === 1 ? 'ad' : 'ads'}`;

  const v = $('viewerVideo');
  const reel = $('viewerReel');
  v.hidden = !!r.reel_url;
  reel.hidden = !r.reel_url;
  viewer.classList.add('open');
  document.body.style.overflow = 'hidden';
  if (r.reel_url) {
    // the plugin draws at the size in its URL: fit a 9:16 frame into the stage
    const box = reel.parentElement;
    const h = Math.max(200, Math.min(box.clientHeight - 24, Math.round((box.clientWidth - 24) * 16 / 9)));
    const w = Math.round(h * 9 / 16);
    reel.width = w;
    reel.height = h;
    reel.src = REEL_EMBED(r.reel_url, w, h);
    return;
  }
  // the poster gives the player its shape before the video loads; the Drive thumbnail keeps the video's ratio
  v.poster = driveThumb || r.thumbnail_url || '';
  v.onloadedmetadata = () => {
    if (viewer.dataset.token !== token) return;
    fmt.dims = v.videoWidth ? `${v.videoWidth} × ${v.videoHeight}` : '';
    const s = Math.round(v.duration || 0);
    fmt.dur = s ? `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}` : '';
    showFormat();
  };
  v.src = src;
  v.play().catch(() => {});
}
function closeVideo() {
  const v = $('viewerVideo');
  $('viewerReel').removeAttribute('src'); // stops the reel
  v.pause();
  v.removeAttribute('src');
  v.load(); // drops the stream
  $('videoViewer').classList.remove('open');
  document.body.style.overflow = '';
}
const THUMB_SOURCE = { tw: '(Triple Whale)', drive: '(Google Drive)' };
function showViewerThumb(url, source) {
  const t = $('viThumb');
  t.dataset.source = url ? source : '';
  $('viThumbSource').textContent = url ? THUMB_SOURCE[source] : '';
  if (url) { t.src = url; t.hidden = false; } else { t.removeAttribute('src'); t.hidden = true; }
}
// a broken thumbnail (e.g. an expired Meta link in a result saved before 2026-11-03) → the Drive
// thumbnail; a broken Drive one → no image
function viewerThumbError(img) {
  const drive = $('videoViewer').dataset.driveThumb;
  if (img.dataset.source !== 'drive' && drive) showViewerThumb(drive, 'drive');
  else showViewerThumb('', '');
}

document.addEventListener('keydown', e => {
  if (e.key === 'Escape' && $('videoViewer')?.classList.contains('open')) closeVideo();
});

const _thumbPreview = (() => {
  const el = document.createElement('img');
  el.style.cssText = 'display:none;position:fixed;border-radius:7px;border:1px solid #e8e8eb;box-shadow:0 8px 24px rgba(15,15,16,.12);z-index:9998;background:#fff;pointer-events:none';
  el.onerror = () => { el.style.display = 'none'; };
  document.body.appendChild(el);
  return el;
})();

function showThumbPreview(e) {
  const src = e.target.src;
  const rect = e.target.getBoundingClientRect();
  // the image's own aspect ratio (no crop): 240px tall, smaller if the viewport is too small for it
  _thumbPreview.onload = function() { placeThumbPreview(rect); };
  // same src again fires no load event
  if (_thumbPreview.src === src && _thumbPreview.complete && _thumbPreview.naturalWidth) placeThumbPreview(rect);
  else _thumbPreview.src = src;
}

function placeThumbPreview(rect) {
  const ratio = (_thumbPreview.naturalWidth / _thumbPreview.naturalHeight) || 0.8;
  let h = Math.min(240, window.innerHeight - 24);
  let w = Math.round(h * ratio);
  if (w > window.innerWidth - 24) { w = window.innerWidth - 24; h = Math.round(w / ratio); }
  _thumbPreview.style.width = w + 'px';
  _thumbPreview.style.height = h + 'px';
  let top  = rect.top + rect.height / 2 - h / 2;
  let left = rect.right + 10;
  if (left + w > window.innerWidth) left = rect.left - w - 10;
  if (left < 4) left = 4;
  if (top + h > window.innerHeight) top = window.innerHeight - h - 4;
  if (top < 4) top = 4;
  _thumbPreview.style.top = top + 'px';
  _thumbPreview.style.left = left + 'px';
  _thumbPreview.style.display = 'block';
}

function hideThumbPreview() {
  _thumbPreview.onload = null; // an image still loading must not show itself after the mouse left
  _thumbPreview.style.display = 'none';
}
document.addEventListener('click', hideThumbPreview);

function metrics(row) {
  return [
    [row.spend, fmtMoneyInt],
    [row.roas, v => fmtF(v) + 'x'],
    [row.cpr, fmtMoneyInt],
    [row.aov, fmtMoneyInt],
    [row.cr, v => fmtF(v) + '%'],
    [row.cpm, fmtMoneyInt],
    [row.ctr, v => fmtF(v) + '%'],
    [row.cpc, fmtMoney],
    [row.video_3sec_rate, fmtPctInt],
    [row.thruplay_rate,   fmtPctInt],
  ].map(([c, f]) => `<td class="td-metric">${f(c)}</td>`).join('');
}
