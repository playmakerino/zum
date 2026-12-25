// Tests for the helpers of forms.js. Run: node --test forms/forms.test.js
// forms.js is a browser script (no exports), so it is loaded as it is into a vm context with the
// few browser objects it touches while loading. Nothing here opens a page or calls n8n.
'use strict';
const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs'), path = require('path'), vm = require('vm');

const SRC = fs.readFileSync(path.join(__dirname, 'forms.js'), 'utf8');

// A fresh copy of forms.js. opts.script = the fake <script> tag (document.currentScript), opts.page = file name
// in the address bar, opts.fetch / opts.Dropbox = stand-ins. ctx.status = the fake #statusMsg element.
function load(opts = {}) {
  const status = { className: '', innerHTML: '' };
  const ctx = {
    status,
    document: {
      currentScript: opts.script || null,
      addEventListener() {},
      getElementById: id => (id === 'statusMsg' ? status : null),
    },
    location: { pathname: '/git/forms/' + (opts.page || '') },
    URL, AbortController, setTimeout, clearTimeout,
    fetch: opts.fetch,
  };
  if (opts.Dropbox) ctx.Dropbox = opts.Dropbox;
  vm.createContext(ctx);
  vm.runInContext(SRC, ctx, { filename: 'forms.js' });
  return ctx;
}
// objects made inside the vm have another Object prototype: compare their plain copy
const plain = v => JSON.parse(JSON.stringify(v));
const F = load();

describe('parseProductUrl', () => {
  const ok = (raw, url) => assert.deepEqual(plain(F.parseProductUrl(raw)), { url, error: '' });
  const bad = (raw, error) => assert.deepEqual(plain(F.parseProductUrl(raw)), { url: '', error });

  test('a product link comes back without query, hash and /collections/<handle>', () => {
    ok('https://zumbamboo.com/products/bamboo-pajama', 'https://zumbamboo.com/products/bamboo-pajama');
    ok('https://zumbamboo.com/products/bamboo-pajama?variant=123&utm_source=x#reviews', 'https://zumbamboo.com/products/bamboo-pajama');
    ok('https://zumbamboo.com/collections/all/products/bamboo-pajama?x=1', 'https://zumbamboo.com/products/bamboo-pajama');
    ok('http://zumbamboo.com/products/a', 'http://zumbamboo.com/products/a');
  });

  test('spaces around the link and capitals in the domain are accepted', () => {
    ok('  https://zumbamboo.com/products/a \n', 'https://zumbamboo.com/products/a');
    ok('HTTPS://ZumBamboo.com/products/a', 'https://zumbamboo.com/products/a');
  });

  test('a market prefix and a trailing slash are kept', () => {
    ok('https://zumbamboo.com/en-ca/products/a', 'https://zumbamboo.com/en-ca/products/a');
    ok('https://zumbamboo.com/products/a/', 'https://zumbamboo.com/products/a/');
  });

  test('not a full http or https link: error "link"', () => {
    for (const raw of ['', '   ', 'zumbamboo.com/products/a', '/products/a', 'ftp://zumbamboo.com/products/a',
      'javascript:alert(1)', 'mailto:a@b.c', undefined, null, 42]) bad(raw, 'link');
  });

  test('a link with no /products/<handle>: error "product"', () => {
    for (const raw of ['https://zumbamboo.com', 'https://zumbamboo.com/', 'https://zumbamboo.com/collections/all',
      'https://zumbamboo.com/products', 'https://zumbamboo.com/products/', 'https://zumbamboo.com/?next=/products/a',
      'https://zumbamboo.com/pages/x#/products/a']) bad(raw, 'product');
  });
});

describe('checkProductUrls', () => {
  test('all rows fine: empty message, every link replaced by the cleaned one', () => {
    const rows = [
      { n: 1, productUrl: ' https://zumbamboo.com/collections/x/products/a?v=1 ' },
      { n: 2, productUrl: 'https://zumbamboo.com/products/b#top' },
    ];
    assert.equal(F.checkProductUrls(rows, 'productUrl'), '');
    assert.deepEqual(rows.map(r => r.productUrl), ['https://zumbamboo.com/products/a', 'https://zumbamboo.com/products/b']);
  });

  test('the message names the first bad row by its number on screen', () => {
    const rows = [
      { n: 3, url: 'https://zumbamboo.com/products/a' },
      { n: 5, url: 'zumbamboo.com/products/b' },
      { n: 6, url: 'https://zumbamboo.com/collections/all' },
    ];
    assert.equal(F.checkProductUrls(rows, 'url'), 'Row 5: Product URL must be a full link, starting with https://');
    assert.equal(rows[1].url, 'zumbamboo.com/products/b');   // the bad row is left as typed
    assert.equal(rows[2].url, 'https://zumbamboo.com/collections/all');   // rows after it are not looked at
  });

  test('a link that is not a product page', () => {
    assert.equal(F.checkProductUrls([{ n: 1, url: 'https://zumbamboo.com/collections/all' }], 'url'),
      'Row 1: Product URL must be a product page link, like https://zumbamboo.com/products/...');
  });

  test('no rows: empty message', () => {
    assert.equal(F.checkProductUrls([], 'url'), '');
  });
});

