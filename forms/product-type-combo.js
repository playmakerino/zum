/* Searchable product-type dropdown of forms 2, 7, 8 (markup: #productTypeCombo,
   #productTypeSearch, #product_type, #productTypeMenu). Each form calls initProductTypeCombo() once.
   New product type: add it to PRODUCT_TYPES here and to the n8n datatable "Product type settings". */
function initProductTypeCombo() {
  const PRODUCT_TYPES = [
    { value: 'QBS', label: 'Quilt bedding set' },
    { value: 'QBL', label: 'Quilt blanket' },
    { value: 'QTR', label: 'Quilt table runner' },
    { value: 'CTS', label: 'Crewneck T-Shirt' },
    { value: 'SLB', label: 'Sleep bag' },
    { value: 'BGS', label: 'Baby gift set' },
    { value: 'CSS', label: 'Crewneck sweatshirt' },
    { value: 'ZFR', label: 'Zippered Footie Romper' },
    { value: 'CZR', label: 'Convertible Zippy' },
    { value: 'SZR', label: 'Shorty Zippy' },
    { value: 'TPJ', label: 'Two Piece Long Sleeve Pajama Set' },
    { value: 'SPJ', label: 'Two Piece Short Sleeve Shorts Pajama Set' },
    { value: 'MPS', label: 'Men Pajama Set' },
    { value: 'WPS', label: 'Women Pajama Set' },
    { value: 'BLK', label: 'Blanket' },
    { value: 'BHD', label: 'Blanket Hoodie' },
    { value: 'WHB', label: 'Wearable Hooded Blanket' },
    { value: 'PLC', label: 'Pillow Case' },
    { value: 'SBP', label: 'Backpack' },
    { value: 'ACS', label: 'Adult Crewneck Sweatshirt' },
    { value: 'WCS', label: 'Women Crewneck Sweatshirt' },
    { value: 'MCS', label: 'Men Crewneck Sweatshirt' },
    { value: 'MCT', label: 'Men T Shirt' },
    { value: 'WCT', label: 'Women T Shirt' },
    { value: 'DRS', label: 'Twirl Dress' },
    { value: 'ZHD', label: 'Zip Hoodie' },
    { value: 'STB', label: 'Soft Toy Bunny' },
    { value: 'STRB', label: 'Stories Book' },
    { value: 'ACB', label: 'Activities Book' },
    { value: 'CLB', label: 'Colorable Book' },
    { value: 'ADC', label: 'Advent Calendar' },
    { value: 'BDS', label: 'Bodysuit' },
    { value: 'BBR', label: 'Bubble Romper' },
    { value: 'BED', label: 'Bedding Set' },
    { value: 'SWD', label: 'Swaddle Blanket' },
    { value: 'BNB', label: 'Banner' },
    { value: 'Hoop', label: 'Hoop' },
    { value: 'LPL', label: 'Letter Pillow' },
    { value: 'SPL', label: 'Shaped Pillow' },
    { value: 'PNT', label: 'Pennant' },
    { value: 'PPD', label: 'Poseable Plush Doll' },
    { value: 'ACP', label: 'Acrylic Plaque' },
    { value: 'CPS', label: 'Compression Socks' }
  ].sort((a, b) => a.label.localeCompare(b.label));
  const combo  = document.getElementById('productTypeCombo');
  const input  = document.getElementById('productTypeSearch');
  const hidden = document.getElementById('product_type');
  const menu   = document.getElementById('productTypeMenu');
  let filtered = PRODUCT_TYPES.slice();
  let activeIndex = -1;

  const labelFor = v => { const o = PRODUCT_TYPES.find(x => x.value === v); return o ? o.label : ''; };

  function render() {
    if (!filtered.length) { menu.innerHTML = '<div class="combo-empty">No match</div>'; return; }
    menu.innerHTML = filtered.map((o, i) =>
      `<div class="combo-opt${i === activeIndex ? ' active' : ''}" role="option" data-val="${escapeHtml(o.value)}">` +
        `<span>${escapeHtml(o.label)}</span><span class="opt-code">${escapeHtml(o.value)}</span>` +
      `</div>`
    ).join('');
  }

  function openMenu() {
    combo.classList.add('open');
    input.setAttribute('aria-expanded', 'true');
    filtered = PRODUCT_TYPES.slice();
    activeIndex = filtered.findIndex(o => o.value === hidden.value);
    render();
    input.select();
  }

  function closeMenu() {
    combo.classList.remove('open');
    input.setAttribute('aria-expanded', 'false');
    input.value = labelFor(hidden.value);
    activeIndex = -1;
  }

  function selectValue(val) {
    if (hidden.value !== val) {
      hidden.value = val;
      hidden.dispatchEvent(new Event('change', { bubbles: true }));
    }
    closeMenu();
  }

  function scrollActive() {
    const el = menu.querySelector('.combo-opt.active');
    if (el) el.scrollIntoView({ block: 'nearest' });
  }

  input.addEventListener('focus', openMenu);
  input.addEventListener('click', openMenu);

  input.addEventListener('input', () => {
    combo.classList.add('open');
    input.setAttribute('aria-expanded', 'true');
    const q = input.value.trim().toLowerCase();
    filtered = q
      ? PRODUCT_TYPES.filter(o => o.label.toLowerCase().includes(q) || o.value.toLowerCase().includes(q))
      : PRODUCT_TYPES.slice();
    activeIndex = filtered.length ? 0 : -1;
    render();
  });

  input.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (!combo.classList.contains('open')) return openMenu();
      activeIndex = Math.min(activeIndex + 1, filtered.length - 1);
      render(); scrollActive();
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (!combo.classList.contains('open')) return openMenu();
      activeIndex = Math.max(activeIndex - 1, 0);
      render(); scrollActive();
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (activeIndex >= 0 && filtered[activeIndex]) selectValue(filtered[activeIndex].value);
    } else if (e.key === 'Escape') {
      closeMenu(); input.blur();
    }
  });

  menu.addEventListener('mousedown', (e) => {
    const opt = e.target.closest('.combo-opt');
    if (!opt) return;
    e.preventDefault();
    selectValue(opt.getAttribute('data-val'));
  });

  document.addEventListener('click', (e) => {
    if (!combo.contains(e.target)) closeMenu();
  });

  // Leaving the box without choosing: typed text that is exactly one label or code selects that type,
  // anything else goes back to the label of the type still selected (so the box never shows a type that is not sent)
  input.addEventListener('blur', () => {
    const q = input.value.trim().toLowerCase();
    const hits = q ? PRODUCT_TYPES.filter(o => o.label.toLowerCase() === q || o.value.toLowerCase() === q) : [];
    if (hits.length === 1) selectValue(hits[0].value);
    else closeMenu();
  });

  input.value = labelFor(hidden.value);

  // Product URL placeholder of the chosen type: addRow() of the forms reads it, rows on screen follow a change
  const URL_PLACEHOLDERS = {
    QBS: 'https://zumbamboo.com/products/quilt-bedding-set',
    QBL: 'https://zumbamboo.com/products/quilted-blanket',
    QTR: 'https://zumbamboo.com/products/quilt-table-runner',
    CTS: 'https://zumbamboo.com/products/crewneck-t-shirt',
    SLB: 'https://zumbamboo.com/products/sleep-bag',
    BGS: 'https://zumbamboo.com/products/baby-gift-set',
    CSS: 'https://zumbamboo.com/products/crewneck-sweatshirt',
    ZFR: 'https://zumbamboo.com/products/zippered-footie-romper',
    CZR: 'https://zumbamboo.com/products/convertible-zippered-romper',
    SZR: 'https://zumbamboo.com/products/shorty-zippered-romper',
    TPJ: 'https://zumbamboo.com/products/two-piece-pajama-set',
    SPJ: 'https://zumbamboo.com/products/two-piece-short-sleeve-shorts-pajama-set',
    MPS: 'https://zumbamboo.com/products/men-pajama-set',
    WPS: 'https://zumbamboo.com/products/women-pajama-set',
    BLK: 'https://zumbamboo.com/products/blanket',
    BHD: 'https://zumbamboo.com/products/blanket-hoodie',
    PLC: 'https://zumbamboo.com/products/pillow-case',
    SBP: 'https://zumbamboo.com/products/backpack',
    ACS: 'https://zumbamboo.com/products/adult-crewneck-sweatshirt',
    WCS: 'https://zumbamboo.com/products/women-crewneck-sweatshirt',
    MCS: 'https://zumbamboo.com/products/men-crewneck-sweatshirt',
    DRS: 'https://zumbamboo.com/products/twirl-dress',
    ZHD: 'https://zumbamboo.com/products/zip-hoodie',
    STB: 'https://zumbamboo.com/products/soft-toy-bunny',
    STRB: 'https://zumbamboo.com/products/stories-book',
    BDS: 'https://zumbamboo.com/products/bodysuit',
    PPD: 'https://zumbamboo.com/products/poseable-plush-doll',
    BBR: 'https://zumbamboo.com/products/bubble-romper',
    BED: 'https://zumbamboo.com/products/bedding-set',
    SWD: 'https://zumbamboo.com/products/swaddle-blanket',
    BNB: 'https://zumbamboo.com/products/banner',
    Hoop: 'https://zumbamboo.com/products/hoop',
    LPL: 'https://zumbamboo.com/products/letter-pillow',
    PNT: 'https://zumbamboo.com/products/pennant',
    WHB: 'https://zumbamboo.com/products/wearable-hooded-blanket',
    MCT: 'https://zumbamboo.com/products/men-t-shirt',
    WCT: 'https://zumbamboo.com/products/women-t-shirt',
    ACB: 'https://zumbamboo.com/products/activities-book',
    CLB: 'https://zumbamboo.com/products/colorable-book',
    ADC: 'https://zumbamboo.com/products/advent-calendar',
    SPL: 'https://zumbamboo.com/products/shaped-pillow',
    ACP: 'https://zumbamboo.com/products/acrylic-plaque',
    CPS: 'https://zumbamboo.com/products/compression-socks'
  };
  const DEFAULT_URL_PLACEHOLDER = 'https://zumbamboo.com/products/product-handle';
  window.currentUrlPlaceholder = () => URL_PLACEHOLDERS[hidden.value] || DEFAULT_URL_PLACEHOLDER;
  hidden.addEventListener('change', () => {
    document.querySelectorAll('#rowsContainer .row-url').forEach(el => { el.placeholder = window.currentUrlPlaceholder(); });
  });

  // Forms call this after a successful submit so the next batch must pick a type again
  window.resetProductType = () => {
    hidden.value = '';
    input.value = '';
    hidden.dispatchEvent(new Event('change', { bubbles: true }));
  };
}
