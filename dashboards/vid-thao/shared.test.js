// Tests for public/shared.js (the copy of dashboards/shared/shared.js). It is a browser script with no
// exports, so it is loaded as it is into a vm context where every browser object is a stand-in that
// accepts any call. "Now" is fixed per test through the context's Date.
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const SRC = fs.readFileSync(path.join(__dirname, 'public', 'shared.js'), 'utf8');

// stand-in for document, window, matchMedia...: any property is the stand-in again, any call returns it
function standIn() {
  const any = new Proxy(function () {}, {
    get: (t, k) => (k === 'then' || k === 'fonts' ? undefined
      : k === Symbol.toPrimitive ? () => 0
      : k === Symbol.iterator ? function* () {} : any),
    set: () => true,
    apply: () => any,
    construct: () => any,
    getOwnPropertyDescriptor: () => undefined,
  });
  return any;
}

// shared.js with the clock stopped at `now` (an instant, ISO with Z). pick('name') reads a top-level const.
function load(now = '2026-11-19T17:00:00Z') {
  const at = Date.parse(now);
  class FixedDate extends Date {
    constructor(...a) { if (a.length) super(...a); else super(at); }
    static now() { return at; }
  }
  const any = standIn();
  const ctx = {
    window: any, document: any, localStorage: any, matchMedia: any, addEventListener: any,
    ResizeObserver: any, MutationObserver: any, HTMLSelectElement: any, getComputedStyle: any,
    console: { error() {}, warn() {}, log() {} },
    setTimeout, clearTimeout, TextDecoder, Date: FixedDate,
  };
  vm.createContext(ctx);
  vm.runInContext(SRC, ctx, { filename: 'shared.js' });
  ctx.pick = name => vm.runInContext(name, ctx);
  return ctx;
}
// since / until of a date range rule at a given instant
const range = (rule, now) => {
  const r = load(now).pick('DateRange').resolve(rule);
  return [r.since, r.until];
};
const NOON = 'T17:00:00Z'; // midday in New York, the same day everywhere from UTC-11 to UTC+6
const lastMonths = (day, n, today = true) => range({ mode: 'last', n, unit: 'months', today }, day + NOON);

describe('DateRange.resolve: Last N months', () => {
  test('the day is cut to the length of the target month', () => {
    expect(lastMonths('2026-03-31', 1)).toEqual(['2026-02-28', '2026-03-31']);
    expect(lastMonths('2026-03-30', 1)).toEqual(['2026-02-28', '2026-03-30']);
    expect(lastMonths('2026-03-29', 1)).toEqual(['2026-02-28', '2026-03-29']);
    expect(lastMonths('2026-05-31', 1)).toEqual(['2026-04-30', '2026-05-31']);
    expect(lastMonths('2026-05-31', 3)).toEqual(['2026-02-28', '2026-05-31']);
    expect(lastMonths('2026-12-31', 1)).toEqual(['2026-11-30', '2026-12-31']);
  });

  test('February of a leap year has 29 days', () => {
    expect(lastMonths('2028-03-31', 1)).toEqual(['2028-02-29', '2028-03-31']);
    expect(lastMonths('2028-02-29', 12)).toEqual(['2027-02-28', '2028-02-29']);
    expect(lastMonths('2029-02-28', 12)).toEqual(['2028-02-28', '2029-02-28']);
  });

  test('a day that exists in the target month is kept', () => {
    expect(lastMonths('2026-03-28', 1)).toEqual(['2026-02-28', '2026-03-28']);
    expect(lastMonths('2026-03-15', 1)).toEqual(['2026-02-15', '2026-03-15']);
    expect(lastMonths('2026-12-31', 2)).toEqual(['2026-10-31', '2026-12-31']);
  });

  test('counting back over the start of the year', () => {
    expect(lastMonths('2026-01-31', 1)).toEqual(['2025-12-31', '2026-01-31']);
    expect(lastMonths('2026-01-31', 2)).toEqual(['2025-11-30', '2026-01-31']);
    expect(lastMonths('2026-03-31', 13)).toEqual(['2025-02-28', '2026-03-31']);
  });

  test('"Include today" off ends the range yesterday, the start does not move', () => {
    expect(lastMonths('2026-03-31', 1, false)).toEqual(['2026-02-28', '2026-03-30']);
  });
});

