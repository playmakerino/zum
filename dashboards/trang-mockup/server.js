// Local runs read keys from D:\keys (one file per key); on Render they are env vars and these files do not exist.
require('dotenv').config({ path: ['meta-token', 'meta-ad-account', 'port', 'triplewhale'].map(k => 'D:/keys/.env.' + k) });
const express   = require('express');
const path      = require('path');
const { findPurchaseAction, fetchAdRows, fetchAdMedia, twSql, sseLoad } = require('./meta');

const app = express();
app.use(express.static(path.join(__dirname, 'public')));

const DAYS = 30;
const MIN_SPEND_VALID_FORMAT = 1;   // ads with [Print-Type_Mockup] name need more than this spend
const MIN_SPEND_ANY_NAME     = 100; // other ads qualify only above this spend

// ── In-memory caches ─────────────────────────────────────────────────────────
// Render free has no persistent disk (restart/spin-down wipes files), so caches
// live in memory only and last as long as the process.
const mediaCache    = new Map(); // ad_id → fetchAdMedia entry (Triple Whale files do not expire)
const insightsCache = {}; // 'since_until' → { current: rows }

// ── Helpers ──────────────────────────────────────────────────────────────────

function dateStr(daysAgo) {
  const d = new Date();
  d.setDate(d.getDate() - daysAgo);
  return d.toISOString().split('T')[0];
}

// Ad name format: [PrintID-TypeID-MockupID] with MockupID like AB_CD_12 (from 2026-12-03);
// older ads use [PrintID-TypeID_MockupID] with MockupID like AB-CD-12. Both are read; the mockup ID
// is returned with _ so the two forms of one mockup add up to one row.
function extractPrintId(adName) {
  const m = (adName || '').match(/^\[([^-]+)/);
  return m ? m[1] : adName || 'unknown';
}

function extractMockupId(adName) {
  const m = (adName || '').match(/^\[[^-\]]+-[^-_\]]+[-_]([^\]]+)\]/);
  return m ? m[1].replace(/-/g, '_') : 'unknown';
}

function hasValidFormat(adName) {
  return /^\[[^-\]]+-[^-_\]]+[-_][^\]]+\]/.test(adName || '');
}

// Catalog ads are left out of the dashboard. Triple Whale has no catalog flag and types catalog ads and
// multi-asset ads alike as 'dynamic' (one catalog ad as 'link'), so the name decides: our own ads carry
// a [Print-Type] tag, catalog ads do not. Checked against Meta product_set_id on 2026-11-06:
// 16 of 16 catalog ads and 9 of 9 other 'dynamic' ads came out right.
function isCatalogAd(type, adName) {
  return (type === 'dynamic' || type === 'link') && !/\[[^\]-]+-[^\]]+\]/.test(adName || '');
}

// "Created" column: Triple Whale has no ad creation date, so this is the campaign's creation date
// (user's choice 2026-11-16; right for TC ads, one campaign per submit, early for ads added to an
// old campaign). YYYY-MM-DD per ad id.
async function fetchCreatedDates({ since, until }) {
  const rows = await twSql(`SELECT toString(ad_id) AS ad_id, min(campaign_created_at) AS c
FROM ads_table
WHERE channel = 'facebook-ads' AND event_date BETWEEN '${since}' AND '${until}' AND spend > 0
GROUP BY ad_id`, since, until);
  return new Map(rows.filter(r => r.c).map(r => [String(r.ad_id), String(r.c).slice(0, 10)]));
}

// Earliest creation date among a group's ads ('' when none is known)
function earliestCreated(rows) {
  return rows.map(r => r.created || '').filter(Boolean).sort()[0] || '';
}

function computeMetrics(entry, rows) {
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
}

