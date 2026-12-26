/* Shared script of the TC forms (styles in forms.css).

   Load it as the first thing inside .container, before the form's own script:
     <script src="forms.js" data-switcher="tc"></script>   renders the form switcher right there
     <script src="forms.js"></script>                       forms without a switcher
   data-switcher picks the chip set: "tc" = the 9 TC forms (image source x product group),
   "img" = the 2 Mockup images forms (image source only). The switcher is rendered synchronously, so the card below never jumps.

   Also defines the help panel (openGuide / closeGuide, Escape closes it) and the small helpers the
   forms' own scripts call: escapeHtml, cleanProductUrl, parseProductUrl, checkProductUrls, validPositions,
   isJpgPng, showRejectedFiles, dropboxChoose, showStatus, extractFolderId, fetchWithTimeout, finishSubmit.
   A label with data-hint="..." gets an info icon after its text, the hint shows as its tooltip. */

(function () {
  var SWITCHERS = {
    tc: {
      rows: [
        { dim: 'source', label: 'Image source', chips: [
          ['device', 'Device', 'Upload product images from your device'],
          ['dropbox', 'Dropbox', 'Choose product images from Dropbox'],
          ['shopify', 'Shopify', 'Pull images from the Shopify product page']
        ] },
        { dim: 'group', label: 'Product group', chips: [
          ['single', 'Any products', 'Unrelated products, each with its own print'],
          ['theme', 'By print theme', 'Several prints of one theme across multiple products'],
          ['oneprint', 'By print', 'One print applied to several products']
        ] }
      ],
      forms: {
        'device|single': 'prd_any_device.html', 'dropbox|single': 'prd_any_dropbox.html', 'shopify|single': 'prd_any_shopify.html',
        'shopify|theme': 'prd_theme_shopify.html', 'device|theme': 'prd_theme_device.html', 'dropbox|theme': 'prd_theme_dropbox.html',
        'shopify|oneprint': 'prd_print_shopify.html', 'device|oneprint': 'prd_print_device.html', 'dropbox|oneprint': 'prd_print_dropbox.html'
      }
    },
    img: {
      rows: [
        { dim: 'source', label: 'Image source', chips: [
          ['drive', 'Google Drive', 'Take ad images from a Google Drive folder'],
          ['device', 'Device', 'Upload ad images from your device']
        ] }
      ],
      // one row only, so the group half of each key is empty
      forms: {
        'drive|': 'img_mockup_gdrive.html',
        'device|': 'img_mockup_device.html'
      }
    }
  };

  var me = document.currentScript;
  var set = me && SWITCHERS[me.getAttribute('data-switcher')];
  if (!set) return;

  var html = '<nav class="form-switcher" aria-label="Choose form">';
  set.rows.forEach(function (row) {
    html += '<div class="fs-row" data-dim="' + row.dim + '"><span class="fs-label">' + row.label + '</span><div class="fs-chips">';
    row.chips.forEach(function (c) {
      html += '<a class="form-chip" data-val="' + c[0] + '" data-tip="' + c[2] + '">' + c[1] + '</a>';
    });
    html += '</div></div>';
  });
  me.insertAdjacentHTML('beforebegin', html + '</nav>');
  var nav = me.previousElementSibling;

  // Current form's chips are active; every other chip links to the form with that value and the current
  // value of the other row, or (ghosted) to the first form with that value when the combination does not exist.
  var FORMS = set.forms;
  var REV = {};
  for (var k in FORMS) REV[FORMS[k].toLowerCase()] = k.split('|');
  var cur = (location.pathname.split('/').pop() || '').toLowerCase();
  var pair = REV[cur] || [], curSource = pair[0], curGroup = pair[1];
  nav.querySelectorAll('.form-chip').forEach(function (a) {
    var dim = a.closest('.fs-row').getAttribute('data-dim'), val = a.getAttribute('data-val');
    var isActive = (dim === 'source' && val === curSource) || (dim === 'group' && val === curGroup);
    if (isActive) { a.classList.add('active'); a.setAttribute('aria-current', 'page'); return; }
    var s = dim === 'source' ? val : curSource, g = dim === 'group' ? val : curGroup;
    var target = FORMS[s + '|' + g];
    if (!target) {
      a.classList.add('ghost');
      for (var key in FORMS) {
        var p = key.split('|');
        if ((dim === 'source' && p[0] === val) || (dim === 'group' && p[1] === val)) { target = FORMS[key]; break; }
      }
    }
    if (target) a.setAttribute('href', target);
  });
})();