describe('validPositions', () => {
  test('empty or whole numbers from 1 separated by commas', () => {
    for (const s of ['', '   ', '1', '2, 3, 4', '2,3,4', ' 2 , 3 ', '10,11', '01']) assert.equal(F.validPositions(s), true, JSON.stringify(s));
  });

  test('everything else is refused', () => {
    for (const s of ['0', '1,0', '0,1', '-1', '1.5', 'a', '1,a', '1,,2', ',1', '1,', '1 2', '1;2', '1-3', '+1', '1e2'])
      assert.equal(F.validPositions(s), false, JSON.stringify(s));
  });
});

describe('isJpgPng', () => {
  test('by type when the browser gives one', () => {
    assert.equal(F.isJpgPng({ type: 'image/jpeg', name: 'a.jpg' }), true);
    assert.equal(F.isJpgPng({ type: 'image/png', name: 'a' }), true);
    for (const type of ['image/webp', 'image/gif', 'image/heic', 'image/svg+xml', 'application/pdf', 'image/pngx'])
      assert.equal(F.isJpgPng({ type, name: 'a.png' }), false, type);
  });

  test('by file name when the type is empty', () => {
    for (const name of ['a.jpg', 'a.jpeg', 'a.png', 'A.JPG', 'x.y.PNG']) assert.equal(F.isJpgPng({ type: '', name }), true, name);
    for (const name of ['a.webp', 'a.png.txt', 'jpg', 'a.jpgx', 'a.heic', '']) assert.equal(F.isJpgPng({ type: '', name }), false, name);
  });
});

describe('cleanProductUrl, escapeHtml, extractFolderId', () => {
  test('cleanProductUrl drops /collections/<handle> only in front of /products/', () => {
    assert.equal(F.cleanProductUrl('/collections/all/products/a'), '/products/a');
    assert.equal(F.cleanProductUrl('/collections/all'), '/collections/all');
    assert.equal(F.cleanProductUrl('/products/a'), '/products/a');
  });

  test('escapeHtml', () => {
    assert.equal(F.escapeHtml('<a href="x">\'&\'</a>'), '&lt;a href=&quot;x&quot;&gt;&#39;&amp;&#39;&lt;/a&gt;');
    assert.equal(F.escapeHtml(5), '5');
  });

  test('extractFolderId: folder links, ?id= links and a bare ID', () => {
    const id = '1AbC_dEf-GhIjKlMnOpQrStUv';
    assert.equal(F.extractFolderId('https://drive.google.com/drive/folders/' + id + '?usp=sharing'), id);
    assert.equal(F.extractFolderId('https://drive.google.com/drive/u/0/folders/' + id), id);
    assert.equal(F.extractFolderId('https://drive.google.com/open?id=' + id), id);
    assert.equal(F.extractFolderId('  ' + id + '  '), id);
    for (const s of ['', null, undefined, 'short', 'https://drive.google.com/drive/my-drive', 'has spaces in the middle 123456'])
      assert.equal(F.extractFolderId(s), '', String(s));
  });
});

describe('showStatus, showRejectedFiles, dropboxChoose', () => {
  test('showStatus sets class and html of #statusMsg', () => {
    const f = load();
    f.showStatus('loading', 'Sending <b>2</b>');
    assert.deepEqual(f.status, { className: 'status loading', innerHTML: 'Sending <b>2</b>' });
  });

  test('showRejectedFiles names the files, escaped; nothing for an empty list', () => {
    const f = load();
    f.showRejectedFiles([]);
    assert.equal(f.status.innerHTML, '');
    f.showRejectedFiles(['a.webp', '<b>.gif']);
    assert.equal(f.status.className, 'status error');
    assert.match(f.status.innerHTML, /JPG or PNG only: a\.webp, &lt;b&gt;\.gif$/);
  });

  test('dropboxChoose: a message when the Dropbox script did not load, else the chooser opens', () => {
    const f = load();
    f.dropboxChoose({ multiselect: true });
    assert.equal(f.status.className, 'status error');
    assert.match(f.status.innerHTML, /Dropbox did not load/);

    const calls = [];
    const g = load({ Dropbox: { choose: o => calls.push(o) } });
    g.dropboxChoose({ multiselect: true });
    assert.deepEqual(calls, [{ multiselect: true }]);
    assert.equal(g.status.className, '');
  });
});

