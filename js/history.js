/* سجل العمليات: بحث وتصفية وتفاصيل وإعادة طباعة وتصدير CSV */
(function (App) {
  'use strict';
  const U = App.util, { h, ltr, icon, swatch, iconButton, segmented, emptyState, searchBox, button, toast, attempt, confirm, modal, page } = App.ui;
  const all = () => App.store.state.transactions;

  /* ---------- المنطق ---------- */
  function inRange(list, from, to) {
    return list.filter(t => {
      const day = U.dayKey(t.at);
      return (!from || day >= from) && (!to || day <= to);
    });
  }

  function find({ query, code, from, to, unprinted }) {
    return inRange(all(), from, to)
      .filter(t => (!code || t.productCode === code) && (!unprinted || !t.printed) &&
        U.matches(query, [t.productName, t.productCode, t.id, t.barcode]))
      .sort((a, b) => b.at.localeCompare(a.at));
  }

  const remove = id => App.store.commit({ transactions: all().filter(t => t.id !== id) });
  const sum = list => list.reduce((s, t) => s + t.finalTotal, 0);

  /** CSV لبرنامج Excel: BOM للعربية، وصيغة ="..." تحفظ أصفار الرموز وأرقام الباركود كاملة */
  function toCsv(list, separator) {
    const quote = v => '"' + String(v).replace(/"/g, '""') + '"';
    // منع تفسير النص المدخل كمعادلة
    const text = v => quote(/^[=+\-@\t\r]/.test(v) ? "'" + v : v);
    const exact = v => quote('="' + v + '"');
    const money = h => quote(U.toInput(h));
    const head = ['رقم العملية', 'التاريخ والوقت', 'المنتج', 'رمز المنتج', 'الكمية', 'سعر الورقة', 'مجموع الورق',
      'الخدمات', 'مجموع الخدمات', 'المجموع النهائي', 'الباركود', 'الملصقات المطبوعة'].map(quote);
    const rows = list.map(t => [exact(t.id), quote(U.formatDateTime(t.at)), text(t.productName), exact(t.productCode),
      quote(t.quantity), quote(U.formatUnit(t.paperTotal, t.quantity).replace(/,/g, '')), money(t.paperTotal),
      text(t.services.map(s => s.name + ' (' + s.qty + ' × ' + U.toInput(s.price) + ' = ' + U.toInput(s.total) + ')').join(' | ')),
      money(t.servicesTotal), money(t.finalTotal), exact(t.barcode), quote(t.printed)]);
    return '\uFEFF' + [head].concat(rows).map(r => r.join(separator)).join('\r\n');
  }

  /* ---------- الواجهة ---------- */
  const printState = t => t.printed
    ? h('span', { class: 'badge ok' }, icon('check'), 'طُبع ' + U.formatCount(t.printed))
    : h('span', { class: 'badge wait' }, icon('printer'), 'لم يُطبع');

  /** الباركود مقسومًا بصريًا إلى أجزائه الثلاثة */
  const barcodeText = value => h('span', { class: 'barcode-text num', dir: 'ltr' },
    h('span', {}, value.slice(0, 2)), h('span', {}, value.slice(2, 7)), h('span', {}, value.slice(7)));

  function details(t) {
    const row = (k, v, cls) => h('div', { class: cls }, h('dt', {}, k), h('dd', { class: 'num' }, v));
    let sample;
    try { sample = App.barcode.preview(t); } catch (e) { sample = h('p', { class: 'field-error' }, e.message); }
    modal({
      title: 'تفاصيل العملية', sheet: true, body: [h('div', { class: 'label-stage' }, sample),
        h('div', { class: 'sheet-id' }, h('div', {}, ltr(U.formatDateTime(t.at)), ltr(t.id, 'muted')), printState(t)),
        h('dl', { class: 'receipt' },
          row('المنتج', t.productName), row('رمز المنتج', ltr(t.productCode, 'code')),
          row('الورق: ' + U.formatCount(t.quantity) + ' × ' + U.formatUnit(t.paperTotal, t.quantity), U.formatAmount(t.paperTotal), 'rule'),
          t.services.map(s => row(s.name + ': ' + s.qty + ' × ' + U.formatAmount(s.price), U.formatAmount(s.total))),
          t.services.length ? row('مجموع الخدمات', U.formatAmount(t.servicesTotal), 'subtotal') : null,
          row('المجموع النهائي', U.formatMoney(t.finalTotal), 'total'), row('الباركود', barcodeText(t.barcode)))],
      actions: [{ label: 'إعادة الطباعة', kind: 'primary', value: 'print', icon: 'printer' },
        { label: 'تكرار العملية', value: 'repeat', icon: 'repeat' }, { label: 'حذف', kind: 'danger-text', value: 'remove', icon: 'trash' }]
    }).then(r => {
      if (r === 'remove') askRemove(t);
      if (r === 'print') App.barcode.reprintDialog(t);
      if (r === 'repeat') App.pricing.repeat(t);
    });
  }

  async function askRemove(t) {
    const ok = await confirm({ title: 'حذف العملية؟', danger: true, yes: 'حذف العملية',
      message: ['«' + t.productName + '» بمبلغ ' + U.formatMoney(t.finalTotal) + '، رقم ' + t.id + '.', 'تُحذف نهائيًا من السجل والتقارير، ولا يمكن التراجع.'] });
    if (ok && attempt(() => remove(t.id))) { toast('حُذفت العملية.'); App.refresh(); }
  }

  function opRow(t, withDate) {
    const at = U.formatDateTime(t.at);
    return h('li', { class: 'op' },
      h('button', { type: 'button', class: 'op-main', onclick: () => details(t), title: 'عرض التفاصيل' },
        h('span', { class: 'op-time num', dir: 'ltr' }, withDate ? [h('b', {}, at.slice(5, 10)), at.slice(11)] : at.slice(11)),
        h('span', { class: 'op-product' }, swatch(t.productCode), h('strong', {}, t.productName),
          h('span', { class: 'op-meta' }, ltr(t.productCode, 'code'), h('span', {}, 'الكمية ' + U.formatCount(t.quantity)),
            t.services.map(s => h('span', { class: 'op-service' }, s.name)))),
        barcodeText(t.barcode), printState(t),
        h('strong', { class: 'op-total num' }, U.formatMoney(t.finalTotal))),
      h('div', { class: 'op-actions' }, iconButton('printer', 'طباعة الملصق', () => App.barcode.reprintDialog(t)),
        iconButton('repeat', 'تكرار العملية', () => App.pricing.repeat(t)),
        iconButton('trash', 'حذف العملية', () => askRemove(t), 'danger-text')));
  }

  const flatList = rows => h('ul', { class: 'ops' }, rows.map(t => opRow(t, true)));

  function dayTitle(key) {
    const today = new Date(), yesterday = new Date();
    yesterday.setDate(today.getDate() - 1);
    const name = new Date(key + 'T12:00').toLocaleDateString('ar-SA-u-ca-gregory-nu-latn', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
    return key === U.dayKey(today) ? 'اليوم' : key === U.dayKey(yesterday) ? 'أمس' : name;
  }

  /** العمليات مجمّعة حسب اليوم، ولكل يوم عدده ومجموعه */
  function dayList(rows) {
    const totals = new Map();
    for (const t of rows) {
      const k = U.dayKey(t.at), e = totals.get(k) || { count: 0, value: 0 };
      e.count++;
      e.value += t.finalTotal;
      totals.set(k, e);
    }
    const root = h('div', { class: 'days' });
    const more = button('عرض المزيد', add, 'more');
    let shown = 0, day = '', list;
    function add() {
      more.remove();
      for (const t of rows.slice(shown, shown + 60)) {
        const k = U.dayKey(t.at);
        if (k !== day) {
          day = k;
          list = h('ul', { class: 'ops' });
          const e = totals.get(k);
          root.append(h('section', { class: 'day' }, h('header', {}, h('h2', {}, dayTitle(k)),
            h('span', { class: 'muted' }, 'العمليات: ' + U.formatCount(e.count)), h('strong', { class: 'num' }, U.formatMoney(e.value))), list));
        }
        list.append(opRow(t));
      }
      shown += 60;
      if (shown < rows.length) root.append(more);
    }
    add();
    return root;
  }

  // تبقى التصفية بعد الحذف أو إعادة الطباعة
  const CLEAR = { query: '', code: '', from: '', to: '', unprinted: false, quick: 'all' };
  const filters = Object.assign({}, CLEAR);

  function quickPick(quick) {
    const today = new Date(), week = new Date();
    week.setDate(today.getDate() - 6);
    Object.assign(filters, { quick, unprinted: quick === 'unprinted', to: '',
      from: quick === 'today' ? U.dayKey(today) : quick === 'week' ? U.dayKey(week) : '' });
    App.refresh();
  }

  function view() {
    if (!all().length) {
      return page('سجل العمليات', null, emptyState('receipt', 'كل عملية تسعير تحفظها تظهر هنا، مع ملصقها وتفاصيلها.',
        button('تسعير جديد', () => App.go('pricing'), 'primary', { icon: 'tag' })));
    }
    const list = h('div'), summary = h('div', { class: 'result-line' });
    let rows = [];
    const bind = (key, el) => {
      el.value = filters[key];
      el.addEventListener('input', () => {
        filters[key] = el.value;
        if (key === 'from' || key === 'to') {
          filters.quick = '';
          document.querySelectorAll('.segmented [aria-pressed]').forEach(b => b.setAttribute('aria-pressed', 'false'));
        }
        draw();
      });
      return el;
    };
    const products = new Map(all().map(t => [t.productCode, t.productName]));
    if (!products.has(filters.code)) filters.code = '';
    const quick = segmented('تصفية سريعة', [['all', 'الكل'], ['today', 'اليوم'], ['week', 'آخر 7 أيام'], ['unprinted', 'لم تُطبع']], filters.quick, quickPick);
    const inputs = [
      searchBox(bind('query', h('input', { type: 'search', placeholder: 'المنتج أو الرمز أو رقم العملية أو الباركود', 'aria-label': 'ابحث في السجل' }))),
      bind('code', h('select', { 'aria-label': 'تصفية بالمنتج' }, h('option', { value: '' }, 'كل المنتجات'),
        [...products].map(([code, name]) => h('option', { value: code }, name + ' (' + code + ')')))),
      h('label', { class: 'inline' }, 'من', bind('from', h('input', { type: 'date' }))),
      h('label', { class: 'inline' }, 'إلى', bind('to', h('input', { type: 'date' })))
    ];
    function draw() {
      rows = find(filters);
      const active = Object.keys(CLEAR).some(k => k !== 'quick' && filters[k] !== CLEAR[k]);
      const item = (label, value) => h('span', {}, label + ' ', h('strong', { class: 'num' }, value));
      summary.replaceChildren(item('العمليات', U.formatCount(rows.length)), item('المجموع', U.formatMoney(sum(rows))),
        ...(active ? [button('مسح التصفية', () => { Object.assign(filters, CLEAR); App.refresh(); }, 'link')] : []));
      list.replaceChildren(rows.length ? dayList(rows) : emptyState('search', 'لا توجد عمليات تطابق التصفية.'));
    }
    function exportCsv() {
      if (!rows.length) return toast('لا توجد عمليات لتصديرها.', 'warning');
      U.download('pricing-history-' + U.dayKey(new Date()) + '.csv', toCsv(rows, App.store.state.settings.csvSeparator), 'text/csv;charset=utf-8');
      toast('صُدّرت ' + rows.length + ' عملية إلى ملف CSV.');
    }
    draw();
    return page('سجل العمليات', button('تصدير CSV', exportCsv, '', { icon: 'download' }),
      h('div', { class: 'filters' }, quick, h('div', { class: 'toolbar' }, inputs)), summary, list);
  }

  App.history = { find, inRange, remove, toCsv, details, flatList };
  App.views.history = view;
})(window.App);
