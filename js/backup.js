/* النسخ الاحتياطي والاستعادة بصيغة JSON */
(function (App) {
  'use strict';
  const U = App.util, { h, button, toast, confirm, modal, panel } = App.ui;
  const APP_ID = 'paper-pricing-barcode';
  const NAMES = { products: 'المنتجات', services: 'الخدمات', transactions: 'العمليات' };

  /* ---------- المنطق ---------- */
  function serialize() {
    const s = App.store.state;
    return JSON.stringify({ app: APP_ID, schema: App.store.SCHEMA, exportedAt: new Date().toISOString(),
      data: { products: s.products, services: s.services, transactions: s.transactions, settings: s.settings } }, null, 2);
  }

  /** يقرأ النسخة ويدققها دون تغيير أي بيانات. يرمي خطأ واضحًا إذا كان الملف غير صالح */
  function parse(text) {
    let file;
    try { file = JSON.parse(String(text).replace(/^\uFEFF/, '')); } catch (e) { throw new Error('الملف تالف أو ليس بصيغة JSON. لم تتغير بياناتك.'); }
    if (!file || file.app !== APP_ID || !file.data) throw new Error('هذا الملف ليس نسخة احتياطية من هذا التطبيق.');
    if (!Number.isInteger(file.schema) || file.schema > App.store.SCHEMA) throw new Error('النسخة من إصدار أحدث من التطبيق ولا يمكن استيرادها هنا.');
    const out = { exportedAt: file.exportedAt, data: {}, rejected: 0 };
    for (const kind of App.store.COLLECTIONS) {
      if (!Array.isArray(file.data[kind])) throw new Error('النسخة ناقصة: قسم ' + NAMES[kind] + ' غير موجود.');
      const r = App.store.cleanList(kind, file.data[kind]);
      out.data[kind] = r.good;
      out.rejected += r.rejected;
    }
    out.data.settings = App.store.clean.settings(file.data.settings);
    if (!out.data.settings) throw new Error('النسخة ناقصة: قسم الإعدادات غير موجود.');
    return out;
  }

  const replaceAll = data => App.store.commit(Object.assign({}, data));

  /** ما في theirs وليس في mine، بالمعرّف أو بما يقوم مقامه */
  function newItems(mine, theirs) {
    const addNew = (a, b, keysOf) => {
      const seen = new Set(a.flatMap(keysOf));
      return b.filter(x => {
        const keys = keysOf(x);
        if (keys.some(k => seen.has(k))) return false;
        keys.forEach(k => seen.add(k));
        return true;
      });
    };
    return {
      products: addNew(mine.products, theirs.products, p => ['id:' + p.id, 'code:' + p.code]),
      services: addNew(mine.services, theirs.services, x => ['id:' + x.id, 'name:' + U.searchKey(x.name)]),
      transactions: addNew(mine.transactions, theirs.transactions, t => [t.id])
    };
  }

  /** يضيف الجديد فقط. الموجود لديك لا يتغير، والإعدادات الحالية تبقى */
  function merge(data) {
    const s = App.store.state, added = newItems(s, data);
    App.store.commit({ products: s.products.concat(added.products), services: s.services.concat(added.services),
      transactions: s.transactions.concat(added.transactions) });
    return { products: added.products.length, services: added.services.length, transactions: added.transactions.length };
  }

  /* ---------- الواجهة ---------- */
  function exportFile(tag) {
    const now = new Date();
    U.download('paper-pricing-' + (tag || 'backup') + '-' + U.formatDateTime(now).replace(/[: ]/g, '-') + '.json', serialize(), 'application/json');
  }

  function exportNow() {
    exportFile();
    App.store.markBackup();
    App.syncBackupStatus();
    toast('بدأ تنزيل النسخة الاحتياطية. احفظها خارج هذا الجهاز.');
  }

  /** تذكير عند وجود عمليات لم تُنسخ منذ أسبوع */
  function reminder() {
    const last = App.store.lastBackup();
    if (App.store.state.transactions.length < 5 || (last && Date.now() - Date.parse(last) < 7 * 864e5)) return null;
    const box = h('div', { class: 'notice' }, App.ui.icon('shield'),
      h('span', {}, (last ? 'آخر نسخة احتياطية كانت في ' + U.dayKey(last) + '.' : 'لم تصدّر نسخة احتياطية بعد.') + (App.sync.status === 'ok' ? ' احتفظ بنسخة في مكان آخر أيضًا.' : ' بياناتك محفوظة في هذا المتصفح فقط.')),
      button('تصدير نسخة الآن', () => { exportNow(); box.remove(); }, 'small', { icon: 'download' }));
    return box;
  }

  async function importFile(file) {
    let backup;
    try { backup = parse(await file.text()); } catch (e) { toast(e.message, 'error'); return; }
    const current = App.store.state;
    const row = (label, a, b) => h('tr', {}, h('th', { scope: 'row' }, label), h('td', { class: 'num' }, a), h('td', { class: 'num' }, b));
    const actions = [{ label: 'دمج الجديد فقط', kind: 'primary', value: 'merge' }];
    if (!backup.rejected) actions.push({ label: 'استبدال كل البيانات', kind: 'danger', value: 'replace' });
    actions.push({ label: 'إلغاء', value: null, id: 'cancel' });
    const choice = await modal({ title: 'معاينة النسخة الاحتياطية', actions, body: [
      h('p', {}, 'تاريخ النسخة: ', Number.isNaN(Date.parse(backup.exportedAt)) ? 'غير معروف' : U.formatDateTime(backup.exportedAt)),
      h('div', { class: 'table-wrap plain' }, h('table', {},
        h('thead', {}, h('tr', {}, h('td'), h('th', { scope: 'col' }, 'في النسخة'), h('th', { scope: 'col' }, 'لديك الآن'))),
        h('tbody', {}, App.store.COLLECTIONS.map(k => row(NAMES[k], backup.data[k].length, current[k].length))))),
      backup.rejected ? h('p', { class: 'field-error' }, 'عدد السجلات غير الصالحة في الملف: ' + backup.rejected + '. لن تُستورد، ولهذا أوقفنا الاستبدال الكامل.') : null,
      h('p', { class: 'hint' }, 'الدمج يضيف ما ليس لديك دون تغيير بياناتك أو إعداداتك.')
    ] });
    try {
      if (choice === 'merge') {
        const n = merge(backup.data);
        toast('اكتمل الدمج. منتجات: ' + n.products + '، خدمات: ' + n.services + '، عمليات: ' + n.transactions + '.');
      } else if (choice === 'replace') {
        const sure = await confirm({ title: 'استبدال كل بياناتك؟', danger: true, yes: 'استبدال البيانات',
          message: 'تحل النسخة محل المنتجات والخدمات والعمليات والإعدادات الحالية. سننزّل نسخة من بياناتك الحالية أولًا.' });
        if (!sure) return;
        exportFile('before-restore');
        replaceAll(backup.data);
        toast('استُعيدت النسخة الاحتياطية.');
      } else return;
      App.renderShell();
    } catch (e) { toast(e.message, 'error'); }
  }

  /** استعادة نسخة تلقائية من السيرفر، بالمعاينة نفسها */
  async function pickDaily() {
    try {
      const days = await App.sync.backups();
      if (!days.length) return toast('لا توجد نسخ تلقائية بعد. تُؤخذ أول نسخة في يوم العمل القادم.', 'warning');
      const day = await modal({ title: 'النسخ التلقائية', body: h('p', {}, 'كل نسخة هي البيانات كما كانت قبل أول تعديل في ذلك اليوم.'),
        actions: days.slice(0, 10).map(d => ({ label: d, value: d })).concat({ label: 'إلغاء', value: null, id: 'cancel' }) });
      if (day) importFile(new Blob([await App.sync.backups(day)]));
    } catch (e) { toast(e.message, 'error'); }
  }

  function backupPanel() {
    const picker = h('input', { type: 'file', accept: '.json,application/json', hidden: true, onchange: () => {
      if (picker.files[0]) importFile(picker.files[0]);
      picker.value = '';
    } });
    const ok = App.sync.status === 'ok';
    const place = App.sync.local
      ? ['بياناتك محفوظة في المجلد data على هذا الجهاز، وهي منفصلة عن بيانات الموقع. انقل بينهما بالتصدير والاستيراد.', 'ملف البيانات غير متصل، والحفظ الآن في هذا المتصفح فقط. شغّل التطبيق من start.bat.']
      : ['بيانات الموقع محفوظة في السيرفر، وهي نفسها عند كل من يفتح الرابط. تُؤخذ نسخة تلقائية كل يوم عمل.', 'لا يوجد اتصال بالسيرفر الآن. عملك محفوظ في هذا المتصفح، ويُرسل تلقائيًا عند عودة الاتصال.'];
    return panel(['shield', 'البيانات والنسخ الاحتياطي', place[ok ? 0 : 1]],
      h('div', { class: 'actions' },
        button('تصدير نسخة احتياطية', exportNow, 'primary', { icon: 'download' }),
        button('استيراد نسخة', () => picker.click(), '', { icon: 'upload' }), picker,
        !App.sync.local && button('النسخ التلقائية', pickDaily, '', { icon: 'shield' })));
  }

  App.backup = { APP_ID, newItems, serialize, parse, merge, replaceAll, importFile, reminder, panel: backupPanel };
})(window.App);
