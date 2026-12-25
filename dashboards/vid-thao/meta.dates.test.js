// More tests for the date handling of meta.js (the copy of dashboards/shared/meta.js next to server.js):
// the date range check and how a long range is read from Triple Whale in 92-day pieces.
// No Triple Whale calls: axios is mocked.
jest.mock('axios');
const axios = require('axios');
const meta = require('./meta');

afterEach(() => jest.resetAllMocks());

describe('dateRangeError', () => {
  test('one day, and a start on the first allowed day', () => {
    expect(meta.dateRangeError('2026-12-25', '2026-12-25')).toBeNull();
    expect(meta.dateRangeError('2020-01-01', '2020-01-01')).toBeNull();
    expect(meta.dateRangeError('2019-12-31', '2019-12-31')).toBe('Date range starts before 2020-01-01');
  });

  test('400 days is the longest range, also across a leap day', () => {
    expect(meta.dateRangeError('2027-12-01', '2029-01-03')).toBeNull(); // 400 days, Feb 29, 2028 inside
    expect(meta.dateRangeError('2027-12-01', '2029-01-04')).toBe('Date range is longer than 400 days');
    expect(meta.dateRangeError('2020-01-01', '2026-12-25')).toBe('Date range is longer than 400 days');
  });

  test('anything that is not two YYYY-MM-DD texts in order is a bad range', () => {
    const bad = [
      ['2026-12-25', '2026-12-24'],
      ['', ''], [null, null], [undefined, undefined],
      [20260101, 20260131],
      ['2026-01-01T00:00', '2026-01-31'],
      ['2026-01-01 ', '2026-01-31'],
      ['2026/01/01', '2026/01/31'],
      ['01-01-2026', '31-01-2026'],
      ['2026-01-01', { toString: () => '2026-01-31' }],
      ['2026-00-10', '2026-01-10'],
      ['2026-01-32', '2026-02-01'],
    ];
    for (const [a, b] of bad) expect(meta.dateRangeError(a, b)).toBe('Bad date range');
  });

  test('a day the month does not have is a bad range', () => {
    expect(meta.dateRangeError('2026-02-30', '2026-03-05')).toBe('Bad date range');
    expect(meta.dateRangeError('2026-02-01', '2026-02-29')).toBe('Bad date range'); // 2026 is not a leap year
    expect(meta.dateRangeError('2026-04-01', '2026-04-31')).toBe('Bad date range');
    expect(meta.dateRangeError('2028-02-01', '2028-02-29')).toBeNull(); // 2028 is
  });
});

