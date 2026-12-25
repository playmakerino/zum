// Local runs read keys from D:\keys (one file per key); on Render they are env vars and these files do not exist.
require('dotenv').config({ path: 'D:/keys/.env.triplewhale' });
const express = require('express');
const path    = require('path');
const { twSql, dateRangeError } = require('./meta');
const { revenueByCreatedMonth } = require('./products');

// Meta Ads trends from Triple Whale (pixel_joined_tvf, Triple Attribution 7 days, one SQL call grouped by day).
const SHOP_TZ = 'America/New_York'; // Triple Whale event_date is in the shop's time zone
const CACHE_MS = 10 * 60 * 1000;

const app = express();
app.use(express.static(path.join(__dirname, 'public')));

const rangeCache = {};       // "start|end" → { at, settled, body }
const productCache = {};     // "start|end" → { at, settled, body }

const todayInShop = () => new Intl.DateTimeFormat('en-CA', { timeZone: SHOP_TZ }).format(new Date());
// A range is final (cached for good) only when it ends at least SETTLED_DAYS before today: Triple Whale
// fills a day in for some hours after it ends, and every default range ends yesterday.
const SETTLED_DAYS = 2;
function isSettled(end) {
  const d = new Date(todayInShop() + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() - SETTLED_DAYS);
  return end < d.toISOString().slice(0, 10);
}

// Campaign groups by name (user 2026-12-17): TC by type ("TC | Prd" also covers "TC | Prds"),
// IC by the bid tag in its name (B31 = bid cap, RO3 / .RO2.8 = ROAS goal, C24 = cost cap; no bid tag = auto bid: "HV" = high value, else high volume),
// DABA = any other name holding "DABA" ("(DABA) | YR", "WW CA | DABA Signature"), Ret = names starting "Ret" (user 2026-12-17), other = the rest.
const SEGMENTS = [
  ['daba', 'DABA'],
  ['ic_b', 'IC · Bid cap'], ['ic_ro', 'IC · ROAS goal'], ['ic_c', 'IC · Cost cap'], ['ic_hvol', 'IC · High volume'], ['ic_hvalue', 'IC · High value'],
  ['tc_prd', 'TC · Prd'], ['tc_moc', 'TC · Moc'], ['tc_img', 'TC · Img'], ['tc_vid', 'TC · Vid'], ['tc_other', 'TC · Other'],
  ['ret', 'Ret'],
  ['other', 'Other'],
];

// One call: Meta rows of pixel_joined_tvf (spend, impressions, clicks match ads_table) with revenue and
// orders by Triple Attribution, 7-day window (user 2026-12-17), per day and campaign group.
function twQuery(start, end) {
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
    startsWith(campaign_name, 'IC') AND match(campaign_name, '(^|[^A-Za-z])HV([^A-Za-z]|$)'), 'ic_hvalue',
    startsWith(campaign_name, 'IC'), 'ic_hvol',
    positionCaseInsensitive(campaign_name, 'DABA') > 0, 'daba',
    startsWith(campaign_name, 'Ret'), 'ret',
    'other') AS seg,
  sum(spend) AS spend, sum(impressions) AS imp, sum(clicks) AS clk,
  sum(order_revenue) AS rev, sum(orders_quantity) AS ord
FROM pixel_joined_tvf()
WHERE channel = 'facebook-ads' AND model = 'Triple Attribution' AND attribution_window = '7_days'
  AND event_date BETWEEN '${start}' AND '${end}'
GROUP BY d, seg`;
}

const zero = () => ({ spend: 0, imp: 0, clk: 0, rev: 0, ord: 0 });
function add(t, r) { for (const k of ['spend', 'imp', 'clk', 'rev', 'ord']) t[k] += Number(r[k]) || 0; }

// rows → one entry per day (every day of the range, empty days = 0): all = whole account,
// seg = { <campaign group>: same fields }
function buildDays(rows, start, end) {
  const days = {};
  for (let d = new Date(start + 'T00:00:00Z'); d <= new Date(end + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + 1)) {
    const k = d.toISOString().slice(0, 10);
    days[k] = { date: k, all: zero(), seg: Object.fromEntries(SEGMENTS.map(([s]) => [s, zero()])) };
  }
  for (const r of rows) {
    const day = days[r.d];
    if (!day) continue;
    add(day.all, r);
    if (day.seg[r.seg]) add(day.seg[r.seg], r);
  }
  return Object.values(days);
}

app.get('/api/data', async (req, res) => {
  const { start, end } = req.query;
  const bad = dateRangeError(start, end);
  if (bad) return res.status(400).json({ error: bad });
  const key = `${start}|${end}`;
  const hit = rangeCache[key];
  // a range read when it was already settled does not change any more; any other read is cached 10 minutes
  const fresh = hit && (hit.settled || Date.now() - hit.at < CACHE_MS);
  if (fresh && req.query.refresh !== '1') return res.json(hit.body);
  try {
    const settled = isSettled(end); // before the read: a day that settles during it was read unsettled
    const rows = await twSql(twQuery(start, end), start, end);
    const days = buildDays(rows, start, end);
    const body = { start, end, days, segments: SEGMENTS, updatedAt: new Date().toISOString() };
    rangeCache[key] = { at: Date.now(), settled, body };
    res.json(body);
  } catch (err) {
    res.status(502).json({ error: 'Triple Whale request failed', detail: err.message });
  }
});

// Meta revenue by product created month; its own call, so a Shopify failure leaves the other cards alone
app.get('/api/products', async (req, res) => {
  const { start, end } = req.query;
  const bad = dateRangeError(start, end);
  if (bad) return res.status(400).json({ error: bad });
  const key = `${start}|${end}`;
  const hit = productCache[key];
  const fresh = hit && (hit.settled || Date.now() - hit.at < CACHE_MS);
  if (fresh && req.query.refresh !== '1') return res.json(hit.body);
  try {
    const settled = isSettled(end);
    const body = { start, end, months: await revenueByCreatedMonth(twSql, start, end) };
    productCache[key] = { at: Date.now(), settled, body };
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

module.exports = { app, buildDays, twQuery, SEGMENTS, isSettled };