describe('DateRange.resolve: other rules', () => {
  const NOV19 = '2026-11-19' + NOON;

  test('Last 30 days on Nov 19 = Oct 20 to Nov 19; without today it ends Nov 18', () => {
    expect(range({ mode: 'last', n: 30, unit: 'days', today: true }, NOV19)).toEqual(['2026-10-20', '2026-11-19']);
    expect(range({ mode: 'last', n: 30, unit: 'days', today: false }, NOV19)).toEqual(['2026-10-20', '2026-11-18']);
  });

  test('Last N weeks', () => {
    expect(range({ mode: 'last', n: 2, unit: 'weeks', today: true }, NOV19)).toEqual(['2026-11-05', '2026-11-19']);
  });

  test('a count that is not a number from 1 is read as 1', () => {
    for (const n of [0, -5, NaN, undefined, '', 'x', 0.4]) {
      expect(range({ mode: 'last', n, unit: 'days', today: true }, NOV19)).toEqual(['2026-11-18', '2026-11-19']);
    }
    expect(range({ mode: 'last', n: 2.9, unit: 'days', today: true }, NOV19)).toEqual(['2026-11-17', '2026-11-19']);
  });

  test('labels and key', () => {
    const DR = load(NOV19).pick('DateRange');
    expect(DR.resolve({ mode: 'last', n: 1, unit: 'months', today: true }).label).toBe('Last 1 month');
    expect(DR.resolve({ mode: 'last', n: 3, unit: 'months', today: true }).label).toBe('Last 3 months');
    expect(DR.resolve({ mode: 'last', n: 1, unit: 'days', today: true }).label).toBe('Last 1 day');
    expect(DR.resolve({ mode: 'today' })).toEqual({ since: '2026-11-19', until: '2026-11-19', label: 'Today', key: '2026-11-19_2026-11-19' });
    expect(DR.resolve({ mode: 'yesterday' })).toMatchObject({ since: '2026-11-18', until: '2026-11-18', label: 'Yesterday' });
    expect(DR.resolve({ mode: 'quarter', y: 2026, q: 2 }).label).toBe('Q2 2026');
    expect(DR.resolve({ mode: 'custom', since: '2026-11-07', until: '2026-11-07' }).label).toBe('Nov 7, 2026');
  });

  test('"today" is the day in New York, not the viewer\'s or the UTC day', () => {
    // 03:00 UTC on Nov 20 is still Nov 19, 22:00, in New York
    expect(range({ mode: 'today' }, '2026-11-20T03:00:00Z')).toEqual(['2026-11-19', '2026-11-19']);
    // 05:30 UTC is 00:30 in New York: the new day has started
    expect(range({ mode: 'today' }, '2026-11-20T05:30:00Z')).toEqual(['2026-11-20', '2026-11-20']);
    // in summer New York is 4 hours behind UTC
    expect(range({ mode: 'today' }, '2026-07-01T03:59:00Z')).toEqual(['2026-06-30', '2026-06-30']);
    expect(range({ mode: 'today' }, '2026-07-01T04:01:00Z')).toEqual(['2026-07-01', '2026-07-01']);
  });

  test('period to date', () => {
    expect(range({ mode: 'todate', period: 'week' }, NOV19)).toEqual(['2026-11-15', '2026-11-19']); // Nov 19, 2026 is a Thursday
    expect(range({ mode: 'todate', period: 'month' }, NOV19)).toEqual(['2026-11-01', '2026-11-19']);
    expect(range({ mode: 'todate', period: 'quarter' }, NOV19)).toEqual(['2026-10-01', '2026-11-19']);
    expect(range({ mode: 'todate', period: 'year' }, NOV19)).toEqual(['2026-01-01', '2026-11-19']);
  });

  test('a quarter: whole when it is over, up to today when it is running', () => {
    expect(range({ mode: 'quarter', y: 2026, q: 1 }, NOV19)).toEqual(['2026-01-01', '2026-03-31']);
    expect(range({ mode: 'quarter', y: 2026, q: 3 }, NOV19)).toEqual(['2026-07-01', '2026-09-30']);
    expect(range({ mode: 'quarter', y: 2026, q: 4 }, NOV19)).toEqual(['2026-10-01', '2026-11-19']);
    expect(range({ mode: 'quarter', y: 2025, q: 4 }, NOV19)).toEqual(['2025-10-01', '2025-12-31']);
  });

  test('custom range: an end after today is cut to today, a start after the end is cut to the end', () => {
    expect(range({ mode: 'custom', since: '2026-11-01', until: '2026-11-10' }, NOV19)).toEqual(['2026-11-01', '2026-11-10']);
    expect(range({ mode: 'custom', since: '2026-11-01', until: '2026-12-25' }, NOV19)).toEqual(['2026-11-01', '2026-11-19']);
    expect(range({ mode: 'custom', since: '2026-11-25', until: '2026-12-25' }, NOV19)).toEqual(['2026-11-19', '2026-11-19']);
    expect(range({ mode: 'custom', since: '2026-11-10', until: '2026-11-01' }, NOV19)).toEqual(['2026-11-01', '2026-11-01']);
  });
});

