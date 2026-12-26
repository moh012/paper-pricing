/* إدارة المنتجات */
(function (App) {
  'use strict';
  const U = App.util, { h, ltr, swatch, button, iconButton, emptyState, searchBox, toast, attempt, confirm, modal, formDialog, table, page } = App.ui;
  const all = () => App.store.state.products;

  /* ---------- المنطق ---------- */
  /** يحفظ منتجًا جديدًا أو معدلًا. يعيد أخطاء الحقول أو null */
  function save(values, id) {
    const name = U.cleanText(values.name), code = U.latinDigits(values.code).trim(), price = U.parseMoney(values.price);
    const old = all().find(p => p.id === id) || { cost: null, unit: '', notes: '' };
    // الحقول الاختيارية: ما لم يُرسل يبقى كما هو، والتكلفة الفارغة تعني «غير مسجلة»
    const cost = values.cost === undefined ? old.cost : String(values.cost).trim() ? U.parseMoney(values.cost) : null;
    const unit = values.unit === undefined ? old.unit : U.cleanText(values.unit, 20);
    const notes = values.notes === undefined ? old.notes : U.cleanText(values.notes, 200);
    const errors = {};
    if (!name) errors.name = 'اكتب اسم المنتج.';
    if (!/^\d{5}$/.test(code)) errors.code = 'الرمز 5 أرقام بالضبط، مثل 00001.';
    else {
      const owner = all().find(p => p.code === code && p.id !== id);
      if (owner) errors.code = 'الرمز مستخدم للمنتج «' + owner.name + '».';
    }
    if (!(price >= 1)) errors.price = 'أدخل سعرًا أكبر من صفر بخانتين عشريتين كحد أقصى، مثل 0.10.';
    if (Number.isNaN(cost)) errors.cost = 'أدخل تكلفة صحيحة بخانتين عشريتين كحد أقصى، مثل 0.32، أو اترك الحقل فارغًا.';
    if (Object.keys(errors).length) return errors;
    const now = new Date().toISOString();
    App.store.commit({ products: id
      ? all().map(p => p.id === id ? Object.assign({}, p, { name, code, price, cost, unit, notes, updatedAt: now }) : p)
      : all().concat({ id: U.recordId(), name, code, price, cost, unit, notes, createdAt: now, updatedAt: now }) });
    return null;
  }

  const remove = id => App.store.commit({ products: all().filter(p => p.id !== id) });

  /* ---------- Excel ---------- */
  const COLUMNS = [
    { title: 'م', width: 7 }, { title: 'رقم الصنف', width: 14, format: 'code' }, { title: 'اسم الصنف', width: 36 }, { title: 'الوحدة', width: 11 },
    { title: 'التكلفة', width: 12, format: 'money' }, { title: 'سعر البيع', width: 13, format: 'money' }, { title: 'ملاحظات', width: 24 }
  ];
  const HEADERS = { code: ['رقم الصنف', 'رمز المنتج', 'الرمز'], name: ['اسم الصنف', 'اسم المنتج', 'الصنف'], unit: ['الوحدة'],
    cost: ['التكلفة', 'سعر التكلفة'], price: ['سعر البيع', 'السعر'], notes: ['ملاحظات', 'الملاحظات'] };
  const REQUIRED = ['code', 'name', 'price'];
  const byCode = (a, b) => a.code.localeCompare(b.code);

  const toExcel = () => App.excel.write('المنتجات', COLUMNS, all().slice().sort(byCode).map((p, i) =>
    [i + 1, Number(p.code), p.name, p.unit, p.cost === null ? null : p.cost / 100, p.price / 100,
      /^[1-9]\d{0,8}$/.test(p.notes) ? Number(p.notes) : p.notes]));

  /** يجد صف العناوين في أول ورقة تحتويه، ويعيد الصفوف بعده بأسماء الحقول. العمود الغائب لا يظهر في السجل */
  function readRows(sheets) {
    for (const rows of sheets) {
      for (let i = 0; i < Math.min(rows.length, 20); i++) {
        const titles = Array.from(rows[i].cells, x => U.searchKey(x)), at = {};
        for (const f in HEADERS) {
          const c = titles.findIndex(t => HEADERS[f].some(name => U.searchKey(name) === t));
          if (c >= 0) at[f] = c;
        }
        if (REQUIRED.some(f => !(f in at))) continue;
        return rows.slice(i + 1).map(({ row, cells }) => {
          const r = { row };
          for (const f in at) r[f] = typeof cells[at[f]] === 'number' ? cells[at[f]] : U.cleanText(cells[at[f]], 1000);
          return r;
        }).filter(r => Object.keys(at).some(f => r[f] !== ''));
      }
    }
    throw new Error('لم نجد الأعمدة المطلوبة: رقم الصنف، اسم الصنف، سعر البيع. صدّر ملفًا من هنا واستعمله نموذجًا.');
  }

  /** خلية مبلغ ← هللات. العدد الناتج عن معادلة قد يحمل خانات أكثر، فيُقرّب إلى أقرب هللة */
  function cellMoney(value) {
    if (typeof value !== 'number') return { money: U.parseMoney(value) };
    const exact = Number((value * 100).toPrecision(12)), money = Math.round(exact);
    return { money: value >= 0 && money <= 999999999 ? money : NaN, rounded: money !== exact };
  }

  /** يحسب نتيجة الاستيراد دون حفظ. المطابقة برقم الصنف، والخلية الفارغة لا تمسح قيمة موجودة */
  function planImport(rows) {
    const now = new Date().toISOString(), mine = new Map(all().map(p => [p.code, p])), seen = new Set();
    const plan = { added: 0, updated: 0, same: 0, rounded: 0, errors: [], products: [] };
    for (const r of rows) {
      const reject = message => plan.errors.push('الصف ' + r.row + ': ' + message);
      const digits = U.latinDigits(r.code), code = digits.padStart(5, '0'); // Excel يحذف الأصفار من أول الرقم
      if (!/^\d{1,5}$/.test(digits)) { reject('رقم الصنف «' + r.code + '» يجب ألا يتجاوز 5 أرقام.'); continue; }
      if (seen.has(code)) { reject('رقم الصنف ' + code + ' مكرر في الملف.'); continue; }
      seen.add(code);
      const old = mine.get(code), next = Object.assign({ id: U.recordId(), code, name: '', price: 0, cost: null, unit: '', notes: '', createdAt: now, updatedAt: now }, old);
      let problem = '', rounded = false;
      for (const [f, max, label] of [['name', 60, 'اسم الصنف'], ['unit', 20, 'الوحدة'], ['notes', 200, 'الملاحظات']]) {
        const text = String(r[f] === undefined ? '' : r[f]);
        if (text.length > max) problem = problem || label + ' أطول من ' + max + ' حرفًا.';
        else if (text) next[f] = text;
      }
      for (const [f, label] of [['cost', 'التكلفة'], ['price', 'سعر البيع']]) {
        if (r[f] === undefined || r[f] === '') continue;
        const m = cellMoney(r[f]);
        if (Number.isNaN(m.money)) problem = problem || label + ' «' + r[f] + '» مبلغ غير صحيح.';
        next[f] = m.money;
        rounded = rounded || m.rounded;
      }
      if (!next.name) problem = problem || 'اسم الصنف فارغ.';
      if (!(next.price >= 1)) problem = problem || 'سعر البيع يجب أن يكون أكبر من صفر.';
      if (problem) { reject(problem); continue; }
      if (rounded) plan.rounded++;
      if (!old) plan.added++;
      else if (['name', 'price', 'cost', 'unit', 'notes'].some(f => old[f] !== next[f])) { plan.updated++; next.updatedAt = now; }
      else { plan.same++; continue; }
      mine.set(code, next);
    }
    plan.products = [...mine.values()];
    return plan;
  }

  /* ---------- الواجهة ---------- */
  function exportExcel() {
    U.download('المنتجات-' + U.dayKey(new Date()) + '.xlsx', toExcel(), '');
    toast(all().length ? 'بدأ تنزيل ملف المنتجات.' : 'بدأ تنزيل نموذج فارغ. املأه ثم استورده.');
  }

  async function importExcel(file) {
    let rows;
    try {
      rows = readRows(await App.excel.read(file));
      if (!rows.length) throw new Error('الملف لا يحتوي على أصناف.');
    } catch (e) { toast(e.message, 'error'); return; }
    const plan = planImport(rows), changes = plan.added + plan.updated, SHOWN = 8;
    const count = (label, n) => h('tr', {}, h('th', { scope: 'row' }, label), h('td', { class: 'num' }, U.formatCount(n)));
    const ok = await modal({ title: 'استيراد المنتجات من Excel', body: [
      h('div', { class: 'table-wrap plain' }, h('table', {}, h('tbody', {}, count('منتجات جديدة', plan.added), count('منتجات تُحدَّث', plan.updated),
        count('بلا تغيير', plan.same), count('صفوف مرفوضة', plan.errors.length)))),
      plan.errors.length ? h('div', { class: 'field-error' }, plan.errors.slice(0, SHOWN).map(x => h('p', {}, x)),
        plan.errors.length > SHOWN && h('p', {}, 'وصفوف أخرى: ' + (plan.errors.length - SHOWN) + '.')) : null,
      plan.rounded ? h('p', { class: 'hint' }, 'أصناف قُرّبت مبالغها إلى خانتين عشريتين: ' + plan.rounded + '.') : null,
      h('p', { class: 'hint' }, 'المطابقة برقم الصنف. المنتجات غير الموجودة في الملف تبقى كما هي، والخلية الفارغة لا تمسح قيمة مسجلة.')
    ], actions: (changes ? [{ label: 'استيراد', kind: 'primary', value: true, id: 'import' }] : []).concat({ label: changes ? 'إلغاء' : 'إغلاق', value: false, id: 'cancel' }) });
    // يُعاد الحساب عند الحفظ، فقد تتغير المنتجات من تبويب آخر أثناء المعاينة
    if (!ok || !attempt(() => App.store.commit({ products: planImport(rows).products }))) return;
    toast('اكتمل الاستيراد. جديدة: ' + plan.added + '، محدّثة: ' + plan.updated + '.');
    App.refresh();
  }

  function edit(product) {
    const p = product || { name: '', code: '', cost: null, unit: 'حبة', notes: '' }, cur = App.store.state.settings.currency;
    formDialog({
      title: product ? 'تعديل المنتج' : 'إضافة منتج',
      submitLabel: product ? 'حفظ التعديلات' : 'إضافة المنتج',
      fields: [
        { name: 'name', label: 'اسم المنتج', attrs: { value: p.name, maxlength: 60 } },
        { name: 'code', label: 'رمز المنتج', hint: '5 أرقام لا تتكرر، وتدخل في الباركود.', attrs: { value: p.code, maxlength: 5, inputmode: 'numeric' } },
        { name: 'price', label: 'سعر البيع الافتراضي (' + cur + ')',
          hint: product && 'لا يؤثر التعديل في العمليات المحفوظة سابقًا.',
          attrs: { value: product ? U.toInput(p.price) : '', inputmode: 'decimal' } },
        { name: 'cost', label: 'سعر التكلفة (' + cur + ')', hint: 'اختياري. يظهر في شاشة التسعير للاطلاع فقط، ولا يُطبع على الملصق.',
          attrs: { value: p.cost === null ? '' : U.toInput(p.cost), inputmode: 'decimal' } },
        { name: 'unit', label: 'الوحدة', attrs: { value: p.unit, maxlength: 20 } },
        { name: 'notes', label: 'ملاحظات', attrs: { value: p.notes, maxlength: 200 } }
      ],
      onSubmit: values => save(values, product && product.id)
    }).then(ok => {
      if (!ok) return;
      toast(product ? 'حُفظت تعديلات المنتج.' : 'أُضيف المنتج.');
      App.refresh();
    });
  }

  async function askRemove(p) {
    const ok = await confirm({ title: 'حذف المنتج «' + p.name + '»؟', danger: true, yes: 'حذف المنتج',
      message: 'لن يظهر في التسعير بعد الآن. تبقى عملياته المحفوظة في السجل كما هي.' });
    if (ok && attempt(() => remove(p.id))) { toast('حُذف المنتج.'); App.refresh(); }
  }

  function view() {
    const list = h('div');
    const search = h('input', { type: 'search', placeholder: 'ابحث بالاسم أو الرمز', 'aria-label': 'ابحث في المنتجات', oninput: draw });
    function draw() {
      const rows = all().filter(p => U.matches(search.value, [p.name, p.code]))
        .sort(byCode);
      list.replaceChildren(table([
        { title: 'المنتج', cls: 'name-cell', cell: p => h('span', { class: 'named' }, swatch(p.code), h('span', {}, h('strong', {}, p.name),
          (p.unit || p.notes) && h('div', { class: 'hint' }, [p.unit, p.notes].filter(Boolean).join('، ')))) },
        { title: 'الرمز', cell: p => ltr(p.code, 'code') },
        { title: 'التكلفة', cell: p => p.cost === null ? '—' : U.formatMoney(p.cost), cls: 'num' },
        { title: 'سعر البيع', cell: p => h('strong', {}, U.formatMoney(p.price)), cls: 'num' },
        { title: 'أُضيف', cell: p => ltr(U.dayKey(p.createdAt)) },
        { title: 'آخر تحديث', cell: p => ltr(U.formatDateTime(p.updatedAt)) },
        { title: 'إجراءات', cls: 'row-actions', cell: p => [
          button('تسعير', () => App.pricing.startWith(p), 'small soft', { icon: 'tag' }),
          iconButton('edit', 'تعديل ' + p.name, () => edit(p)), iconButton('trash', 'حذف ' + p.name, () => askRemove(p), 'danger-text')] }
      ], rows, all().length ? emptyState('search', 'لا يوجد منتج يطابق البحث.')
        : emptyState('box', 'أضف أول منتج برمزه وسعر البيع، أو استورد قائمتك من Excel.', button('إضافة منتج', () => edit(), 'primary', { icon: 'plus' }))));
    }
    draw();
    const picker = h('input', { type: 'file', accept: '.xlsx', hidden: true, onchange: () => {
      if (picker.files[0]) importExcel(picker.files[0]);
      picker.value = '';
    } });
    return page('المنتجات', [button('استيراد Excel', () => picker.click(), '', { icon: 'upload' }), picker,
      button('تصدير Excel', exportExcel, '', { icon: 'download' }), button('إضافة منتج', () => edit(), 'primary', { icon: 'plus' })],
      all().length ? h('div', { class: 'toolbar' }, searchBox(search)) : null, list);
  }

  App.products = { save, remove, all, toExcel, readRows, planImport, importExcel };
  App.views.products = view;
})(window.App);
