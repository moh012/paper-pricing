/* التقارير والإحصاءات */
(function (App) {
  'use strict';
  const U = App.util, { h, ltr, segmented, emptyState, table, page, panel, stats, button, toast, attempt, modal } = App.ui;

  /* ---------- المنطق ---------- */
  function aggregate(list) {
    const r = { count: list.length, value: 0, sheets: 0, labels: 0 };
    const products = new Map(), services = new Map(), days = new Map(), months = new Map();
    const bump = (map, key, name, value) => {
      const e = map.get(key) || { key, name, count: 0, value: 0 };
      e.count++;
      e.value += value;
      map.set(key, e);
    };
    for (const t of list) {
      r.value += t.finalTotal;
      r.sheets += t.quantity;
      r.labels += t.printed;
      const day = U.dayKey(t.at);
      bump(products, t.productCode, t.productName, t.finalTotal);
      bump(days, day, day, t.finalTotal);
      bump(months, day.slice(0, 7), day.slice(0, 7), t.finalTotal);
      t.services.forEach(s => bump(services, U.searchKey(s.name), s.name, s.total));
    }
    const top = m => [...m.values()].sort((a, b) => b.count - a.count || b.value - a.value).slice(0, 8);
    const byDate = m => [...m.values()].sort((a, b) => a.key.localeCompare(b.key));
    return Object.assign(r, { products: top(products), services: top(services), days: byDate(days), months: byDate(months) });
  }

  /* ---------- Excel: صف لكل عملية، والملف المصدّر يُستورد كما هو ---------- */
  const COLUMNS = [{ title: 'رقم العملية', width: 22 }, { title: 'التاريخ', width: 18, format: 'date' }, { title: 'رقم الصنف', width: 11, format: 'code' },
    { title: 'اسم الصنف', width: 28 }, { title: 'عدد الأوراق', width: 12 }, { title: 'سعر الورقة', width: 12, format: 'unit' },
    { title: 'مجموع الورق', width: 13, format: 'money' }, { title: 'الخدمات', width: 40 }, { title: 'مجموع الخدمات', width: 15, format: 'money' },
    { title: 'المجموع النهائي', width: 16, format: 'money' }, { title: 'الباركود', width: 17 }, { title: 'الملصقات المطبوعة', width: 18 }];
  const HEADERS = { id: ['رقم العملية'], at: ['التاريخ', 'التاريخ والوقت'], code: ['رقم الصنف', 'رمز المنتج'], name: ['اسم الصنف', 'المنتج', 'اسم المنتج'],
    quantity: ['عدد الأوراق', 'الكمية'], unit: ['سعر الورقة'], paper: ['مجموع الورق'], services: ['الخدمات'], servicesTotal: ['مجموع الخدمات'],
    total: ['المجموع النهائي'], printed: ['الملصقات المطبوعة'] };

  const toExcel = list => App.excel.write('المبيعات', COLUMNS, list.slice().sort((a, b) => a.at.localeCompare(b.at)).map(t =>
    [t.id, App.excel.fromDate(t.at), Number(t.productCode), t.productName, t.quantity, t.paperTotal / t.quantity / 100, t.paperTotal / 100,
      t.services.map(s => s.name + ' (' + s.qty + ' × ' + U.toInput(s.price) + ' = ' + U.toInput(s.total) + ')').join(' | '),
      t.servicesTotal / 100, t.finalTotal / 100, t.barcode, t.printed]));

  const readRows = sheets => App.excel.records(sheets, HEADERS, ['at', 'code', 'quantity'],
    'لم نجد الأعمدة المطلوبة: التاريخ، رقم الصنف، عدد الأوراق. صدّر تقريرًا من هنا واستعمله نموذجًا.');

  /** خلية تاريخ حقيقية، أو نص مثل 2026-01-31 14:05 أو 31/1/2026. يعيد ISO أو '' */
  function readDate(value) {
    let d;
    if (typeof value === 'number') d = App.excel.toDate(value);
    else {
      const s = U.latinDigits(value), time = '(?:[ T]+(\\d{1,2}):(\\d{2})(?::\\d{2})?)?$';
      let m = new RegExp('^(\\d{4})[-/](\\d{1,2})[-/](\\d{1,2})' + time).exec(s);
      if (!m && (m = new RegExp('^(\\d{1,2})[-/](\\d{1,2})[-/](\\d{4})' + time).exec(s))) [m[1], m[3]] = [m[3], m[1]];
      if (!m) return '';
      d = new Date(+m[1], m[2] - 1, +m[3], +(m[4] || 0), +(m[5] || 0));
      if (d.getMonth() !== m[2] - 1 || d.getDate() !== +m[3]) return '';
    }
    return d.getFullYear() >= 2000 && d.getFullYear() < 2100 ? d.toISOString() : '';
  }

  /** «تغليف (1 × 5.00 = 5.00) | قص (2 × 2.00)» ← سطور خدمات، أو null إن لم تُفهم */
  function readServices(text) {
    const lines = [], item = /(.+?) ?\((\d+) ?[×x*] ?(\d+(?:\.\d{1,2})?)(?: ?= ?\d+(?:\.\d{1,2})?)?\)(?: ?\| ?|$)/y;
    const s = U.latinDigits(text);
    while (item.lastIndex < s.length) {
      const m = item.exec(s);
      if (!m) return null;
      const known = App.store.state.services.find(x => U.searchKey(x.name) === U.searchKey(m[1]));
      const qty = U.parseCount(m[2]), price = U.parseMoney(m[3]);
      if (!qty || Number.isNaN(price)) return null;
      lines.push({ serviceId: known ? known.id : '', name: m[1], price, qty });
    }
    return lines;
  }

  /** رقم ثابت لصف بلا رقم عملية، حتى لا يتكرر عند استيراد الملف نفسه مرة ثانية */
  function rowId(text) {
    let a = 5381, b = 52711;
    for (const ch of text) { const c = ch.codePointAt(0); a = Math.imul(a, 33) ^ c; b = Math.imul(b, 31) + c | 0; }
    return 'XL-' + (a >>> 0).toString(36) + (b >>> 0).toString(36);
  }

  /** عملية من صف، أو يرمي سبب الرفض */
  function readRow(r) {
    const filled = f => r[f] !== undefined && r[f] !== '';
    const money = (f, label) => {
      if (!filled(f)) return null;
      const m = U.cellMoney(r[f]).money;
      if (Number.isNaN(m)) throw new Error(label + ' «' + r[f] + '» مبلغ غير صحيح.');
      return m;
    };
    const at = readDate(r.at), code = U.latinDigits(r.code).padStart(5, '0'), quantity = U.parseCount(r.quantity);
    if (!at) throw new Error('التاريخ «' + r.at + '» غير مفهوم. اكتبه مثل 2026-01-31.');
    if (!/^\d{5}$/.test(code) || !filled('code')) throw new Error('رقم الصنف «' + r.code + '» غير صحيح.');
    if (!quantity) throw new Error('عدد الأوراق «' + r.quantity + '» غير صحيح.');
    const product = App.store.state.products.find(p => p.code === code);
    const name = filled('name') ? String(r.name) : product ? product.name : '';
    if (!name) throw new Error('اسم الصنف فارغ، والرقم ' + code + ' ليس في منتجاتك.');
    const services = readServices(filled('services') ? r.services : '');
    if (!services) throw new Error('الخدمات غير مفهومة. اكتبها مثل: تغليف (1 × 5.00).');
    const extra = services.reduce((s, l) => s + l.price * l.qty, 0);
    const total = money('total', 'المجموع النهائي'), stated = money('servicesTotal', 'مجموع الخدمات'), unit = money('unit', 'سعر الورقة');
    if (stated !== null && stated !== extra) throw new Error('مجموع الخدمات لا يطابق تفاصيلها.');
    let paper = money('paper', 'مجموع الورق');
    if (paper === null) paper = unit !== null ? quantity * unit : total !== null ? total - extra : null;
    if (paper === null || paper < 0) throw new Error('لا يوجد سعر صحيح في الصف.');
    if (unit !== null && Math.abs(unit - paper / quantity) > 1) throw new Error('سعر الورقة لا يطابق مجموع الورق.');
    if (total !== null && total !== paper + extra) throw new Error('المجموع النهائي لا يساوي الورق مع الخدمات.');
    const finalTotal = paper + extra, current = U.priceBarcode(code, finalTotal);
    const printed = U.parseCount(r.printed) || 0;
    return { id: filled('id') ? String(r.id) : '', at, productId: product ? product.id : '', productName: name, productCode: code, quantity,
      unitPrice: Math.round(paper / quantity), paperTotal: paper, services, finalTotal,
      barcode: current.length === 13 ? current : '21' + code + String(finalTotal).padStart(6, '0'),
      copies: Math.min(printed || 1, App.store.limits.maxCopies), printed };
  }

  /** يحسب نتيجة الاستيراد دون حفظ. العملية الموجودة برقمها لا تتغير */
  function planImport(rows) {
    const mine = App.store.state.transactions, known = new Set(mine.map(t => t.id)), seen = new Set(), repeats = new Map();
    const plan = { added: [], same: 0, errors: [], value: 0 };
    for (const r of rows) {
      try {
        const t = readRow(r);
        if (!t.id) {
          const text = [t.at, t.productCode, t.quantity, t.finalTotal, r.services || ''].join('|'), n = repeats.get(text) || 0;
          repeats.set(text, n + 1); // بيعتان متطابقتان في الملف نفسه عمليتان
          t.id = rowId(text + '|' + n);
        }
        if (seen.has(t.id)) throw new Error('رقم العملية ' + t.id + ' مكرر في الملف.');
        const tx = App.store.clean.transactions(t);
        if (!tx) throw new Error(t.finalTotal > 999999 ? 'المجموع أكبر من الحد المسموح.' : 'بيانات العملية غير صالحة.');
        seen.add(tx.id);
        if (known.has(tx.id)) { plan.same++; continue; }
        plan.added.push(tx);
        plan.value += tx.finalTotal;
      } catch (e) { plan.errors.push('الصف ' + r.row + ': ' + e.message); }
    }
    return plan;
  }

  async function importExcel(file) {
    let rows;
    try {
      rows = readRows(await App.excel.read(file));
      if (!rows.length) throw new Error('الملف لا يحتوي على عمليات.');
    } catch (e) { toast(e.message, 'error'); return; }
    const plan = planImport(rows), n = plan.added.length, SHOWN = 8;
    const count = (label, value) => h('tr', {}, h('th', { scope: 'row' }, label), h('td', { class: 'num' }, value));
    const ok = await modal({ title: 'استيراد المبيعات من Excel', body: [
      h('div', { class: 'table-wrap plain' }, h('table', {}, h('tbody', {}, count('عمليات جديدة', U.formatCount(n)), count('قيمتها', U.formatMoney(plan.value)),
        count('موجودة لديك ولن تتغير', U.formatCount(plan.same)), count('صفوف مرفوضة', U.formatCount(plan.errors.length))))),
      plan.errors.length ? h('div', { class: 'field-error' }, plan.errors.slice(0, SHOWN).map(x => h('p', {}, x)),
        plan.errors.length > SHOWN && h('p', {}, 'وصفوف أخرى: ' + (plan.errors.length - SHOWN) + '.')) : null,
      h('p', { class: 'hint' }, 'تُضاف العمليات الجديدة إلى السجل والتقارير. المطابقة برقم العملية.')
    ], actions: (n ? [{ label: 'استيراد', kind: 'primary', value: true, id: 'import' }] : []).concat({ label: n ? 'إلغاء' : 'إغلاق', value: false, id: 'cancel' }) });
    // يُعاد الحساب عند الحفظ، فقد تتغير العمليات أثناء المعاينة
    if (!ok || !attempt(() => App.store.commit({ transactions: App.store.state.transactions.concat(planImport(rows).added) }))) return;
    toast('اكتمل الاستيراد. عمليات جديدة: ' + n + '.');
    range.from = range.to = ''; // حتى تظهر المستوردة مهما كان تاريخها
    App.refresh();
  }

  /* ---------- الواجهة ---------- */
  const ranking = (items, empty) => items.length
    ? h('ol', { class: 'ranking' }, items.map(i => h('li', {},
      h('div', {}, h('span', {}, i.name), h('span', { class: 'num' }, 'مرات: ' + U.formatCount(i.count))),
      h('i', { style: 'width:' + (i.count / items[0].count * 100) + '%' }))))
    : h('p', { class: 'hint' }, empty);

  function columnsChart(items) {
    const max = Math.max(1, ...items.map(i => i.value));
    const label = items.map(i => (i.label || i.key) + ' ' + U.formatAmount(i.value)).join('، ');
    return h('div', { class: 'chart' + (items.length <= 10 ? ' labelled' : ''), role: 'img', 'aria-label': 'قيمة العمليات: ' + label },
      items.map(i => h('div', { title: i.key + ': ' + U.formatAmount(i.value) },
        h('b', { class: 'num' }, i.value ? U.formatCount(Math.round(i.value / 100)) : ''),
        h('i', { class: i.value ? '' : 'zero', style: 'height:calc((100% - 46px) * ' + (i.value / max).toFixed(4) + ')' }),
        h('span', { dir: i.label ? 'rtl' : 'ltr' }, i.label || i.key.slice(-5)))));
  }

  const today = () => U.dayKey(new Date());
  const range = { from: today().slice(0, 8) + '01', to: '' };
  let mode = 'days';

  function view() {
    const out = h('div', { class: 'stack' });
    const from = h('input', { type: 'date', value: range.from, onchange: read });
    const to = h('input', { type: 'date', value: range.to, onchange: read });
    const presets = { today: [today(), today()], month: [today().slice(0, 8) + '01', ''], all: ['', ''] };
    const quick = h('div');
    const preset = name => { [from.value, to.value] = presets[name]; read(); };
    function read() { range.from = from.value; range.to = to.value; draw(); }
    function draw() {
      const active = Object.keys(presets).find(k => presets[k][0] === range.from && presets[k][1] === range.to);
      quick.replaceChildren(segmented('الفترة', [['today', 'اليوم'], ['month', 'هذا الشهر'], ['all', 'كل الفترات']], active, preset));
      if (range.from && range.to && range.from > range.to) {
        return out.replaceChildren(emptyState('alert', 'تاريخ البداية بعد تاريخ النهاية. عدّل أحدهما.'));
      }
      const r = aggregate(App.history.inRange(App.store.state.transactions, range.from, range.to));
      const items = r[mode];
      out.replaceChildren(
        stats([['قيمة العمليات', U.formatMoney(r.value), 'wallet'], ['عمليات التسعير', U.formatCount(r.count), 'receipt'],
          ['الأوراق المسعّرة', U.formatCount(r.sheets), 'sheet'], ['الملصقات المطبوعة', U.formatCount(r.labels), 'printer']]),
        r.count ? [
          panel(['chart', 'ملخص الفترة'], segmented('تجميع الملخص', [['days', 'يومي'], ['months', 'شهري']], mode, m => { mode = m; draw(); }),
            columnsChart(items.slice(-31)),
            items.length > 31 && h('p', { class: 'hint' }, 'يعرض الرسم آخر 31 يومًا فيها عمليات، والجدول كل الأيام.'),
            table([{ title: mode === 'days' ? 'اليوم' : 'الشهر', cell: i => ltr(i.key) },
              { title: 'العمليات', cell: i => U.formatCount(i.count), cls: 'num' },
              { title: 'القيمة', cell: i => U.formatMoney(i.value), cls: 'num' }], items.slice().reverse(), '', 31)),
          h('div', { class: 'grid2' },
            panel(['box', 'المنتجات الأكثر تسعيرًا'], ranking(r.products, '')),
            panel(['scissors', 'الخدمات الأكثر اختيارًا'], ranking(r.services, 'لم تُختر أي خدمة في هذه الفترة.')))
        ].flat().reduce((f, n) => { f.append(n); return f; }, document.createDocumentFragment())
          : emptyState('chart', 'لا توجد عمليات في هذه الفترة.'));
    }
    draw();
    function exportExcel() {
      const list = App.history.inRange(App.store.state.transactions, range.from, range.to);
      if (!list.length) return toast('لا توجد عمليات في هذه الفترة لتصديرها.', 'warning');
      const days = list.map(t => U.dayKey(t.at)).sort();
      U.download('تقرير-المبيعات-' + (range.from || days[0]) + '-إلى-' + (range.to || days.at(-1)) + '.xlsx', toExcel(list), '');
      toast('بدأ تنزيل تقرير المبيعات. العمليات: ' + U.formatCount(list.length) + '.');
    }
    const picker = h('input', { type: 'file', accept: '.xlsx', hidden: true, onchange: () => {
      if (picker.files[0]) importExcel(picker.files[0]);
      picker.value = '';
    } });
    return page('التقارير', [button('استيراد Excel', () => picker.click(), '', { icon: 'upload' }), picker,
      button('تصدير Excel', exportExcel, 'primary', { icon: 'download' })], h('div', { class: 'toolbar' }, quick,
      h('label', { class: 'inline' }, 'من', from), h('label', { class: 'inline' }, 'إلى', to)), out);
  }

  App.reports = { aggregate, columnsChart, toExcel, readRows, planImport, importExcel };
  App.views.reports = view;
})(window.App);
