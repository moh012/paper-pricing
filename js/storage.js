/* التخزين الدائم في LocalStorage.
   - كل مجموعة في مفتاح مستقل، والحفظ "الكل أو لا شيء".
   - كل سجل يمر على مدقق قبل قبوله، سواء من التخزين أو من نسخة احتياطية.
   - القيم التالفة لا تُحذف: تُنسخ إلى مفتاح corrupt قبل المتابعة. */
(function (App) {
  'use strict';
  const U = App.util;
  const SCHEMA = 1;
  const COLLECTIONS = ['products', 'services', 'transactions'];
  const KEYS = COLLECTIONS.concat('settings');

  const DEFAULT_SETTINGS = {
    shopName: '', logo: App.DEFAULT_LOGO, currency: U.RIYAL,
    labelW: 40, labelH: 22, dpi: 203, layout: 5,
    show: { logo: true, shop: true, name: true, quantity: true, services: true, code: false, price: true, digits: true },
    defaultCopies: 1, csvSeparator: ','
  };
  const LIMITS = { minW: 37, maxW: 110, minH: 18, maxH: 80, maxCopies: 500 };

  /* ---------- المدققات: تعيد سجلًا نظيفًا أو null ---------- */
  const isMoney = v => Number.isSafeInteger(v) && v >= 0;
  const isCount = v => Number.isSafeInteger(v) && v >= 1;
  const isDate = v => typeof v === 'string' && !Number.isNaN(Date.parse(v));
  const isId = v => typeof v === 'string' && /^[\w-]{1,64}$/.test(v);

  const clean = {
    products(p) {
      if (!p || !isId(p.id) || !/^\d{5}$/.test(p.code) || !isMoney(p.price) || p.price < 1) return null;
      const name = U.cleanText(p.name);
      if (!name || !isDate(p.createdAt)) return null;
      // التكلفة null تعني «غير مسجلة»، وهي حال المنتجات المحفوظة قبل إضافة الحقل
      return { id: p.id, name, code: p.code, price: p.price, cost: isMoney(p.cost) ? p.cost : null,
        unit: U.cleanText(p.unit, 20), notes: U.cleanText(p.notes, 200), createdAt: p.createdAt,
        updatedAt: isDate(p.updatedAt) ? p.updatedAt : p.createdAt };
    },
    services(s) {
      if (!s || !isId(s.id) || !isMoney(s.price) || !isDate(s.createdAt)) return null;
      const name = U.cleanText(s.name);
      return name ? { id: s.id, name, price: s.price, createdAt: s.createdAt } : null;
    },
    transactions(t) {
      if (!t || !isId(t.id) || !isDate(t.at) || !/^\d{5}$/.test(t.productCode)) return null;
      if (!isCount(t.quantity) || !isMoney(t.unitPrice) || !Array.isArray(t.services)) return null;
      const name = U.cleanText(t.productName);
      const lines = [];
      for (const s of t.services) {
        const lineName = s && U.cleanText(s.name);
        if (!lineName || !isMoney(s.price) || !isCount(s.qty)) return null;
        lines.push({ serviceId: isId(s.serviceId) ? s.serviceId : '', name: lineName,
          price: s.price, qty: s.qty, total: s.price * s.qty });
      }
      // المجاميع والباركود يجب أن تتطابق مع تفاصيل العملية نفسها
      // سعر العرض: مجموع الورق محدد يدويًا، وسعر الورقة هو ناتج قسمته مقرّبًا إلى أقرب هللة
      const offer = isMoney(t.paperTotal) && Math.round(t.paperTotal / t.quantity) === t.unitPrice;
      const paperTotal = offer ? t.paperTotal : t.quantity * t.unitPrice;
      const servicesTotal = lines.reduce((sum, l) => sum + l.total, 0);
      const finalTotal = paperTotal + servicesTotal;
      const current = U.priceBarcode(t.productCode, finalTotal);
      // الصيغة القديمة (السعر بالهللات) تُحوّل إلى الحالية؛ وما لا تتسع له الحالية يبقى في السجل بباركوده القديم ولا يُطبع
      const legacy = '21' + t.productCode + String(finalTotal).padStart(6, '0');
      const barcode = current.length === 13 ? current : legacy;
      if (!name || t.finalTotal !== finalTotal || (t.barcode !== barcode && t.barcode !== legacy) || barcode.length !== 13) return null;
      return { id: t.id, at: t.at, productId: isId(t.productId) ? t.productId : '',
        productName: name, productCode: t.productCode, quantity: t.quantity, unitPrice: t.unitPrice,
        paperTotal, services: lines, servicesTotal, finalTotal, barcode,
        copies: isCount(t.copies) ? t.copies : 1, printed: isMoney(t.printed) ? t.printed : 0 };
    },
    settings(s) {
      if (!s || typeof s !== 'object' || Array.isArray(s)) return null;
      const D = DEFAULT_SETTINGS;
      // مرة واحدة: مقاس التصميم السابق 37 × 23 ينتقل إلى 40 × 22 المعتمد. الإعدادات الأقدم منه تأخذ عناصر التصميم الجديد
      if (s.layout === 2 && s.labelW === 37 && s.labelH === 23) s = Object.assign({}, s, { labelW: D.labelW, labelH: D.labelH });
      if (!(s.layout >= 4) && s.currency === 'ر.س') s = Object.assign({}, s, { currency: U.RIYAL });
      if (!(s.layout >= 5)) s = Object.assign({}, s, { logo: D.logo }); // شعار SVG بدل الصورة السابقة
      if (!s.layout) s = Object.assign({}, s, { show: D.show });
      const within = (v, lo, hi, d) => typeof v === 'number' && v >= lo && v <= hi ? v : d;
      const show = {};
      for (const k in D.show) show[k] = s.show && typeof s.show[k] === 'boolean' ? s.show[k] : D.show[k];
      return {
        shopName: U.cleanText(s.shopName, 40),
        logo: typeof s.logo === 'string' && /^data:image\/(png|jpeg|webp|svg\+xml);base64,[A-Za-z0-9+/=]+$/.test(s.logo) ? s.logo : '',
        currency: U.cleanText(s.currency, 8) || D.currency,
        labelW: within(s.labelW, LIMITS.minW, LIMITS.maxW, D.labelW),
        labelH: within(s.labelH, LIMITS.minH, LIMITS.maxH, D.labelH),
        dpi: s.dpi === 300 ? 300 : 203, layout: 5,
        show,
        defaultCopies: isCount(s.defaultCopies) && s.defaultCopies <= LIMITS.maxCopies ? s.defaultCopies : 1,
        csvSeparator: s.csvSeparator === ';' ? ';' : ','
      };
    }
  };

  /** يدقق مصفوفة كاملة ويرفض المكرر داخلها */
  function cleanList(kind, list) {
    const good = [], seen = new Set();
    let rejected = 0;
    for (const item of list) {
      const r = clean[kind](item);
      const keys = r && (kind === 'products' ? ['#' + r.id, 'c' + r.code] : ['#' + r.id]);
      if (!r || keys.some(k => seen.has(k))) { rejected++; continue; }
      keys.forEach(k => seen.add(k));
      good.push(r);
    }
    return { good, rejected };
  }

  /* ---------- الوصول إلى المتصفح ---------- */
  let backend, persistent = true;
  try {
    localStorage.setItem('ppbs:probe', '1');
    localStorage.removeItem('ppbs:probe');
    backend = localStorage;
  } catch (e) { // التصفح الخاص أو حظر التخزين
    const memory = new Map();
    persistent = false;
    backend = {
      getItem: k => memory.has(k) ? memory.get(k) : null,
      setItem: (k, v) => memory.set(k, v),
      removeItem: k => memory.delete(k)
    };
  }

  const store = {
    prefix: 'ppbs:', state: null, warnings: [], readOnly: false, limits: LIMITS,
    key(name) { return this.prefix + name; },

    init() {
      this.warnings = [];
      this.readOnly = false;
      // نسخة start.bat كانت مرتبطة بالسيرفر لفترة: ننسى الارتباط مرة واحدة، فيُضاف ما وصلها إلى ملف الجهاز ولا يُفقد
      if (this.syncKey() === 'sync' && backend.getItem(this.key('cloud'))) ['cloud', 'sync'].forEach(k => backend.removeItem(this.key(k)));
      if (!persistent) this.warnings.push('المتصفح يمنع الحفظ الدائم. ستضيع البيانات عند إغلاق الصفحة؛ غادر وضع التصفح الخاص أو اسمح بالتخزين.');
      const version = Number(backend.getItem(this.key('schema')) || SCHEMA);
      if (version > SCHEMA) {
        this.readOnly = true;
        this.warnings.push('هذه البيانات محفوظة بإصدار أحدث من التطبيق. أوقفنا الحفظ لحمايتها؛ افتح الإصدار الأحدث.');
      }
      // الترقيات المستقبلية: حوّل البيانات هنا حسب version بعد أخذ نسخة منها
      this.state = {};
      for (const name of KEYS) this.state[name] = this.load(name);
      if (!this.readOnly) this.tryRaw(() => backend.setItem(this.key('schema'), String(SCHEMA)));
    },

    load(name) {
      const isList = name !== 'settings';
      const fallback = isList ? [] : clean.settings(DEFAULT_SETTINGS);
      const raw = backend.getItem(this.key(name));
      if (raw === null) return fallback;
      let value;
      try { value = JSON.parse(raw); } catch (e) { value = undefined; }
      if (!isList) {
        const settings = clean.settings(value);
        if (settings) return settings;
      } else if (Array.isArray(value)) {
        const r = cleanList(name, value);
        if (r.rejected) this.quarantine(name, raw, r.rejected + ' من السجلات التالفة');
        return r.good;
      }
      this.quarantine(name, raw, 'قيمة تالفة');
      return fallback;
    },

    quarantine(name, raw, what) {
      const label = { products: 'المنتجات', services: 'الخدمات', transactions: 'سجل العمليات', settings: 'الإعدادات' }[name];
      const slot = this.key('corrupt:' + name);
      let saved = true;
      if (!this.readOnly && backend.getItem(slot) !== raw) saved = this.tryRaw(() => backend.setItem(slot, raw));
      // ما في هذا المتصفح ناقص: تُقرأ بيانات السيرفر من جديد ولا يُكتب فوقها
      const meta = this.syncMeta();
      if (meta) this.tryRaw(() => this.setSyncMeta({ rev: '', touched: meta.touched }));
      this.warnings.push('وجدنا ' + what + ' في ' + label + ' وتجاوزناها. ' +
        (saved ? 'احتفظنا بالأصل في المتصفح. ' : 'تعذر الاحتفاظ بنسخة من الأصل. ') + 'راجع البيانات أو استعد نسخة احتياطية.');
    },

    tryRaw(fn) { try { fn(); return true; } catch (e) { return false; } },

    /* حالة المزامنة مع السيرفر: {rev: آخر نسخة عرفناها، touched: معرّفات ما تغير هنا ولم يصل بعد}. null = لم يتصل قط */
    // 'cloud' مفتاح قديم: بياناتٌ حُفظت أثناء توقف الربط لم تُسجَّل فيه، فالمفتاح الجديد يجعلها تُضاف إلى السيرفر عند أول اتصال
    syncKey: () => App.sync && App.sync.local ? 'sync' : 'site',
    syncMeta() {
      try { const m = JSON.parse(backend.getItem(this.key(this.syncKey()))); return m && typeof m.rev === 'string' && m.touched ? m : null; } catch (e) { return null; }
    },
    setSyncMeta(meta) { backend.setItem(this.key(this.syncKey()), JSON.stringify(meta)); },
    track(patch) {
      const meta = this.syncMeta();
      if (!meta) return null;
      const touched = Object.assign({}, meta.touched);
      if (patch.settings) touched.settings = true;
      for (const k of COLLECTIONS) {
        if (!patch[k]) continue;
        const old = new Map(this.state[k].map(x => [x.id, x])), ids = new Set(touched[k]);
        for (const x of patch[k]) {
          const was = old.get(x.id);
          if (was !== x && JSON.stringify(was) !== JSON.stringify(x)) ids.add(x.id);
          old.delete(x.id);
        }
        for (const id of old.keys()) ids.add(id); // المحذوف
        touched[k] = [...ids];
      }
      return { rev: meta.rev, touched };
    },
    /** ما يُرسل إلى السيرفر من المحفوظ فعلًا، بصيغة النسخة الاحتياطية نفسها */
    rawExport(app) {
      return '{"app":' + JSON.stringify(app) + ',"schema":' + SCHEMA + ',"exportedAt":"' + new Date().toISOString() + '","data":{' +
        KEYS.map(n => '"' + n + '":' + (backend.getItem(this.key(n)) || JSON.stringify(this.state[n]))).join(',\n') + '}}';
    },

    /** يحفظ مجموعة تغييرات دفعة واحدة؛ عند الفشل تعود القيم السابقة ويُرمى خطأ واضح */
    commit(patch, fromFile) {
      if (this.readOnly) throw new Error('الحفظ متوقف لأن البيانات من إصدار أحدث.');
      const values = Object.assign({}, patch), sync = fromFile || this.track(patch);
      if (sync) values[this.syncKey()] = sync;
      const names = Object.keys(values);
      const before = names.map(n => backend.getItem(this.key(n)));
      try {
        names.forEach(n => backend.setItem(this.key(n), JSON.stringify(values[n])));
      } catch (e) {
        names.forEach((n, i) => this.tryRaw(() => before[i] === null
          ? backend.removeItem(this.key(n)) : backend.setItem(this.key(n), before[i])));
        throw new Error('لم يُحفظ التغيير لأن مساحة التخزين ممتلئة. صدّر نسخة احتياطية ثم احذف عمليات قديمة.');
      }
      Object.assign(this.state, patch);
      if (!fromFile && App.sync) App.sync.run();
    },

    /** مزامنة عند التعديل من تبويب آخر */
    watch(callback) {
      window.addEventListener('storage', e => {
        if (e.key === null || KEYS.some(n => e.key === this.key(n))) { this.init(); callback(); }
      });
    },

    /** تاريخ آخر تصدير لنسخة احتياطية، أو null */
    lastBackup() { const v = backend.getItem(this.key('lastBackup')); return isDate(v) ? v : null; },
    markBackup() { this.tryRaw(() => backend.setItem(this.key('lastBackup'), new Date().toISOString())); },

    /** تفضيلات عرض بسيطة لا تدخل في النسخ الاحتياطي */
    pref(name, value) {
      if (value === undefined) return backend.getItem(this.key('ui:' + name));
      this.tryRaw(() => backend.setItem(this.key('ui:' + name), value));
    },

    clearAll() { KEYS.concat('schema', 'lastBackup', 'cloud', 'site', 'sync', KEYS.map(k => 'corrupt:' + k)).forEach(n => backend.removeItem(this.key(n))); },
    clean, cleanList, DEFAULT_SETTINGS, SCHEMA, COLLECTIONS
  };

  App.store = store;
})(window.App);