// ---------- Field hints -> info icon tooltip ----------
// A label with data-hint="..." gets an info icon after its text; the hint shows on hover.
// Rows added later (row templates) are picked up by the observer.
const INFO_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><circle cx="12" cy="12" r="9.5"/><line x1="12" y1="11" x2="12" y2="16.5"/><circle cx="12" cy="7.6" r=".6" fill="currentColor"/></svg>';
function addInfoTips(root) {
  root.querySelectorAll('[data-hint]').forEach(function (lbl) {
    if (lbl.querySelector(':scope > .info-tip')) return;
    const icon = document.createElement('span');
    icon.className = 'info-tip';
    icon.tabIndex = 0;
    icon.innerHTML = INFO_SVG + '<span class="info-pop" role="tooltip"></span>';
    icon.lastChild.textContent = lbl.getAttribute('data-hint');
    icon.addEventListener('mouseenter', fitInfoPop);
    icon.addEventListener('focus', fitInfoPop);
    lbl.appendChild(icon);
  });
}
// Shift the bubble sideways so it stays 8px inside the window
function fitInfoPop() {
  const r = this.querySelector('.info-pop').getBoundingClientRect();
  const prev = parseFloat(this.dataset.dx || 0), w = document.documentElement.clientWidth;
  const left = r.left - prev, right = r.right - prev;
  const dx = left < 8 ? 8 - left : (right > w - 8 ? w - 8 - right : 0);
  this.dataset.dx = dx;
  this.style.setProperty('--dx', dx + 'px');
}
document.addEventListener('DOMContentLoaded', function () {
  addInfoTips(document);
  new MutationObserver(function (muts) {
    muts.forEach(function (m) {
      m.addedNodes.forEach(function (n) { if (n.nodeType === 1) addInfoTips(n.parentNode || n); });
    });
  }).observe(document.body, { childList: true, subtree: true });
});

// ---------- Help panel (markup: #guideFab, #guideOverlay, #guidePanel in each form) ----------
function openGuide() {
  document.getElementById('guidePanel').classList.add('open');
  document.getElementById('guideOverlay').classList.add('open');
  document.getElementById('guidePanel').setAttribute('aria-hidden', 'false');
}
function closeGuide() {
  document.getElementById('guidePanel').classList.remove('open');
  document.getElementById('guideOverlay').classList.remove('open');
  document.getElementById('guidePanel').setAttribute('aria-hidden', 'true');
}
document.addEventListener('keydown', function (e) {
  if (e.key === 'Escape' && document.getElementById('guidePanel')) closeGuide();
});

// ---------- Helpers ----------
function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

// Shopify product URL without the /collections/<handle> segment
function cleanProductUrl(url) {
  return url.replace(/\/collections\/[^/]+(?=\/products\/)/, '');
}

// Product page link check. Returns { url, error }: url = the link without query, hash and /collections/<handle>;
// error = '' | 'link' (not a full http/https link) | 'product' (no /products/<handle> in the path)
function parseProductUrl(raw) {
  let u = null;
  try { u = new URL(String(raw).trim()); } catch (e) {}
  if (!u || !/^https?:$/.test(u.protocol)) return { url: '', error: 'link' };
  const path = cleanProductUrl(u.pathname);
  if (!/\/products\/[^/]+/.test(path)) return { url: '', error: 'product' };
  return { url: u.origin + path, error: '' };
}
const PRODUCT_URL_ERRORS = {
  link: 'Product URL must be a full link, starting with https://',
  product: 'Product URL must be a product page link, like https://zumbamboo.com/products/...'
};
// Checks row[key] of every collected row (row.n = its number on screen) and replaces it with the cleaned link.
// Returns '' when all are fine, else the message for the first bad row.
function checkProductUrls(rows, key) {
  for (const row of rows) {
    const p = parseProductUrl(row[key]);
    if (p.error) return 'Row ' + row.n + ': ' + PRODUCT_URL_ERRORS[p.error];
    row[key] = p.url;
  }
  return '';
}

