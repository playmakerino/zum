// Local runs read keys from D:\keys (one file per key); on Render they are env vars and these files do not exist.
require('dotenv').config({ path: ['triplewhale', 'meta-token'].map(k => 'D:/keys/.env.' + k) });
const express = require('express');
const path    = require('path');
const { getCredentials, fetchByIds, twSql } = require('./meta');
const { revenueByCreatedMonth } = require('./products');

// Meta Ads trends from Triple Whale (ads_table, hourly rows, one SQL call grouped by day).
// Catalog ads: Triple Whale has no catalog flag, so the creatives Triple Whale types as
// 'dynamic' or 'link' are looked up on Meta once (product_set_id set = catalog ad) and cached.
// Ads typed 'image' / 'video' were never catalog ads in the samples checked (2026-10-28).
const SHOP_TZ = 'America/New_York'; // Triple Whale event_date is in the shop's time zone
const CACHE_MS = 10 * 60 * 1000;

const app = express();
app.use(express.static(path.join(__dirname, 'public')));

const rangeCache = {};       // "start|end" → { at, body }
const productCache = {};     // "start|end" → { at, body }
const catalogCache = new Map(); // creative_id → true / false

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const todayInShop = () => new Intl.DateTimeFormat('en-CA', { timeZone: SHOP_TZ }).format(new Date());

function twQuery(start, end) {
  return `SELECT toString(event_date) AS d,
  startsWith(campaign_name, 'TC | ') AS tc,
  if(ad_type IN ('dynamic','link'), ifNull(creative_id, ''), '') AS ck,
  sum(spend) AS spend, sum(impressions) AS imp, sum(clicks) AS clk,
  sum(conversion_value) AS rev, sum(conversions) AS ord
FROM ads_table
WHERE channel = 'facebook-ads' AND event_date BETWEEN '${start}' AND '${end}'
GROUP BY d, tc, ck`;
}

// Campaign groups by name (user 2026-12-17): TC by type ("TC | Prd" also covers "TC | Prds"),
// IC by the bid tag in its name (B31 = bid cap, RO3 / .RO2.8 = ROAS goal, C24 = cost cap, none = no tag),
// DABA = any other name holding "DABA" ("(DABA) | YR", "WW CA | DABA Signature"). Everything else is left out.
const SEGMENTS = [
  ['daba', 'DABA'],
  ['ic_b', 'IC · Bid cap'], ['ic_ro', 'IC · ROAS goal'], ['ic_c', 'IC · Cost cap'], ['ic_none', 'IC · No bid tag'],
  ['tc_prd', 'TC · Prd'], ['tc_moc', 'TC · Moc'], ['tc_img', 'TC · Img'], ['tc_vid', 'TC · Vid'], ['tc_other', 'TC · Other'],
];
function segQuery(start, end) {
  return `SELECT toString(event_date) AS d,
  multiIf(
    startsWith(campaign_name, 'TC | Prd'), 'tc_prd',
    startsWith(campaign_name, 'TC | Moc'), 'tc_moc',
    startsWith(campaign_name, 'TC | Img'), 'tc_img',
    startsWith(campaign_name, 'TC | Vid'), 'tc_vid',
    startsWith(campaign_name, 'TC | '), 'tc_other',
    startsWith(campaign_name, 'IC') AND match(campaign_name, '\\|\\s*\\.?RO[0-9]'), 'ic_ro',
    startsWith(campaign_name, 'IC') AND match(campaign_name, '\\|\\s*\\.?B[0-9]'), 'ic_b',
    startsWith(campaign_name, 'IC') AND match(campaign_name, '\\|\\s*\\.?C[0-9]'), 'ic_c',
    startsWith(campaign_name, 'IC'), 'ic_none',
    positionCaseInsensitive(campaign_name, 'DABA') > 0, 'daba',
    '') AS seg,
  sum(spend) AS spend, sum(conversion_value) AS rev
FROM ads_table
WHERE channel = 'facebook-ads' AND event_date BETWEEN '${start}' AND '${end}'
GROUP BY d, seg`;
}
// rows → days[i].seg = { <segment>: { spend, rev } } for every segment
function addSegments(days, rows) {
  const byDate = Object.fromEntries(days.map(d => {
    d.seg = Object.fromEntries(SEGMENTS.map(([k]) => [k, { spend: 0, rev: 0 }]));
    return [d.date, d];
  }));
  for (const r of rows) {
    const t = byDate[r.d]?.seg[r.seg];
    if (!t) continue;
    t.spend += Number(r.spend) || 0;
    t.rev += Number(r.rev) || 0;
  }
  return days;
}