describe('fetchAdRows: pieces of a long range', () => {
  beforeAll(() => { process.env.TRIPLE_WHALE_API_KEY = 'test-key'; });
  afterAll(() => { delete process.env.TRIPLE_WHALE_API_KEY; });
  const isStatus = q => /ad_effective_status/.test(q);
  // Triple Whale answers with answer(from, kind), kind = 'status' | 'metrics'
  const tw = answer => axios.post.mockImplementation(async (url, body) => ({ data: answer(body.period.startDate, isStatus(body.query) ? 'status' : 'metrics') || [] }));
  // the pieces asked for, oldest first, once each
  const pieces = () => [...new Set(axios.post.mock.calls.map(c => `${c[1].period.startDate}..${c[1].period.endDate}`))];

  test('92 days is one piece, 93 days is two', async () => {
    tw(() => []);
    await meta.fetchAdRows({ since: '2026-01-01', until: '2026-04-02' });
    expect(pieces()).toEqual(['2026-01-01..2026-04-02']);
    jest.resetAllMocks();
    tw(() => []);
    await meta.fetchAdRows({ since: '2026-01-01', until: '2026-04-03' });
    expect(pieces()).toEqual(['2026-01-01..2026-04-02', '2026-04-03..2026-04-03']);
  });

  test('400 days: 5 pieces that follow each other with no gap and no shared day', async () => {
    tw(() => []);
    await meta.fetchAdRows({ since: '2025-11-21', until: '2026-12-25' });
    expect(pieces()).toEqual([
      '2025-11-21..2026-02-20', '2026-02-21..2026-05-23', '2026-05-24..2026-08-23', '2026-08-24..2026-11-23', '2026-11-24..2026-12-25',
    ]);
    expect(axios.post).toHaveBeenCalledTimes(10); // metrics + status per piece
  });

  test('each query carries its own piece in the SQL and in period', async () => {
    tw(() => []);
    await meta.fetchAdRows({ since: '2026-01-01', until: '2026-04-03' });
    for (const [, body] of axios.post.mock.calls) {
      expect(body.query).toContain(`event_date BETWEEN '${body.period.startDate}' AND '${body.period.endDate}'`);
    }
  });

  test('numbers of an ad are summed over the pieces; the first name found is kept', async () => {
    tw((from, kind) => (kind === 'status' ? [{ ad_id: 'a1', status: 'ACTIVE' }]
      : from === '2026-01-01' ? [{ ad_id: 'a1', ad_name: '', sp: '1.5', imp: 10, clk: 1, ord: 1, rev: 20, v3: 3, tp: 2, vp: 4 }]
      : [{ ad_id: 'a1', ad_name: 'Name B', sp: 2.5, imp: 5, clk: 2, ord: 0, rev: null, v3: 1, tp: 1, vp: 1 }]));
    const rows = await meta.fetchAdRows({ since: '2026-01-01', until: '2026-04-03' });
    expect(rows).toEqual([{
      ad_id: 'a1', ad_name: 'Name B', status: 'ACTIVE', spend: '4', impressions: '15', clicks: '3',
      actions: [{ action_type: 'omni_purchase', value: '1' }, { action_type: 'video_view', value: '4' }],
      action_values: [{ action_type: 'omni_purchase', value: '20' }],
      video_thruplay_watched_actions: [{ action_type: 'video_thruplay_watched', value: '3' }],
      video_play_actions: [{ action_type: 'video_view', value: '5' }],
    }]);
  });

  test('an ad missing from the newest piece keeps the status of the piece that had it', async () => {
    tw((from, kind) => (from === '2026-01-01'
      ? (kind === 'status' ? [{ ad_id: 'a1', status: 'PAUSED' }, { ad_id: 'a2', status: 'ARCHIVED' }] : [{ ad_id: 'a1', sp: 3 }, { ad_id: 'a2', sp: 9 }])
      : []));
    const rows = await meta.fetchAdRows({ since: '2026-01-01', until: '2026-04-03' });
    expect(rows.map(r => [r.ad_id, r.status])).toEqual([['a1', 'PAUSED']]);
  });

  test('with several pieces the status query has no HAVING; spend 0 and other statuses are dropped afterwards', async () => {
    tw((from, kind) => (kind === 'status' ? [{ ad_id: 'a1', status: 'ACTIVE' }, { ad_id: 'a2', status: 'ACTIVE' }, { ad_id: 'a3', status: 'DELETED' }]
      : from === '2026-01-01' ? [{ ad_id: 'a1', sp: 0 }, { ad_id: 'a2', sp: 1 }, { ad_id: 'a3', sp: 8 }, { ad_id: '', sp: 5 }] : []));
    const rows = await meta.fetchAdRows({ since: '2026-01-01', until: '2026-04-03' });
    expect(axios.post.mock.calls.map(c => c[1].query).some(q => /HAVING/.test(q))).toBe(false);
    expect(rows.map(r => r.ad_id)).toEqual(['a2']);
  });

  test('statuses: only names in capitals reach the SQL', async () => {
    tw(() => []);
    await meta.fetchAdRows({ since: '2026-01-01', until: '2026-01-31', statuses: ['ACTIVE', "X') OR 1=1 --", 'CAMPAIGN_PAUSED'] });
    const q = axios.post.mock.calls.map(c => c[1].query).find(isStatus);
    expect(q).toMatch(/status IN \('ACTIVE','CAMPAIGN_PAUSED'\)$/);
  });

  test('a bad date or a missing key is a Triple Whale error and nothing is sent', async () => {
    for (const [since, until] of [['2026-1-1', '2026-01-31'], ["2026-01-01' OR '1", '2026-01-31'], ['2026-01-01', undefined]]) {
      const err = await meta.fetchAdRows({ since, until }).catch(e => e);
      expect(err.message).toBe('Bad date range');
      expect(meta.metaErrorMessage(err)).toEqual({ error: 'Triple Whale request failed', detail: 'Bad date range' });
    }
    delete process.env.TRIPLE_WHALE_API_KEY;
    const err = await meta.fetchAdRows({ since: '2026-01-01', until: '2026-01-31' }).catch(e => e);
    process.env.TRIPLE_WHALE_API_KEY = 'test-key';
    expect(err.message).toBe('Missing TRIPLE_WHALE_API_KEY');
    expect(axios.post).not.toHaveBeenCalled();
  });
});