describe('fetchWithTimeout', () => {
  test('gives the answer and passes the options on with an abort signal', async () => {
    const seen = [];
    const f = load({ fetch: async (url, o) => { seen.push([url, o]); return { ok: true }; } });
    const res = await f.fetchWithTimeout('https://example.test/hook', { method: 'POST', body: 'x' }, 5);
    assert.deepEqual(plain(res), { ok: true });
    assert.equal(seen[0][0], 'https://example.test/hook');
    assert.equal(seen[0][1].method, 'POST');
    assert.equal(seen[0][1].body, 'x');
    assert.equal(seen[0][1].signal.aborted, false);
  });

  test('no answer in time: an error with timedOut = true', async () => {
    const hang = (url, o) => new Promise((resolve, reject) => {
      o.signal.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' })));
    });
    const f = load({ fetch: hang });
    const err = await f.fetchWithTimeout('u', {}, 0.02).catch(e => e);
    assert.equal(err.timedOut, true);
    assert.equal(err.message, 'No answer in 0.02 s');
  });

  test('another failure (no connection) is passed on without timedOut', async () => {
    const f = load({ fetch: async () => { throw new TypeError('Failed to fetch'); } });
    const err = await f.fetchWithTimeout('u', {}, 5).catch(e => e);
    assert.equal(err.message, 'Failed to fetch');
    assert.equal(err.timedOut, undefined);
  });
});

// The switcher is drawn while forms.js loads, next to its own <script> tag. The fake tag keeps the html
// it is given and hands back chips read from that html, so the links set on them can be checked.
describe('form switcher', () => {
  function draw(kind, page) {
    const chips = [];
    const script = {
      getAttribute: () => kind,
      html: '',
      insertAdjacentHTML(where, html) {
        this.html = html;
        for (const row of html.split('<div class="fs-row"').slice(1)) {
          const dim = /data-dim="([^"]*)"/.exec(row)[1];
          for (const m of row.matchAll(/class="form-chip" data-val="([^"]*)" data-tip="[^"]*">([^<]*)</g)) {
            const chip = { dim, val: m[1], text: m[2], classes: [], attrs: {} };
            chip.closest = () => ({ getAttribute: () => dim });
            chip.getAttribute = () => chip.val;
            chip.setAttribute = (k, v) => { chip.attrs[k] = v; };
            chip.classList = { add: c => chip.classes.push(c) };
            chips.push(chip);
          }
        }
        this.previousElementSibling = { querySelectorAll: () => chips };
      },
    };
    load({ script, page });
    const by = {};
    for (const c of chips) by[c.val] = c;
    return { script, chips, by };
  }

  test('no data-switcher: nothing is drawn', () => {
    const { script, chips } = draw(null, 'vid_zumbamboo.html');
    assert.equal(script.html, '');
    assert.equal(chips.length, 0);
  });

  test('tc: the two chips of the current form are active, the others link to the matching form', () => {
    const { chips, by } = draw('tc', 'prd_theme_dropbox.html');
    assert.deepEqual(chips.map(c => c.text), ['Device', 'Dropbox', 'Shopify', 'Any products', 'By print theme', 'By print']);
    assert.deepEqual(chips.filter(c => c.classes.includes('active')).map(c => c.val), ['dropbox', 'theme']);
    assert.equal(by.dropbox.attrs['aria-current'], 'page');
    assert.equal(by.dropbox.attrs.href, undefined);
    assert.equal(by.device.attrs.href, 'prd_theme_device.html');
    assert.equal(by.shopify.attrs.href, 'prd_theme_shopify.html');
    assert.equal(by.single.attrs.href, 'prd_any_dropbox.html');
    assert.equal(by.oneprint.attrs.href, 'prd_print_dropbox.html');
    assert.equal(chips.some(c => c.classes.includes('ghost')), false);
  });

  test('tc: the file name is matched whatever its capitals', () => {
    const { by } = draw('tc', 'PRD_Any_Device.html');
    assert.deepEqual(by.device.classes, ['active']);
    assert.deepEqual(by.single.classes, ['active']);
  });

  test('tc on a page that is not one of the 9 forms: no chip active, each one ghosted to the first form with its value', () => {
    const { chips, by } = draw('tc', 'other.html');
    assert.equal(chips.some(c => c.classes.includes('active')), false);
    assert.equal(chips.every(c => c.classes.includes('ghost')), true);
    assert.equal(by.shopify.attrs.href, 'prd_any_shopify.html');
    assert.equal(by.theme.attrs.href, 'prd_theme_shopify.html');
  });

  test('img: one row, the other chip links to the other form', () => {
    const { chips, by } = draw('img', 'img_mockup_device.html');
    assert.deepEqual(chips.map(c => c.text), ['Google Drive', 'Device']);
    assert.deepEqual(by.device.classes, ['active']);
    assert.equal(by.drive.attrs.href, 'img_mockup_gdrive.html');
  });
});
