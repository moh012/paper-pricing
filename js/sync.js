/* ملف البيانات المشترك: نسخة واحدة على القرص (data/paper-pricing-data.json) يقرؤها كل متصفح عبر print-helper.ps1.
   - LocalStorage يبقى نسخة عمل سريعة، ويُحفظ فيه ما لم يصل إلى الملف بعد إن كان البرنامج متوقفًا.
   - لا يُكتب الملف إلا فوق النسخة التي نعرفها. إن غيّره متصفح آخر نقرأ الجديد ثم نعيد تطبيق تعديلاتنا عليه. */
(function (App) {
  'use strict';
  const store = App.store, KINDS = store.COLLECTIONS;
  const OFFLINE = 'ملف البيانات غير متصل، والحفظ الآن في هذا المتصفح فقط. شغّل التطبيق من start.bat.';
  const sync = { status: 'off', message: '', run, start };
  let running = null, again = false, onChange = () => {};

  /* ---------- الدمج ---------- */
  const hasTouched = t => Boolean(t.settings) || KINDS.some(k => t[k] && t[k].length);
  const isDefault = s => JSON.stringify(s) === JSON.stringify(store.clean.settings(store.DEFAULT_SETTINGS));
  const isEmpty = s => KINDS.every(k => !s[k].length) && isDefault(s.settings);
  const everything = s => Object.assign({ settings: true }, ...KINDS.map(k => ({ [k]: s[k].map(x => x.id) })));

  /** يعيد تطبيق ما عُدّل هنا (إضافة أو تعديل أو حذف) فوق بيانات الملف */
  function reapply(file, mine, touched) {
    const out = { settings: touched.settings ? mine.settings : file.settings };
    for (const k of KINDS) {
      const ids = new Set(touched[k] || []), local = mine[k].filter(x => ids.has(x.id));
      const merged = new Map(file[k].map(x => [x.id, x]));
      const kept = new Set(local.map(x => x.id));
      ids.forEach(id => { if (!kept.has(id)) merged.delete(id); });
      for (const x of local) {
        // رمز المنتج لا يتكرر: إن سبق إليه منتج آخر في الملف يبقى الذي في الملف
        if (k === 'products' && [...merged.values()].some(p => p.code === x.code && p.id !== x.id)) continue;
        merged.set(x.id, x);
      }
      out[k] = [...merged.values()];
    }
    return out;
  }

  /** أول اتصال لمتصفح فيه بيانات سابقة: نضيف ما ليس في الملف، ولا نغيّر ما فيه */
  function firstMerge(file, mine) {
    const added = App.backup.newItems(file, mine), touched = {}, data = {};
    for (const k of KINDS) { data[k] = file[k].concat(added[k]); touched[k] = added[k].map(x => x.id); }
    const useMine = isDefault(file.settings) && !isDefault(mine.settings);
    data.settings = useMine ? mine.settings : file.settings;
    if (useMine) touched.settings = true;
    return { data, touched };
  }

  /* ---------- الاتصال ---------- */
  /** المفتاح يكتبه البرنامج في data/key.js: تقرؤه صفحة التطبيق من القرص، ولا تستطيع مواقع الإنترنت قراءته */
  const loadKey = () => window.PAPER_PRICING_KEY ? Promise.resolve() : new Promise((done, fail) => {
    const s = document.createElement('script');
    s.src = 'data/key.js?' + Date.now();
    s.onload = () => { s.remove(); done(); };
    s.onerror = () => { s.remove(); fail(new Error(OFFLINE)); };
    document.head.append(s);
  });

  async function request(method, base, body) {
    const headers = { 'X-Key': window.PAPER_PRICING_KEY || '', 'X-Base': base };
    if (body) headers['Content-Type'] = 'application/json';
    let res;
    try { res = await fetch(App.barcode.helperUrl + '/data', { method, headers, body, cache: 'no-store' }); } catch (e) { throw new Error(OFFLINE); }
    if (res.status === 403) {
      window.PAPER_PRICING_KEY = '';
      throw new Error('يعمل الآن برنامج من مجلد آخر. أغلق التطبيق وشغّل start.bat من هذا المجلد نفسه.');
    }
    if (![200, 204, 404, 409].includes(res.status)) {
      const reply = await res.json().catch(() => ({}));
      throw new Error('تعذر الوصول إلى ملف البيانات. ' + (reply.error || ''));
    }
    return res;
  }

  async function push(meta) {
    const sent = JSON.stringify(meta.touched);
    const res = await request('POST', meta.rev, store.rawExport(App.backup.APP_ID));
    if (res.status === 409) return false;
    if (res.status !== 200) throw new Error(OFFLINE);
    const now = store.syncMeta() || meta; // قد يُحفظ تعديل آخر أثناء الإرسال، فيبقى مسجلًا
    store.setSyncMeta({ rev: res.headers.get('X-Rev'), touched: JSON.stringify(now.touched) === sent ? {} : now.touched });
    return true;
  }

  async function pull(base) {
    const res = await request('GET', base);
    if (res.status === 204) return; // لم يتغير
    if (res.status === 404) { // لا ملف بعد: ننشئه من بيانات هذا المتصفح
      store.init();
      if (!isEmpty(store.state)) store.setSyncMeta({ rev: 'none', touched: everything(store.state) });
      return;
    }
    const text = await res.text(), rev = res.headers.get('X-Rev');
    let file;
    try { file = App.backup.parse(text); } catch (e) {
      throw new Error('ملف البيانات لا يُقرأ، فتركناه كما هو. توجد نسخ يومية في المجلد data\\backups. (' + e.message + ')');
    }
    if (file.rejected) App.ui.toast('في ملف البيانات سجلات غير صالحة تجاوزناها: ' + file.rejected + '.', 'warning');
    store.init(); // أحدث ما في المتصفح، ومنه ما حفظه تبويب آخر
    const meta = store.syncMeta();
    const next = meta ? { data: reapply(file.data, store.state, meta.touched), touched: meta.touched } : firstMerge(file.data, store.state);
    store.commit(next.data, { rev, touched: next.touched });
    onChange();
  }

  async function cycle() {
    await loadKey();
    for (let i = 0; i < 6; i++) {
      const meta = store.syncMeta();
      if (meta && hasTouched(meta.touched)) {
        if (!await push(meta)) await pull('');
      } else {
        await pull(meta ? meta.rev : '');
        const now = store.syncMeta();
        if (!now || !hasTouched(now.touched)) return;
      }
    }
  }

  function report(status, message) {
    const was = sync.status, old = sync.message;
    Object.assign(sync, { status, message });
    if (was === status && old === message) return;
    if (status === 'error') App.ui.toast(message, 'warning');
    if (status === 'ok' && was === 'error') App.ui.toast('اتصل ملف البيانات، وحُفظ فيه كل شيء.');
    App.syncBackupStatus();
  }

  /** دورة واحدة في كل وقت؛ ما يُطلب أثناءها يُنفذ بعدها */
  function run() {
    if (!App.barcode.helperUrl || store.readOnly) return Promise.resolve();
    if (running) { again = true; return running; }
    running = (async () => {
      do {
        again = false;
        try { await cycle(); report('ok', ''); } catch (e) {
          // عند الفتح يحتاج البرنامج إلى ثوانٍ حتى يعمل، فلا ننبه قبلها
          if (sync.status !== 'wait' || Date.now() > sync.graceUntil || e.message !== OFFLINE) report('error', e.message);
        }
      } while (again);
    })().finally(() => { running = null; });
    return running;
  }

  function start(changed) {
    onChange = changed;
    if (!App.barcode.helperUrl) return;
    sync.status = 'wait';
    sync.graceUntil = Date.now() + 12000;
    run();
    let ticks = 0;
    setInterval(() => { if (sync.status !== 'ok' || ++ticks % 10 === 0) run(); }, 1500);
    window.addEventListener('focus', run); // عند العودة من متصفح آخر
    document.addEventListener('visibilitychange', () => { if (!document.hidden) run(); });
  }

  App.sync = sync;
})(window.App);