function groupByMockup(rows) {
  const map = {};
  for (const row of rows) {
    const mockupId = extractMockupId(row.ad_name);
    if (mockupId === 'unknown') continue;
    const printId  = extractPrintId(row.ad_name);
    if (!map[mockupId]) map[mockupId] = { mockup_id: mockupId, _rows: [], _printIds: new Set() };
    map[mockupId]._rows.push(row);
    map[mockupId]._printIds.add(printId);
  }
  return Object.values(map).map(({ _rows, _printIds, ...entry }) => {
    entry.print_count = _printIds.size;
    // Pick the thumbnail from the highest-spend ad that actually has an image
    // (always within this mockup group, so the mockup is always correct; the print may differ).
    // Falls back to the overall top-spend ad only when no ad in the group has an image.
    const withThumb = _rows.filter(r => r.thumbnail_url);
    const pickFrom = withThumb.length ? withThumb : _rows;
    const topAd = pickFrom.reduce((best, r) => parseFloat(r.spend || 0) > parseFloat(best.spend || 0) ? r : best, pickFrom[0]);
    entry.thumbnail_url = topAd?.thumbnail_url || null;
    entry.is_catalog = !!topAd?.is_catalog;
    entry.created = earliestCreated(_rows);
    computeMetrics(entry, _rows);
    return entry;
  });
}

// "By Image" tab: one row per image (Meta image hash, read from the Triple Whale file name), summing
// every ad/creative that uses the same image. Creatives without a hash (multi-asset) fall back to creative id.
function groupByImage(rows) {
  const map = {};
  for (const row of rows) {
    const c = row.creative;
    const id = c?.image_hash || c?.id || row.ad_id;
    if (!map[id]) {
      map[id] = {
        image_hash:    c?.image_hash || null,
        creative_id:   c?.id || null,
        thumbnail_url: c?.thumbnail_url || null,
        is_catalog:    !!c?.is_catalog,
        ad_name:       row.ad_name || '',
        _creatives:    new Set(),
        _rows:         [],
      };
    }
    const g = map[id];
    if (c?.id) g._creatives.add(c.id);
    if (!g.thumbnail_url && c?.thumbnail_url) g.thumbnail_url = c.thumbnail_url;
    g._rows.push(row);
  }
  return Object.values(map).map(({ _rows, _creatives, ...entry }) => {
    entry.creative_count = _creatives.size;
    entry.created = earliestCreated(_rows);
    computeMetrics(entry, _rows);
    return entry;
  });
}

// ── Routes ───────────────────────────────────────────────────────────────────

app.get('/api/config', (req, res) => {
  res.json({
    hasTripleWhaleKey: !!process.env.TRIPLE_WHALE_API_KEY, // a load reads only Triple Whale
  });
});

// GET /api/dashboard — SSE with progress updates; a second request joins the running load
// (see sseLoad in meta.js)
app.get('/api/dashboard', (req, res) => {
  if (!process.env.TRIPLE_WHALE_API_KEY) return res.status(400).json({ error: 'Missing TRIPLE_WHALE_API_KEY' });
  const current = periodFromQuery(req.query);
  if (!current) return res.status(400).json({ error: 'Bad date range' });
  const forceRefresh = req.query.refresh === '1';
  sseLoad(res, `${current.since}_${current.until} refresh=${forceRefresh}`, ctx => loadDashboard({ current, forceRefresh, ...ctx }));
});

// since/until from the date picker (?since=YYYY-MM-DD&until=YYYY-MM-DD), else the last DAYS days.
// null when the dates are bad.
function periodFromQuery(q) {
  const re = /^\d{4}-\d{2}-\d{2}$/;
  if (q.since || q.until) return re.test(q.since) && re.test(q.until) && q.since <= q.until ? { since: q.since, until: q.until } : null;
  return { since: dateStr(DAYS), until: dateStr(0) };
}