describe('section 0 helpers', () => {
  const S = load();

  test('dateNum and numIso turn a day into a number and back', () => {
    const dateNum = S.pick('dateNum'), numIso = S.pick('numIso');
    expect(dateNum('2026-11-19')).toBe(20261119);
    expect(dateNum('2026-11-19T08:00:00+0000')).toBe(20261119);
    for (const v of ['', null, undefined, '19/11/2026', '2026-1-9']) expect(dateNum(v)).toBe(0);
    expect(numIso(20261119)).toBe('2026-11-19');
    expect(numIso(0)).toBe('');
  });

  test('esc', () => {
    const esc = S.pick('esc');
    expect(esc('<a href="x">&</a>')).toBe('&lt;a href=&quot;x&quot;&gt;&amp;&lt;/a&gt;');
    expect(esc(null)).toBe('');
    expect(esc(0)).toBe('0');
  });

  test('formatErrorDetail: text, an object with a message, any other object', () => {
    expect(S.formatErrorDetail(null)).toBe('');
    expect(S.formatErrorDetail('')).toBe('');
    expect(S.formatErrorDetail('Token has expired')).toBe('Token has expired');
    expect(S.formatErrorDetail({ message: 'code 1: failed', status: 'Job Failed' })).toBe('code 1: failed');
    expect(S.formatErrorDetail({ a: 1 })).toBe('{"a":1}');
    expect(S.formatErrorDetail(404)).toBe('404');
  });

  test('httpError: the server\'s { error, detail } when it sent JSON, else the HTTP status', async () => {
    const res = (status, statusText, text) => ({ status, statusText, text: async () => text });
    const a = await S.httpError(res(400, 'Bad Request', '{"error":"Bad date range","detail":"x"}'));
    expect(a.message).toBe('Bad date range');
    expect(a.status).toBe(400);
    expect(a.detail).toBe('x');
    const b = await S.httpError(res(502, 'Bad Gateway', '<html>'));
    expect(b.message).toBe('HTTP 502 Bad Gateway');
    expect(b.body).toBe('<html>');
    const c = await S.httpError({ status: 500, statusText: 'Internal Server Error', text: async () => { throw new Error('gone'); } });
    expect(c.message).toBe('HTTP 500 Internal Server Error');
    expect(c.body).toBeNull();
  });

  test('readSSE: one message per "data:" line, also when a line arrives in two parts; a broken line is skipped', async () => {
    const enc = new TextEncoder();
    const parts = ['data: {"progress":"a"}\n\ndata: {"pro', 'gress":"b"}\n\n: ping\ndata: not json\n\ndata: {"result":1}\n\n'];
    const reader = { read: async () => (parts.length ? { done: false, value: enc.encode(parts.shift()) } : { done: true }) };
    const got = [];
    await S.readSSE({ body: { getReader: () => reader } }, m => got.push(m));
    expect(got).toEqual([{ progress: 'a' }, { progress: 'b' }, { result: 1 }]);
  });
});

