/* التقارير والإحصاءات */
(function (App) {
  'use strict';
  const U = App.util, { h, ltr, segmented, emptyState, table, page, panel, stats } = App.ui;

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
    return page('التقارير', null, h('div', { class: 'toolbar' }, quick,
      h('label', { class: 'inline' }, 'من', from), h('label', { class: 'inline' }, 'إلى', to)), out);
  }

  App.reports = { aggregate, columnsChart };
  App.views.reports = view;
})(window.App);