async function loadDashboard({ current, forceRefresh, progress, send, elapsed }) {
  // 1. Ad metrics for the chosen range from Triple Whale
  const cacheKey = `${current.since}_${current.until}`;
  const ic = insightsCache[cacheKey];
  let currRows;
  if (!forceRefresh && ic) {
    currRows = ic.current;
    progress(`Using cached ad data (${currRows.length} rows) [${elapsed()}]`);
  } else {
    progress(`Reading ads from Triple Whale... [${elapsed()}]`);
    const [rows, created] = await Promise.all([fetchAdRows(current), fetchCreatedDates(current)]);
    currRows = rows.map(r => ({ ...r, created: created.get(r.ad_id) || '' }));
    insightsCache[cacheKey] = { current: currRows };
  }

  // 2. Collect qualified ads: valid format with spend > $1 OR spend > $100.
  const adSpendMap = {};
  const adNameMap = {};
  for (const r of currRows) {
    if (!r.ad_id) continue;
    adSpendMap[r.ad_id] = parseFloat(r.spend) || 0;
    adNameMap[r.ad_id] = r.ad_name || '';
  }
  const uniqueAdIds = Object.keys(adSpendMap);
  const isQualified = id => {
    const spend = adSpendMap[id] || 0;
    return (hasValidFormat(adNameMap[id]) && spend > MIN_SPEND_VALID_FORMAT) || spend > MIN_SPEND_ANY_NAME;
  };
  const allAdIds = uniqueAdIds.filter(isQualified);
  const validFmtCount = allAdIds.filter(id => hasValidFormat(adNameMap[id])).length;
  const highSpendCount = allAdIds.length - validFmtCount;

  // 3. Creative, image and thumbnail per ad from Triple Whale (Load Data reads every ad again:
  // editing an ad in Ads Manager attaches a new creative)
  const missingIds = forceRefresh ? allAdIds : allAdIds.filter(id => !mediaCache.has(id));
  if (missingIds.length > 0) {
    progress(`Reading creatives of ${missingIds.length} ads... [${elapsed()}]`);
    const media = await fetchAdMedia(missingIds, current.since, current.until);
    for (const [id, m] of media) mediaCache.set(id, m);
  } else {
    progress(`All ${allAdIds.length} ads already cached [${elapsed()}]`);
  }

  // 4. Build creative map. Triple Whale types catalog ads and multi-asset ads alike as 'dynamic':
  // both count as catalog (no hover preview, their thumbnail is only 500px).
  const creativeMap = {};
  for (const id of allAdIds) {
    const m = mediaCache.get(id);
    if (!m) continue;
    creativeMap[id] = {
      id:            m.creative_id,
      object_type:   m.type,
      is_catalog:    m.type === 'dynamic',
      image_hash:    m.image_key,
      thumbnail_url: m.image_url,
    };
  }

  const attachThumb = rows => rows.map(r => {
    const cm = creativeMap[r.ad_id];
    return { ...r, thumbnail_url: cm?.thumbnail_url || null, is_catalog: !!cm?.is_catalog };
  });
  const attachCreative = rows => rows.map(r => ({ ...r, creative: creativeMap[r.ad_id] || null }));

  // 5. Group and build response
  // Video ads have their own dashboard (vid-thao).
  const isLeftOut = (id, name) => {
    const type = creativeMap[id]?.object_type;
    return type === 'video' || isCatalogAd(type, name);
  };
  const leftOutCount = allAdIds.filter(id => isLeftOut(id, adNameMap[id])).length;
  const spendRows = currRows.filter(r => parseFloat(r.spend || 0) > 0 && !isLeftOut(r.ad_id, r.ad_name));
  const qualifiedRows = spendRows.filter(r => r.ad_id && isQualified(r.ad_id));
  const creativesGrouped = groupByImage(attachCreative(qualifiedRows));
  const result = {
    mockups: {
      current:  groupByMockup(attachThumb(spendRows)),
    },
    creatives: {
      current:  creativesGrouped,
    },
    period:    { current },
    cached_at: new Date().toISOString(),
    stats: { // read by the load log in public/app.js
      insights: { rows: currRows.length },
      qualifiedRows: qualifiedRows.length, creativesOut: creativesGrouped.length,
      kept: { named: validFmtCount, highSpend: highSpendCount - leftOutCount },
    },
  };
  send({ result });
}

if (require.main === module) {
  const PORT = process.env.PORT || 3000;
  app.listen(PORT, () => console.log(`Mockup Dashboard running on http://localhost:${PORT}`));
}

module.exports = { dateStr, periodFromQuery, earliestCreated, findPurchaseAction, extractPrintId, extractMockupId, hasValidFormat, isCatalogAd, groupByMockup, groupByImage };