describe('applyFilters', () => {
  const rows = [
    { name: 'Blue romper', status: 'ACTIVE', spend: 120.5, created: 20261101 },
    { name: 'Pink pajama', status: 'PAUSED', spend: 40, created: 20261115 },
    { name: 'Socks', status: '', spend: 0, created: 0 },
  ];
  const names = filters => {
    const S = load();
    S.state = { filters: { ads: filters } };
    return S.applyFilters('ads', rows).map(r => r.name);
  };

  test('no filter: every row', () => {
    expect(names({})).toEqual(['Blue romper', 'Pink pajama', 'Socks']);
  });

  test('list filters, with __none__ for an empty value', () => {
    expect(names({ status: { kind: 'select', op: 'is', val1: 'ACTIVE' } })).toEqual(['Blue romper']);
    expect(names({ status: { kind: 'select', op: 'isOneOf', val1: ['PAUSED', '__none__'] } })).toEqual(['Pink pajama', 'Socks']);
    expect(names({ status: { kind: 'select', op: 'isNot', val1: 'ACTIVE' } })).toEqual(['Pink pajama', 'Socks']);
  });

  test('text filters ignore capitals', () => {
    expect(names({ name: { kind: 'text', op: 'contains', val1: 'P' } })).toEqual(['Blue romper', 'Pink pajama']);
    expect(names({ name: { kind: 'text', op: 'notContains', val1: 'p' } })).toEqual(['Socks']);
    expect(names({ name: { kind: 'text', op: 'eq', val1: 'socks' } })).toEqual(['Socks']);
    expect(names({ name: { kind: 'text', op: 'ne', val1: 'socks' } })).toEqual(['Blue romper', 'Pink pajama']);
  });

  test('number filters', () => {
    expect(names({ spend: { kind: 'number', op: 'gt', val1: 40 } })).toEqual(['Blue romper']);
    expect(names({ spend: { kind: 'number', op: 'gte', val1: 40 } })).toEqual(['Blue romper', 'Pink pajama']);
    expect(names({ spend: { kind: 'number', op: 'lt', val1: 40 } })).toEqual(['Socks']);
    expect(names({ spend: { kind: 'number', op: 'between', val1: 1, val2: 100 } })).toEqual(['Pink pajama']);
    expect(names({ spend: { kind: 'number', op: 'eq', val1: 120.5 } })).toEqual(['Blue romper']);
    expect(names({ spend: { kind: 'number', op: 'ne', val1: 120.5 } })).toEqual(['Pink pajama', 'Socks']);
  });

  test('a date filter never matches a row with no date', () => {
    expect(names({ created: { kind: 'date', op: 'lt', val1: 20261110 } })).toEqual(['Blue romper']);
    expect(names({ created: { kind: 'date', op: 'gte', val1: 20261101 } })).toEqual(['Blue romper', 'Pink pajama']);
  });

  test('several filters: a row must pass all of them', () => {
    expect(names({ status: { kind: 'select', op: 'isOneOf', val1: ['ACTIVE', 'PAUSED'] }, spend: { kind: 'number', op: 'lt', val1: 100 } })).toEqual(['Pink pajama']);
  });
});
