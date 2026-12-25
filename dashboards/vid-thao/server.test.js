const {
  dateStr,
  findPurchaseAction,
  sumActionValue,
  sumActionByType,
  aggregateMetrics,
  groupByVideo,
  indexVideoTable,
  creativeFromMedia,
  hasVideoPlays,
} = require('./server');

// ── dateStr ──────────────────────────────────────────────────────────────────

describe('dateStr', () => {
  test('returns a string in YYYY-MM-DD format', () => {
    expect(dateStr(0)).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  test('returns today when daysAgo is 0', () => {
    const today = new Date().toISOString().split('T')[0];
    expect(dateStr(0)).toBe(today);
  });

  test.each([1, 7, 30])('returns correct date for %i days ago', n => {
    const d = new Date();
    d.setDate(d.getDate() - n);
    expect(dateStr(n)).toBe(d.toISOString().split('T')[0]);
  });
});

// ── findPurchaseAction ───────────────────────────────────────────────────────

describe('findPurchaseAction', () => {
  test('finds action with action_type "purchase"', () => {
    expect(findPurchaseAction([
      { action_type: 'link_click', value: '10' },
      { action_type: 'purchase', value: '3' },
    ])).toEqual({ action_type: 'purchase', value: '3' });
  });

  test('finds action with action_type "omni_purchase"', () => {
    expect(findPurchaseAction([
      { action_type: 'link_click', value: '10' },
      { action_type: 'omni_purchase', value: '5' },
    ])).toEqual({ action_type: 'omni_purchase', value: '5' });
  });

  test('returns undefined when no purchase action exists', () => {
    expect(findPurchaseAction([{ action_type: 'page_engagement', value: '20' }])).toBeUndefined();
  });

  test('returns undefined for empty / missing input', () => {
    expect(findPurchaseAction([])).toBeUndefined();
    expect(findPurchaseAction()).toBeUndefined();
  });

  test('prefers first match (purchase before omni_purchase)', () => {
    expect(findPurchaseAction([
      { action_type: 'purchase', value: '2' },
      { action_type: 'omni_purchase', value: '4' },
    ])).toEqual({ action_type: 'purchase', value: '2' });
  });
});

// ── sumActionValue / sumActionByType ─────────────────────────────────────────

describe('sumActionValue', () => {
  test('sums all values', () => {
    expect(sumActionValue([{ value: '5' }, { value: '3.5' }])).toBe(8.5);
  });

  test('handles missing/non-array inputs', () => {
    expect(sumActionValue(null)).toBe(0);
    expect(sumActionValue(undefined)).toBe(0);
    expect(sumActionValue([])).toBe(0);
  });

  test('treats missing value as 0', () => {
    expect(sumActionValue([{ value: '5' }, {}])).toBe(5);
  });
});

describe('sumActionByType', () => {
  test('sums only matching action_type', () => {
    const arr = [
      { action_type: 'video_view', value: '10' },
      { action_type: 'link_click', value: '7' },
      { action_type: 'video_view', value: '3' },
    ];
    expect(sumActionByType(arr, 'video_view')).toBe(13);
  });

  test('returns 0 when no match', () => {
    expect(sumActionByType([{ action_type: 'foo', value: '1' }], 'video_view')).toBe(0);
  });

  test('handles non-array', () => {
    expect(sumActionByType(null, 'video_view')).toBe(0);
  });
});

// ── aggregateMetrics ─────────────────────────────────────────────────────────

describe('aggregateMetrics', () => {
  function bareRow(extra) {
    return { impressions: '0', clicks: '0', spend: '0', ...extra };
  }

  test('aggregates standard numeric metrics', () => {
    const result = aggregateMetrics({}, [
      bareRow({ impressions: '100', clicks: '10', spend: '5' }),
      bareRow({ impressions: '200', clicks: '20', spend: '10' }),
    ]);
    expect(result.impressions).toBe(300);
    expect(result.clicks).toBe(30);
    expect(result.spend).toBe(15);
  });

  test('computes ctr / cpc / cpm', () => {
    const r = aggregateMetrics({}, [bareRow({ impressions: '1000', clicks: '50', spend: '100' })]);
    expect(r.ctr).toBe('5.00');
    expect(r.cpc).toBe('2.00');
    expect(r.cpm).toBe('100.00');
  });

  test('returns "0" for ctr/cpc/cpm when impressions/clicks are zero', () => {
    const r = aggregateMetrics({}, [bareRow()]);
    expect(r.ctr).toBe('0');
    expect(r.cpc).toBe('0');
    expect(r.cpm).toBe('0');
  });

  test('aggregates purchase actions and computes ROAS / CPR / AOV', () => {
    const r = aggregateMetrics({}, [
      bareRow({ spend: '100',
        actions:       [{ action_type: 'purchase', value: '5' }],
        action_values: [{ action_type: 'purchase', value: '500' }],
      }),
    ]);
    expect(r.purchase_count).toBe(5);
    expect(r.purchase_value).toBe(500);
    expect(r.roas).toBe(5);
    expect(r.cpr).toBe(20);
    expect(r.aov).toBe(100);
  });

  test('roas/cpr/aov are 0 when no purchases', () => {
    const r = aggregateMetrics({}, [bareRow({ spend: '50' })]);
    expect(r.roas).toBe(0);
    expect(r.cpr).toBe(0);
    expect(r.aov).toBe(0);
  });

  test('aggregates video metrics: 3sec / thruplays / plays', () => {
    const r = aggregateMetrics({}, [
      bareRow({
        impressions: '1000',
        actions: [{ action_type: 'video_view', value: '400' }],
        video_thruplay_watched_actions: [{ value: '120' }],
        video_play_actions:             [{ value: '500' }],
      }),
      bareRow({
        impressions: '1000',
        actions: [{ action_type: 'video_view', value: '600' }],
        video_thruplay_watched_actions: [{ value: '180' }],
        video_play_actions:             [{ value: '500' }],
      }),
    ]);
    expect(r.video_3sec_views).toBe(1000);
    expect(r.video_thruplays).toBe(300);
    expect(r.video_plays).toBe(1000);
    expect(r.video_3sec_rate).toBe(50);     // 1000/2000 * 100
    expect(r.thruplay_rate).toBe(30);       // 300/1000 * 100
  });

  test('video metrics are 0 when fields absent', () => {
    const r = aggregateMetrics({}, [{ impressions: '100', clicks: '5', spend: '10' }]);
    expect(r.video_3sec_views).toBe(0);
    expect(r.video_thruplays).toBe(0);
    expect(r.video_plays).toBe(0);
    expect(r.video_3sec_rate).toBe(0);
    expect(r.thruplay_rate).toBe(0);
  });
});

// ── groupByVideo ──────────────────────────────────────────────────────────

describe('groupByVideo', () => {
  function row(ad_id, extra = {}) {
    return {
      ad_id,
      ad_name: 'Ad A',
      impressions: '0', clicks: '0', spend: '0',
      ...extra,
    };
  }
  const cacheEntry = (creative_id, extra = {}) =>
    creative_id ? { creative: { id: creative_id, object_type: 'VIDEO', is_catalog: false, ...extra } } : { creative: null };

  test('groups rows by creative.id (looked up via ad_id)', () => {
    const result = groupByVideo(
      [row('a1', { spend: '5' }), row('a2', { spend: '10' }), row('a3', { spend: '20' })],
      { a1: cacheEntry('c1'), a2: cacheEntry('c1'), a3: cacheEntry('c2') },
      {},
    );
    expect(result).toHaveLength(2);
    const c1 = result.find(r => r.creative_id === 'c1');
    expect(c1.spend).toBe(15);
  });

  test('groups creatives that share a video_id into one row', () => {
    const result = groupByVideo(
      [row('a1', { spend: '5' }), row('a2', { spend: '10' }), row('a3', { spend: '20' })],
      { a1: cacheEntry('c1', { video_id: 'v1' }), a2: cacheEntry('c2', { video_id: 'v1' }), a3: cacheEntry('c3', { video_id: 'v2' }) },
      { c2: 'https://hd/c2.jpg' },
    );
    expect(result).toHaveLength(2);
    const v1 = result.find(r => r.video_id === 'v1');
    expect(v1.spend).toBe(15);
    expect(v1.creative_count).toBe(2);
    expect(v1.thumbnail_url).toBe('https://hd/c2.jpg');
  });

  test('submitter comes only from the video table', () => {
    const rows = [row('a1'), row('a2')];
    const cache = { a1: cacheEntry('c1', { video_id: 'v1' }), a2: cacheEntry('c2', { video_id: 'v2' }) };
    const res = groupByVideo(rows, cache, {}, indexVideoTable([{ video_id: 'v2', submitted_by: 'thaodp' }]));
    expect(res.find(r => r.video_id === 'v1').submitted_by).toBe('');
    expect(res.find(r => r.video_id === 'v2').submitted_by).toBe('thaodp');
  });

  test('BigQuery ad row gives the video, Drive file, reel and submitter', () => {
    const table = indexVideoTable([{ video_id: 'v9', reel_id: 'r9', ad_id: 'a1', submitted_by: 'ngocvp', drive_file_id: 'd1', from_form: true }]);
    // the ad.info ids win over the creative read from Meta
    const res = groupByVideo([row('a1')], { a1: cacheEntry('c1', { video_id: 'other', reel_id: 'rOther' }) }, {}, table);
    expect(res[0]).toMatchObject({ video_id: 'v9', submitted_by: 'ngocvp', drive_file_id: 'd1', drive_thumb_id: 'd1', reel_url: 'https://www.facebook.com/reel/r9' });
  });

  test('counts the ads of a video and keeps its BigQuery creation time', () => {
    const table = indexVideoTable([{ video_id: 'v1', ad_id: 'a1', created_at: '2026-10-14T11:03:10Z' }]);
    const cache = { a1: cacheEntry('c1', { video_id: 'v1' }), a2: cacheEntry('c2', { video_id: 'v1' }) };
    const res = groupByVideo([row('a1'), row('a2')], cache, {}, table);
    expect(res).toHaveLength(1);
    expect(res[0]).toMatchObject({ ad_count: 2, created_at: '2026-10-14T11:03:10Z' });
  });

  test('a BigQuery ad whose creative Meta no longer returns is still a video', () => {
    const table = indexVideoTable([{ video_id: 'v1', ad_id: 'a1', drive_file_id: 'd1' }]);
    const res = groupByVideo([row('a1')], { a1: cacheEntry(null) }, {}, table);
    expect(res[0]).toMatchObject({ video_id: 'v1', format: 'Video', drive_file_id: 'd1' });
  });

  test('an ad outside the form gets its reel from ad_info, with no submitter', () => {
    const table = indexVideoTable([{ ad_id: 'a1', video_id: 'u1', reel_id: 'r1', ad_name: 'Phu7570 Video', from_form: false }]);
    expect(table.byAd).toEqual({});
    const res = groupByVideo([row('a1')], { a1: cacheEntry('c1', { video_id: 'u1' }) }, {}, table);
    expect(res[0]).toMatchObject({ video_id: 'u1', submitted_by: '', reel_url: 'https://www.facebook.com/reel/r1', drive_file_id: null });
  });

  test('two creatives of one uploaded video are one row, keyed by the upload id', () => {
    const table = indexVideoTable([
      { ad_id: 'a1', video_id: 'u1', reel_id: 'r1', from_form: true, submitted_by: 'ngocvp' },
      { ad_id: 'a2', video_id: 'u1', reel_id: 'r2', from_form: true, submitted_by: 'ngocvp' },
    ]);
    const res = groupByVideo([row('a1'), row('a2')], { a1: cacheEntry('c1'), a2: cacheEntry('c2') }, {}, table);
    expect(res).toHaveLength(1);
    expect(res[0]).toMatchObject({ video_id: 'u1', submitted_by: 'ngocvp', ad_count: 2, creative_count: 2 });
  });

  test('a form video whose ad is not in ad.info yet is found by the creative read from Meta', () => {
    const table = indexVideoTable([{ ad_id: null, video_id: 'u1', submitted_by: 'ngocvp', drive_file_id: 'd1', from_form: true }]);
    const res = groupByVideo([row('a1')], { a1: cacheEntry('c1', { video_id: 'u1', reel_id: 'r1' }) }, {}, table);
    expect(res[0]).toMatchObject({ video_id: 'u1', submitted_by: 'ngocvp', drive_file_id: 'd1', reel_url: 'https://www.facebook.com/reel/r1' });
  });

  test('rows without BigQuery data still play the creative reel, without Drive', () => {
    const res = groupByVideo([row('a1')], { a1: cacheEntry('c1', { video_id: 'u1', reel_id: 'r1' }) }, {}, indexVideoTable([]));
    expect(res[0]).toMatchObject({ video_id: 'u1', drive_file_id: null, drive_thumb_id: null, reel_url: 'https://www.facebook.com/reel/r1' });
  });

  test('maps object_type to format label', () => {
    const grp = (oType) => groupByVideo([row('a1')], { a1: cacheEntry('c1', { object_type: oType }) }, {});
    expect(grp('VIDEO')[0].format).toBe('Video');
    expect(grp('SHARE')[0].format).toBe('Image');
    expect(grp('PHOTO')[0].format).toBe('Carousel');
  });

  test('uses "unknown" for rows whose ad has no creative', () => {
    const result = groupByVideo([row('a1', { spend: '5' })], { a1: cacheEntry(null) }, {});
    expect(result[0].creative_id).toBe('unknown');
    expect(result[0].format).toBeNull();
  });

  test('thumbnail_url comes from hdThumbMap by creative id', () => {
    const result = groupByVideo([row('a1')], { a1: cacheEntry('c1') }, { c1: 'https://hd/c1.jpg' });
    expect(result[0].thumbnail_url).toBe('https://hd/c1.jpg');
  });

  test('thumbnail_url is null when no HD entry', () => {
    const result = groupByVideo([row('a1')], { a1: cacheEntry('c1') }, {});
    expect(result[0].thumbnail_url).toBeNull();
  });
});

// ── BigQuery video table ─────────────────────────────────────────────────────

describe('indexVideoTable', () => {
  test('indexes ad rows by ad and video; an ad row wins over a legacy row', () => {
    const t = indexVideoTable([
      { video_id: 'v1', submitted_by: 'thaodp' },                       // legacy
      { video_id: 'v1', ad_id: 'a1', submitted_by: 'MinhN ', drive_file_id: 'd1' },
      { video_id: 'v2', submitted_by: 'thaodp' },
      { submitted_by: 'x' },                                             // no video_id: skipped
    ]);
    expect(Object.keys(t.byAd)).toEqual(['a1']);
    expect(t.byVideo.v1).toMatchObject({ ad_id: 'a1', submitted_by: 'minhn', drive_file_id: 'd1' });
    expect(t.byVideo.v2).toMatchObject({ ad_id: null, submitted_by: 'thaodp' });
  });
});

// ── Triple Whale media → creative ────────────────────────────────────────────

describe('creativeFromMedia', () => {
  const m = (type, extra = {}) => ({ type, creative_id: 'c1', reel_id: 'r1', video_url: 'https://tw/r1.mp4', ...extra });
  test('video ad: VIDEO with the reel id and mp4, no upload id', () => {
    expect(creativeFromMedia(m('video'))).toEqual({ id: 'c1', object_type: 'VIDEO', is_catalog: false, video_id: null, reel_id: 'r1', mp4_url: 'https://tw/r1.mp4' });
  });
  test('dynamic ad with an upload id in ad.info is a video, not catalog', () => {
    expect(creativeFromMedia(m('dynamic', { reel_id: null }), 'u1')).toMatchObject({ object_type: 'VIDEO', is_catalog: false });
  });
  test('dynamic ad without upload id counts as catalog; image ad is SHARE', () => {
    expect(creativeFromMedia(m('dynamic'))).toMatchObject({ object_type: '', is_catalog: true });
    expect(creativeFromMedia(m('image'))).toMatchObject({ object_type: 'SHARE', is_catalog: false });
  });
});

describe('hasVideoPlays', () => {
  test('true when any play value > 0', () => {
    expect(hasVideoPlays({ video_play_actions: [{ action_type: 'video_view', value: '12' }] })).toBe(true);
  });
  test('false when missing or zero', () => {
    expect(hasVideoPlays({})).toBe(false);
    expect(hasVideoPlays({ video_play_actions: [{ action_type: 'video_view', value: '0' }] })).toBe(false);
  });
});


// ── Login (one password per submitter) ───────────────────────────────────────

describe('login', () => {
  const { authEnabled, signSession, verifySession, checkPassword, visibleTo, ownsFile } = require('./server');
  const env = { ...process.env };
  beforeEach(() => {
    process.env.SUBMITTER_PASSWORDS = JSON.stringify({ Thao: 'pw-thao', trang: 'pw-trang' });
    process.env.ADMIN_PASSWORD = 'pw-admin';
  });
  afterAll(() => { process.env = env; });

  test('checkPassword: name is case-insensitive, password exact', () => {
    expect(checkPassword(' THAO ', 'pw-thao')).toBe('thao');
    expect(checkPassword('thao', 'pw-trang')).toBeNull();
    expect(checkPassword('admin', 'pw-admin')).toBe('admin');
    expect(checkPassword('nobody', '')).toBeNull();
    process.env.SUBMITTER_PASSWORDS = JSON.stringify({ 'Minhn@ecomies.com': 'pw-m' });
    expect(checkPassword('minhn@ecomies.com', 'pw-m')).toBe('minhn');
    expect(checkPassword('minhn', 'pw-m')).toBe('minhn');
  });

  test('session: valid, forged, expired, password changed', () => {
    const t = signSession('thao');
    expect(verifySession(t)).toBe('thao');
    const [body] = t.split('.');
    const forged = Buffer.from(JSON.stringify({ u: 'admin', e: Date.now() + 1e9 })).toString('base64url') + '.' + t.split('.')[1];
    expect(verifySession(forged)).toBeNull();
    expect(verifySession(body)).toBeNull();
    expect(verifySession(t, Date.now() + 31 * 24 * 3600 * 1000)).toBeNull();
    process.env.SUBMITTER_PASSWORDS = JSON.stringify({ thao: 'new', trang: 'pw-trang' });
    expect(verifySession(t)).toBeNull();
  });

  test('names of Object.prototype are not users', () => {
    expect(checkPassword('__proto__', '[object Object]')).toBeNull();
    expect(checkPassword('constructor', String(Object))).toBeNull();
    expect(checkPassword('toString', String(Object.prototype.toString))).toBeNull();
    expect(verifySession(signSession('__proto__'))).toBeNull();
    expect(verifySession(signSession('constructor'))).toBeNull();
  });

  test('SUBMITTER_PASSWORDS that is not valid JSON keeps the login on', () => {
    const log = jest.spyOn(console, 'error').mockImplementation(() => {});
    delete process.env.ADMIN_PASSWORD;
    for (const broken of ['{thao: pw', 'null', '"pw"', '[1]']) {
      process.env.SUBMITTER_PASSWORDS = broken;
      expect(authEnabled()).toBe(true);
      expect(checkPassword('thao', 'pw')).toBeNull();
      expect(checkPassword('0', 'p')).toBeNull();
    }
    process.env.ADMIN_PASSWORD = 'pw-admin';
    expect(checkPassword('admin', 'pw-admin')).toBe('admin');
    // neither set: no login, as before
    delete process.env.SUBMITTER_PASSWORDS;
    delete process.env.ADMIN_PASSWORD;
    expect(authEnabled()).toBe(false);
    log.mockRestore();
  });

  test('visibleTo: admin sees all, a submitter only their rows', () => {
    const rows = [{ submitted_by: 'thao' }, { submitted_by: 'trang' }, { submitted_by: '' }];
    expect(visibleTo({ admin: true }, rows)).toHaveLength(3);
    expect(visibleTo({ user: 'thao', admin: false }, rows)).toEqual([{ submitted_by: 'thao' }]);
  });

  test('ownsFile: Drive file and reel belong to the submitter', () => {
    const table = {
      byVideo: { v1: { submitted_by: 'thao', drive_file_id: 'd1' } },
      byAd: { a2: { submitted_by: 'trang', drive_file_id: 'd2' } },
      adVideo: { a1: 'v1' }, adReel: { a1: 'r1', a2: 'r2' },
    };
    expect(ownsFile(table, 'thao', 'drive', 'd1')).toBe(true);
    expect(ownsFile(table, 'thao', 'drive', 'd2')).toBe(false);
    expect(ownsFile(table, 'thao', 'reel', 'r1')).toBe(true);
    expect(ownsFile(table, 'thao', 'reel', 'r2')).toBe(false);
    expect(ownsFile(table, 'trang', 'reel', 'r2')).toBe(true);
  });
});
