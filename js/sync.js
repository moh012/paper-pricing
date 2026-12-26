/* حفظ البيانات في مكان واحد خارج المتصفح، حسب طريقة فتح التطبيق. المكانان منفصلان، والنقل بينهما بالتصدير والاستيراد:
   - الموقع: قاعدة السيرفر (server/worker.js)، يتزامن معها كل من يفتح الرابط.
   - start.bat: ملف على هذا الجهاز (data/paper-pricing-data.json) عبر print-helper.ps1.
   LocalStorage نسخة عمل سريعة، ويبقى فيه ما لم يصل بعد إن انقطع الاتصال.
   لا يُحفظ إلا فوق النسخة التي نعرفها. إن سبقنا غيرنا نقرأ الجديد ثم نعيد تطبيق تعديلاتنا عليه. */
(function (App) {
  'use strict';
  const store = App.store, KINDS = store.COLLECTIONS;
  const EVERY = 5000; // كم مرة نسأل عن الجديد والصفحة ظاهرة
  const sync = { status: 'off', message: '', run, start, backups, on: true, local: location.protocol === 'file:' };
  const offline = () => new Error(sync.local
    ? 'ملف البيانات غير متصل، والحفظ الآن في هذا المتصفح فقط. شغّل التطبيق من start.bat.'
    : 'لا يوجد اتصال بالسيرفر. عملك محفوظ على هذا الجهاز، وسيُرسل تلقائيًا عند عودة الاتصال.');
  let graceUntil = 0, running = null, again = false, onChange = () => {};

  /* ---------- الدمج ---------- */
  const hasTouched = t => Boolean(t.settings) || KINDS.some(k => t[k] && t[k].length);
  const isDefault = s => JSON.stringify(s) === JSON.stringify(store.clean.settings(store.DEFAULT_SETTINGS));
  const isEmpty = s => KINDS.every(k => !s[k].length) && isDefault(s.settings);
  const everything = s => Object.assign({ settings: true }, ...KINDS.map(k => ({ [k]: s[k].map(x => x.id) })));

  /** يعيد تطبيق ما عُدّل هنا (إضافة أو تعديل أو حذف) فوق بيانات السيرفر */
  function reapply(file, mine, touched) {
    const out = { settings: touched.settings ? mine.settings : file.settings };
    for (const k of KINDS) {
      const ids = new Set(touched[k] || []), local = mine[k].filter(x => ids.has(x.id));
      const merged = new Map(file[k].map(x => [x.id, x]));
      const kept = new Set(local.map(x => x.id));
      ids.forEach(id => { if (!kept.has(id)) merged.delete(id); });
      for (const x of local) {
        // رمز المنتج لا يتكرر: إن سبق إليه منتج آخر في السيرفر يبقى الذي في السيرفر
        if (k === 'products' && [...merged.values()].some(p => p.code === x.code && p.id !== x.id)) continue;
        merged.set(x.id, x);
      }
      out[k] = [...merged.values()];
    }
    return out;
  }

  /** أول اتصال لجهاز فيه بيانات سابقة: نضيف ما ليس في السيرفر، ولا نغيّر ما فيه */
  function firstMerge(file, mine) {
    const added = App.backup.newItems(file, mine), touched = {}, data = {};
    for (const k of KINDS) { data[k] = file[k].concat(added[k]); touched[k] = added[k].map(x => x.id); }
    const useMine = isDefault(file.settings) && !isDefault(mine.settings);
    data.settings = useMine ? mine.settings : file.settings;
    if (useMine) touched.settings = true;
    return { data, touched };
  }

  /* ---------- الاتصال ---------- */
  /** مفتاح ملف الجهاز، يكتبه print-helper.ps1 في data/key.js: تقرؤه الصفحة من القرص ولا تصل إليه مواقع الإنترنت */
  const loadKey = () => window.PAPER_PRICING_KEY ? Promise.resolve() : new Promise((done, fail) => {
    const s = document.createElement('script');
    s.src = 'data/key.js?' + Date.now();
    s.onload = () => { s.remove(); done(); };
    s.onerror = () => { s.remove(); fail(offline()); };
    document.head.append(s);
  });

  async function request(method, path, base, body) {
    const headers = base === undefined ? {} : { 'X-Base': base };
    if (sync.local) { await loadKey(); headers['X-Key'] = window.PAPER_PRICING_KEY; }
    if (body) headers['Content-Type'] = 'application/json';
    let res;
    try { res = await fetch((sync.local ? App.barcode.helperUrl : '/api') + path, { method, headers, body, cache: 'no-store', signal: AbortSignal.timeout(30000) }); } catch (e) { throw offline(); }
    if (sync.local && res.status === 403) {
      window.PAPER_PRICING_KEY = '';
      throw new Error('يعمل الآن برنامج من مجلد آخر. أغلق التطبيق وشغّل start.bat من هذا المجلد نفسه.');
    }
    if (![200, 204, 404, 409].includes(res.status)) {
      const reply = await res.json().catch(() => ({}));
      throw new Error('لم تُحفظ البيانات خارج هذا المتصفح، وهي باقية فيه. ' + (reply.error || 'رمز الخطأ ' + res.status + '.'));
    }
    return res;
  }

  /** أيام النسخ التلقائية في السيرفر، أو محتوى نسخة يوم منها */
  async function backups(day) {
    const res = await request('GET', '/backups' + (day ? '?day=' + day : ''));
    if (res.status !== 200) throw new Error('النسخة غير موجودة في السيرفر.');
    return day ? res.text() : res.json();
  }

  async function push(meta) {
    const sent = JSON.stringify(meta.touched);
    const res = await request('POST', '/data', meta.rev, store.rawExport(App.backup.APP_ID));
    if (res.status === 409) return false;
    if (res.status !== 200) throw offline();
    const now = store.syncMeta() || meta; // قد يُحفظ تعديل آخر أثناء الإرسال، فيبقى مسجلًا
    store.setSyncMeta({ rev: res.headers.get('X-Rev'), touched: JSON.stringify(now.touched) === sent ? {} : now.touched });
    return true;
  }

  async function pull(base) {
    const res = await request('GET', '/data', base);
    if (res.status === 204) return; // لم يتغير
    if (res.status === 404) { // لا بيانات في السيرفر بعد: نبدؤها ببيانات هذا الجهاز
      if (res.headers.get('X-Rev') !== 'none') throw new Error('السيرفر لا يدعم حفظ البيانات بعد. ارفع آخر نسخة من المشروع.');
      store.init();
      if (!isEmpty(store.state)) store.setSyncMeta({ rev: 'none', touched: everything(store.state) });
      return;
    }
    const text = await res.text(), rev = res.headers.get('X-Rev');
    let file;
    try { file = App.backup.parse(text); } catch (e) {
      throw new Error((sync.local ? 'ملف البيانات لا يُقرأ، فتركناه كما هو. توجد نسخ يومية في المجلد data\\backups. (' : 'بيانات السيرفر لا تُقرأ على هذا الجهاز، فتركناها كما هي. حدّث الصفحة. (') + e.message + ')');
    }
    if (file.rejected) App.ui.toast('في البيانات المحفوظة سجلات غير صالحة تجاوزناها: ' + file.rejected + '.', 'warning');
    store.init(); // أحدث ما في المتصفح، ومنه ما حفظه تبويب آخر
    const meta = store.syncMeta();
    const next = meta ? { data: reapply(file.data, store.state, meta.touched), touched: meta.touched } : firstMerge(file.data, store.state);
    store.commit(next.data, { rev, touched: next.touched });
    onChange();
  }

  async function cycle() {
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
    if (status === 'ok' && was === 'error') App.ui.toast('عاد الاتصال، وحُفظ كل شيء.');
    App.syncBackupStatus();
  }

  /** دورة واحدة في كل وقت؛ ما يُطلب أثناءها يُنفذ بعدها */
  function run() {
    if (!sync.on || store.readOnly) return Promise.resolve();
    if (running) { again = true; return running; }
    running = (async () => {
      do {
        again = false;
        try { await cycle(); report('ok', ''); } catch (e) {
          // عند فتح start.bat يحتاج البرنامج إلى ثوانٍ حتى يعمل، فلا ننبه قبلها
          if (!(sync.local && sync.status === 'wait' && Date.now() < graceUntil && e.message === offline().message)) report('error', e.message);
        }
      } while (again);
    })().finally(() => { running = null; });
    return running;
  }

  function start(changed) {
    onChange = changed;
    if (!sync.on) return;
    sync.status = 'wait';
    graceUntil = Date.now() + 12000;
    run();
    setInterval(() => { if (!document.hidden) run(); }, EVERY);
    window.addEventListener('focus', run);
    window.addEventListener('online', run);
    document.addEventListener('visibilitychange', () => { if (!document.hidden) run(); });
  }

  App.sync = sync;
})(window.App);