// creative ids not in the cache → Meta (50 per batch request). Ids Meta does not return stay
// uncached and count as "rest"; their number goes back as catalogUnknown.
async function resolveCatalog(ids) {
  const missing = ids.filter(id => id && !catalogCache.has(id));
  if (!missing.length) return 0;
  const { token } = getCredentials();
  if (!token) return missing.length;
  const got = await fetchByIds(token, missing, 'product_set_id');
  for (const c of got) catalogCache.set(String(c.id), !!c.product_set_id);
  return missing.filter(id => !catalogCache.has(id)).length;
}

const zero = () => ({ spend: 0, imp: 0, clk: 0, rev: 0, ord: 0 });
function add(t, r) { for (const k of ['spend', 'imp', 'clk', 'rev', 'ord']) t[k] += Number(r[k]) || 0; }

// rows → one entry per day (every day of the range, empty days = 0) with 5 groups
function buildDays(rows, start, end) {
  const days = {};
  for (let d = new Date(start + 'T00:00:00Z'); d <= new Date(end + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + 1)) {
    const k = d.toISOString().slice(0, 10);
    days[k] = { date: k, all: zero(), tc: zero(), nontc: zero(), cat: zero(), rest: zero() };
  }
  for (const r of rows) {
    const day = days[r.d];
    if (!day) continue;
    const tc = r.tc === true || r.tc === 1 || r.tc === '1' || r.tc === 'true';
    add(day.all, r);
    add(tc ? day.tc : day.nontc, r);
    add(r.ck && catalogCache.get(String(r.ck)) ? day.cat : day.rest, r);
  }
  return Object.values(days);
}

app.get('/api/data', async (req, res) => {
  const { start, end } = req.query;
  if (!DATE_RE.test(start || '') || !DATE_RE.test(end || '') || start > end)
    return res.status(400).json({ error: 'Bad date range' });
  const key = `${start}|${end}`;
  const hit = rangeCache[key];
  // a range that ends before today does not change any more; today's data is cached 10 minutes
  const fresh = hit && (end < todayInShop() || Date.now() - hit.at < CACHE_MS);
  if (fresh && req.query.refresh !== '1') return res.json(hit.body);
  try {
    const rows = await twSql(twQuery(start, end), start, end);
    const catalogUnknown = await resolveCatalog([...new Set(rows.map(r => String(r.ck || '')).filter(Boolean))]);
    const segRows = await twSql(segQuery(start, end), start, end); // after the first call: parallel calls risk 429
    const days = addSegments(buildDays(rows, start, end), segRows);
    const body = { start, end, days, segments: SEGMENTS, catalogUnknown, updatedAt: new Date().toISOString() };
    rangeCache[key] = { at: Date.now(), body };
    res.json(body);
  } catch (err) {
    res.status(502).json({ error: 'Triple Whale request failed', detail: err.message });
  }
});

// Meta revenue by product created month; its own call, so a Shopify failure leaves the other cards alone
app.get('/api/products', async (req, res) => {
  const { start, end } = req.query;
  if (!DATE_RE.test(start || '') || !DATE_RE.test(end || '') || start > end)
    return res.status(400).json({ error: 'Bad date range' });
  const key = `${start}|${end}`;
  const hit = productCache[key];
  const fresh = hit && (end < todayInShop() || Date.now() - hit.at < CACHE_MS);
  if (fresh && req.query.refresh !== '1') return res.json(hit.body);
  try {
    const body = { start, end, months: await revenueByCreatedMonth(twSql, start, end) };
    productCache[key] = { at: Date.now(), body };
    res.json(body);
  } catch (err) {
    res.status(502).json({ error: 'Product revenue failed', detail: err.message });
  }
});

app.get('/api/today', (req, res) => res.json({ today: todayInShop() }));

if (require.main === module) {
  const PORT = process.env.PORT || 3003;
  app.listen(PORT, () => console.log(`Ads trends running on http://localhost:${PORT}`));
}

module.exports = { app, buildDays, twQuery, segQuery, addSegments, SEGMENTS, catalogCache };