// Image positions: empty, or whole numbers from 1 separated by commas ("2, 3, 4")
function validPositions(s) {
  if (!s.trim()) return true;
  return /^\s*\d+(\s*,\s*\d+)*\s*$/.test(s) && s.split(',').every(v => Number(v) >= 1);
}
const POSITIONS_ERROR = 'Image positions must be numbers from 1 separated by commas, e.g. 2, 3, 4.';

// Device pickers and drop zones take JPG and PNG only
function isJpgPng(file) {
  return file.type ? /^image\/(jpeg|png)$/.test(file.type) : /\.(jpe?g|png)$/i.test(file.name);
}
// Status message naming the files a picker refused; does nothing for an empty list
function showRejectedFiles(names) {
  if (names.length) showStatus('error', '&#9888; Not added, JPG or PNG only: ' + names.map(escapeHtml).join(', '));
}

// Dropbox chooser (dropins.js in the page head); a status message when that script did not load
function dropboxChoose(options) {
  if (typeof Dropbox === 'undefined' || !Dropbox.choose) {
    return showStatus('error', '&#10007; Dropbox did not load. Turn off the ad blocker for this page or check the connection, then reload.');
  }
  Dropbox.choose(options);
}

// fetch that gives up after `seconds`. On a timeout the error has timedOut = true: the request may still
// have reached n8n, so the caller shows SUBMIT_TIMEOUT_MSG and not "cannot connect".
const SUBMIT_TIMEOUT_MSG = '&#9888; No answer from n8n in time, so the result is unknown. Check Telegram or Ads Manager before sending again.';
async function fetchWithTimeout(url, options, seconds) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), seconds * 1000);
  try {
    return await fetch(url, Object.assign({}, options, { signal: ctrl.signal }));
  } catch (err) {
    if (err && err.name === 'AbortError') {
      const e = new Error('No answer in ' + seconds + ' s');
      e.timedOut = true;
      throw e;
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

// Call in the `finally` of a submit. sent = false: the button works again. sent = true (n8n accepted the batch):
// the button stays disabled until something in the form changes (typing, a file or row added or removed),
// so a second click cannot send the same batch again. The status message is left as it is.
function finishSubmit(btn, sent) {
  if (!sent) { btn.disabled = false; return; }
  btn.disabled = true;
  const root = btn.closest('.card, .page') || document.body;
  // parts of the form that change by themselves, not because the user edited the batch
  // (#tcAuthChip: vid_scrubloop moves the password chip into .page, and saving a password redraws it)
  const QUIET = '#statusMsg, #payloadPreview, .combo-menu, .info-tip, #tcAuthScrim, #tcAuthChip';
  const isQuiet = node => {
    const el = node.nodeType === 1 ? node : node.parentElement;
    return !el || btn.contains(el) || !!el.closest(QUIET);
  };
  const onEdit = e => { if (!isQuiet(e.target)) unlock(); };
  // a paste the form handles itself (rows filled from Excel) fires no input event
  const onPaste = e => { if (e.defaultPrevented) onEdit(e); };
  const observer = new MutationObserver(muts => { if (muts.some(m => !isQuiet(m.target))) unlock(); });
  function unlock() {
    document.removeEventListener('input', onEdit, true);
    document.removeEventListener('change', onEdit, true);
    document.removeEventListener('paste', onPaste);
    observer.disconnect();
    btn.disabled = false;
  }
  document.addEventListener('input', onEdit, true);
  document.addEventListener('change', onEdit, true);
  document.addEventListener('paste', onPaste); // not capture: runs after the form's own handler
  observer.observe(root, { childList: true, subtree: true, characterData: true });
}

// type: success | error | loading (classes in forms.css)
function showStatus(type, html) {
  const el = document.getElementById('statusMsg');
  el.className = 'status ' + type;
  el.innerHTML = html;
}

// Google Drive folder ID from a folder link or a bare ID; '' when it is neither
function extractFolderId(input) {
  if (!input) return '';
  const trimmed = input.trim();
  const patterns = [
    /\/folders\/([a-zA-Z0-9_-]+)/,
    /[?&]id=([a-zA-Z0-9_-]+)/
  ];
  for (const p of patterns) {
    const m = trimmed.match(p);
    if (m) return m[1];
  }
  if (/^[a-zA-Z0-9_-]{15,}$/.test(trimmed)) return trimmed;
  return '';
}
