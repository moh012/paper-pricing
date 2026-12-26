/* الباركود والملصقات.
   البنية: 21 + رمز المنتج (5) + السعر النهائي بثلاث منازل عشرية (6) = 13 رقمًا، بترميز CODE128.
   كل باركود يُفك ترميزه من جديد ويُقارن بالأصل قبل عرضه أو طباعته. */
(function (App) {
  'use strict';
  const { h, svg, ltr, toast, confirm, modal, field } = App.ui;
  const PREFIX = '21';
  const MAX_HALALAS = 99999;

  /* ---------- البناء والتحقق ---------- */
  function build(productCode, finalHalalas) {
    if (!/^\d{5}$/.test(productCode)) throw new Error('رمز المنتج يجب أن يكون 5 أرقام بالضبط.');
    if (!Number.isInteger(finalHalalas) || finalHalalas < 1) throw new Error('المجموع النهائي يجب أن يكون أكبر من صفر.');
    if (finalHalalas > MAX_HALALAS) throw new Error('المجموع يتجاوز 999.99، وهو أعلى سعر يتسع له الباركود. قسّم العملية إلى أكثر من ملصق.');
    return App.util.priceBarcode(productCode, finalHalalas);
  }

  const isValid = value => /^21\d{11}$/.test(value);

  /* ---------- مرمّز CODE128 المدمج ---------- */
  // عرض الأشرطة والفراغات لكل رمز من 0 إلى 105، ثم رمز التوقف
  const WIDTHS = ('212222 222122 222221 121223 121322 131222 122213 122312 132212 221213 ' +
    '221312 231212 112232 122132 122231 113222 123122 123221 223211 221132 ' +
    '221231 213212 223112 312131 311222 321122 321221 312212 322112 322211 ' +
    '212123 212321 232121 111323 131123 131321 112313 132113 132311 211313 ' +
    '231113 231311 112133 112331 132131 113123 113321 133121 313121 211331 ' +
    '231131 213113 213311 213131 311123 311321 331121 312113 312311 332111 ' +
    '314111 221411 431111 111224 111422 121124 121421 141122 141221 112214 ' +
    '112412 122114 122411 142112 142211 241211 221114 413111 241112 134111 ' +
    '111242 121142 121241 114212 124112 124211 411212 421112 421211 212141 ' +
    '214121 412121 111143 111341 131141 114113 114311 411113 411311 113141 ' +
    '114131 311141 411131 211412 211214 211232').split(' ');
  const STOP = '1100011101011';
  const toBits = widths => [...widths].map((w, i) => (i % 2 ? '0' : '1').repeat(Number(w))).join('');
  const SYMBOLS = WIDTHS.map(toBits);
  const START_C = 105, TO_B = 100;

  /** 13 رقمًا: ستة أزواج بالمجموعة C ثم الرقم الأخير بالمجموعة B (‏123 وحدة) */
  function encodeBuiltIn(value) {
    const codes = [START_C];
    for (let i = 0; i < 12; i += 2) codes.push(Number(value.slice(i, i + 2)));
    codes.push(TO_B, value.charCodeAt(12) - 32);
    const check = codes.reduce((sum, c, i) => sum + c * Math.max(i, 1), 0) % 103;
    return codes.concat(check).map(c => SYMBOLS[c]).join('') + STOP;
  }

  /** قارئ CODE128: يعيد النص المشفّر أو null إذا كان النمط أو رقم التحقق خاطئًا */
  function decode(bits) {
    if (!bits.endsWith(STOP) || (bits.length - 13) % 11) return null;
    const codes = [];
    for (let i = 0; i < bits.length - 13; i += 11) codes.push(SYMBOLS.indexOf(bits.slice(i, i + 11)));
    if (codes.length < 3 || codes.includes(-1) || codes[0] < 103) return null;
    const check = codes.pop();
    if (codes.reduce((s, c, i) => s + c * Math.max(i, 1), 0) % 103 !== check) return null;
    let set = 'ABC'[codes[0] - 103], text = '';
    for (const c of codes.slice(1)) {
      if (set === 'C' && c < 100) text += String(c).padStart(2, '0');
      else if (set !== 'C' && c < 64 + (set === 'B' ? 32 : 0)) text += String.fromCharCode(c + 32);
      else if (c === 99) set = 'C';
      else if (c === 100 && set !== 'B') set = 'B';
      else if (c === 101 && set !== 'A') set = 'A';
      else return null;
    }
    return text;
  }

  function encodeWithLibrary(value) {
    if (typeof window.JsBarcode !== 'function') return null;
    try {
      const out = {};
      window.JsBarcode(out, value, { format: 'CODE128' });
      return out.encodings.flat().map(e => e.data).join('');
    } catch (e) { return null; }
  }

  /** يعيد نمط الأشرطة بعد التأكد من أنه يُقرأ مطابقًا للأصل */
  function encode(value) {
    if (!isValid(value)) throw new Error('الباركود غير صالح: يجب أن يكون 13 رقمًا ويبدأ بـ 21.');
    const fromLibrary = encodeWithLibrary(value);
    if (fromLibrary && decode(fromLibrary) === value) return fromLibrary;
    const bits = encodeBuiltIn(value);
    if (decode(bits) !== value) throw new Error('فشل التحقق من الباركود، فأوقفنا الطباعة.');
    return bits;
  }

  /* ---------- الرسم ---------- */
  /** عرض الوحدة بالمليمتر كعدد صحيح من نقاط الطابعة حتى تخرج الأشرطة حادة، مع هامش صامت 10 وحدات لكل جانب */
  function moduleWidth(settings, moduleCount) {
    const dot = settings.dpi === 300 ? 25.4 / 300 : 0.125;
    const dots = Math.floor(settings.labelW / (moduleCount + 20) / dot + 1e-6);
    if (dots < 1) throw new Error('عرض الملصق لا يكفي للباركود.');
    return dots * dot;
  }

  const mm = n => 'calc(var(--mm) * ' + Number(n.toFixed(4)) + ')';

  function barcodeSvg(bits, value) {
    let path = '';
    for (const m of bits.matchAll(/1+/g)) path += 'M' + m.index + ' 0h' + m[0].length + 'v10h-' + m[0].length + 'z';
    return svg('svg', { viewBox: '0 0 ' + bits.length + ' 10', preserveAspectRatio: 'none',
      'shape-rendering': 'crispEdges', role: 'img', 'aria-label': 'باركود ' + value }, svg('path', { d: path }));
  }

  /* الشعار: يُحمّل مرة واحدة وتُقص حوافه الفارغة، ثم يُحوّل إلى نقاط سوداء بدقة الطابعة */
  const logos = new Map(); // رابط الصورة ← canvas مقصوص، أو null إن تعذر استعماله

  async function loadLogo(src) {
    if (!src || logos.has(src)) return;
    let result = null;
    try {
      const img = new Image();
      img.src = src;
      await img.decode();
      const full = h('canvas', { width: img.width, height: img.height }), g = full.getContext('2d');
      g.fillStyle = '#fff';
      g.fillRect(0, 0, img.width, img.height);
      g.drawImage(img, 0, 0);
      const px = g.getImageData(0, 0, img.width, img.height).data;
      let x0 = img.width, y0 = img.height, x1 = -1, y1 = -1;
      for (let y = 0; y < img.height; y++) for (let x = 0; x < img.width; x++) {
        const k = (y * img.width + x) * 4;
        if (Math.min(px[k], px[k + 1], px[k + 2]) > 235) continue;
        x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y);
      }
      if (x1 >= 0) {
        result = h('canvas', { width: x1 - x0 + 1, height: y1 - y0 + 1 });
        result.getContext('2d').drawImage(full, -x0, -y0);
      }
    } catch (e) { /* شعار غير صالح: يُطبع الملصق من دونه */ }
    logos.set(src, result);
  }

  /** يعيد {w, h بالمليمتر، mono: {w, h, rows}}، وكل صف نص من 0 و1 */
  function logoItem(settings, maxW, maxH) {
    const img = settings.show.logo && logos.get(settings.logo);
    if (!img) return null;
    const perMm = settings.dpi === 300 ? 300 / 25.4 : 8;
    const scale = Math.min(maxW / img.width, maxH / img.height) * perMm;
    const w = Math.max(1, Math.round(img.width * scale)), ht = Math.max(1, Math.round(img.height * scale));
    const g = h('canvas', { width: w, height: ht }).getContext('2d');
    g.fillStyle = '#fff';
    g.fillRect(0, 0, w, ht);
    g.imageSmoothingQuality = 'high';
    g.drawImage(img, 0, 0, w, ht);
    const px = g.getImageData(0, 0, w, ht).data, gray = [], hist = new Array(256).fill(0);
    for (let k = 0; k < px.length; k += 4) {
      const v = Math.min(px[k], px[k + 1], px[k + 2]); // أقل قناة: اللون الفاتح كالبرتقالي يُطبع أسود ولا يضيع
      gray.push(v);
      hist[v]++;
    }
    // عتبة Otsu: أفضل فصل بين الفاتح والداكن في هذا الشعار
    const sum = gray.reduce((a, b) => a + b, 0);
    let n = 0, part = 0, best = -1, cut = 127;
    for (let v = 0; v < 255; v++) {
      n += hist[v];
      part += v * hist[v];
      if (!n || n === gray.length) continue;
      const d = part / n - (sum - part) / (gray.length - n), score = n * (gray.length - n) * d * d;
      if (score > best) { best = score; cut = v; }
    }
    const rows = [];
    for (let y = 0; y < ht; y++) rows.push(gray.slice(y * w, y * w + w).map(v => v <= cut ? '1' : '0').join(''));
    return { w: w / perMm, h: ht / perMm, mono: { w, h: ht, rows } };
  }

  // الرسم الرسمي لرمز الريال السعودي، يُرسم كأشكال فلا يحتاج إلى خط في الطابعة أو الجهاز
  const RIYAL = { w: 1124.14, h: 1256.39, path: 'M699.62,1113.02h0c-20.06,44.48-33.32,92.75-38.4,143.37l424.51-90.24c20.06-44.47,33.31-92.75,38.4-143.37l-424.51,90.24ZM1085.73,895.8c20.06-44.47,33.32-92.75,38.4-143.37l-330.68,70.33v-135.2l292.27-62.11c20.06-44.47,33.32-92.75,38.4-143.37l-330.68,70.27V66.13c-50.67,28.45-95.67,66.32-132.25,110.99v403.35l-132.25,28.11V0c-50.67,28.44-95.67,66.32-132.25,110.99v525.69l-295.91,62.88c-20.06,44.47-33.33,92.75-38.42,143.37l334.33-71.05v170.26l-358.3,76.14c-20.06,44.47-33.32,92.75-38.4,143.37l375.04-79.7c30.53-6.35,56.77-24.4,73.83-49.24l68.78-101.97v-.02c7.14-10.55,11.3-23.27,11.3-36.97v-149.98l132.25-28.11v270.4l424.53-90.28Z' };

  /** رمز الريال كنقاط بدقة الطابعة، بارتفاع محدد بالمليمتر */
  function riyalItem(settings, height) {
    const perMm = settings.dpi === 300 ? 300 / 25.4 : 8, ht = Math.round(height * perMm), w = Math.round(ht * RIYAL.w / RIYAL.h);
    const g = h('canvas', { width: w, height: ht }).getContext('2d');
    g.scale(w / RIYAL.w, ht / RIYAL.h);
    g.fill(new Path2D(RIYAL.path));
    const px = g.getImageData(0, 0, w, ht).data, rows = [];
    for (let y = 0; y < ht; y++) {
      let row = '';
      for (let x = 0; x < w; x++) row += px[(y * w + x) * 4 + 3] >= 128 ? '1' : '0';
      rows.push(row);
    }
    return { w: w / perMm, h: ht / perMm, mono: { w, h: ht, rows } };
  }

  const PT = 25.4 / 72, LINE = 1.15; // نقطة الخط بالمليمتر، وارتفاع السطر
  let ruler;
  /** عرض النص بالمليمتر */
  function textWidth(value, pt, bold) {
    ruler = ruler || document.createElement('canvas').getContext('2d');
    ruler.font = (bold ? '700' : '400') + ' 100px Arial, sans-serif';
    return ruler.measureText(value).width / 100 * pt * PT;
  }
  /** أكبر حجم خط يتسع له العرض */
  const fit = (value, width, max, min, bold) => Math.max(min, Math.min(max, max * width / (textWidth(value, max, bold) * 1.03)));

  /** «الخدمات: تغليف + قص ×2». ما لا يتسع له السطر بخط مقروء يُختصر إلى عدده: «تغليف + 3 أخرى» */
  function servicesText(services, width) {
    const names = services.map(s => s.name + (s.qty > 1 ? ' ×' + App.util.formatCount(s.qty) : ''));
    const fits = value => textWidth(value, 6) * 1.03 <= width;
    const all = names.join(' + ');
    if (fits('الخدمات: ' + all)) return 'الخدمات: ' + all;
    if (fits(all)) return all;
    for (let n = names.length - 1; n > 0; n--) {
      const value = names.slice(0, n).join(' + ') + ' + ' + (names.length - n) + ' أخرى';
      if (fits(value)) return value;
    }
    return names.length > 1 ? 'الخدمات الإضافية: ' + names.length : all;
  }

  /** تصميم الملصق: عناصر بمواضعها بالمليمتر. المعاينة وطباعة المتصفح والطباعة المباشرة ترسم كلها من هذه القائمة.
      رأس (الشعار واسم المحل والمنتج)، ثم الباركود ويأخذ كل الارتفاع المتبقي، ثم رقمه والسعر. */
  function layout(tx, settings) {
    // عملية قديمة بمبلغ لا تتسع له الصيغة الحالية: build يرمي رسالة الحد الأعلى
    if (tx.barcode !== build(tx.productCode, tx.finalTotal)) throw new Error('باركود العملية لا يطابق سعرها.');
    const show = settings.show, W = settings.labelW, H = settings.labelH, M = 1.3, items = [];
    const text = (name, x, middle, w, pt, value, more) => {
      const ht = pt * PT * LINE;
      items.push(Object.assign({ name, x, y: middle - ht / 2, w, h: ht + .3, pt, text: value, align: 'center' }, more));
    };
    let top = 1, bottom = H - .9;

    /* الرأس: الشعار يمينًا، وبجانبه حتى ثلاثة أسطر: المحل وعدد الورق، ثم المنتج، ثم الخدمات إن وُجدت */
    const shop = show.shop && settings.shopName, count = show.quantity && tx.quantity ? App.util.formatCount(tx.quantity) : '';
    const foot = show.price ? 5.5 : show.digits ? 3.4 : 0;
    const extras = show.services && tx.services && tx.services.length && bottom - foot - top - 9.3 >= 5 ? tx.services : [];
    const HEAD = extras.length ? 8.8 : 6, logo = logoItem(settings, extras.length ? 10 : 12, extras.length ? 8 : 6);
    if (logo || shop || show.name || count || extras.length) {
      let right = W - M;
      if (logo) {
        items.push({ name: 'logo', x: right - logo.w, y: top + (HEAD - logo.h) / 2, w: logo.w, h: logo.h, mono: logo.mono });
        right -= logo.w + 1;
      }
      const full = right - M, side = { rtl: true, align: logo || count || show.code || extras.length ? 'right' : 'center' };
      const first = shop || count, line1 = top + (show.name ? 1.1 : 3), line2 = top + (first ? 4.2 : 3);
      let w = full;
      if (count) {
        // العنوان الكامل إن بقي لاسم المحل مكان مقروء
        const long = 'عدد الورق: ' + count, short = 'العدد: ' + count;
        const value = !shop || full - textWidth(long, 7, true) - 1.8 >= Math.min(textWidth(shop, 6), full * .45) ? long : short;
        const cw = textWidth(value, 7, true) + .4;
        text('quantity', shop ? M : right - cw, line1, cw, 7, value, { rtl: true, bold: true, align: shop ? 'left' : 'right' });
        w -= cw + 1.4;
      }
      if (shop) text('shop', right - w, line1, w, fit(shop, w, show.name || count ? 7 : 10, 5), shop, side);
      w = full;
      if (show.code) {
        const cw = textWidth(tx.productCode, 6.5) + .4;
        text('code', M, line2, cw, 6.5, tx.productCode, { align: 'left' });
        w -= cw + .8;
      }
      if (show.name) text('name', right - w, line2, w, fit(tx.productName, w, first ? 9.5 : 11, 6, true), tx.productName, Object.assign({ bold: true }, side));
      if (extras.length) {
        const value = servicesText(extras, full);
        text('services', M, top + 7.5, full, fit(value, full, 7, 6), value, side);
      }
      top += HEAD + .5;
    } else if (show.code) {
      text('code', M, top + 1.2, W - 2 * M, 6.5, tx.productCode);
      top += 2.9;
    }

    /* الذيل */
    if (show.price || show.digits) {
      const FOOT = show.price ? 4.9 : 2.8, middle = bottom - FOOT / 2;
      let free = W - 2 * M;
      if (show.price) {
        const amount = App.util.formatAmount(tx.finalTotal), cur = settings.currency;
        const amountW = textWidth(amount, 12, true) + .3, riyal = cur === App.util.RIYAL && riyalItem(settings, 3.3);
        const curPt = fit(cur, 7, 7.5, 5, true), curW = riyal ? riyal.w : Math.min(7, textWidth(cur, curPt, true) + .3);
        const w = Math.max(13, amountW + curW + 3), x = show.digits ? W - M - w : (W - w) / 2;
        items.push({ name: 'badge', x, y: middle - FOOT / 2, w, h: FOOT, fill: true, radius: 1 });
        const start = x + (w - amountW - curW - .7) / 2; // يُقرأ من اليمين: المبلغ ثم العملة
        if (riyal) items.push({ name: 'currency', x: start, y: middle - riyal.h / 2, w: riyal.w, h: riyal.h, mono: riyal.mono, invert: true });
        else text('currency', start, middle + .3, curW, curPt, cur, { rtl: true, bold: true, invert: true });
        text('price', start + curW + .7, middle, amountW, 12, amount, { bold: true, invert: true });
        free -= w + 1;
      }
      if (show.digits) text('digits', M, middle, free, fit(tx.barcode, free, 8, 5), tx.barcode);
      bottom -= FOOT + .6;
    }

    const bits = encode(tx.barcode), barsW = bits.length * moduleWidth(settings, bits.length);
    items.push({ name: 'bars', x: (W - barsW) / 2, y: top, w: barsW, h: bottom - top, bits });
    return items;
  }

  function logoSvg(mono) {
    let path = '';
    mono.rows.forEach((row, y) => { for (const m of row.matchAll(/1+/g)) path += 'M' + m.index + ' ' + y + 'h' + m[0].length + 'v1h-' + m[0].length + 'z'; });
    return svg('svg', { viewBox: '0 0 ' + mono.w + ' ' + mono.h, preserveAspectRatio: 'none', 'aria-hidden': 'true' }, svg('path', { d: path }));
  }

  /** ملصق واحد. tx: {productName, productCode, finalTotal, barcode, quantity?, services?: [{name, qty}]} */
  function label(tx, settings) {
    return h('div', { class: 'label', style: 'width:' + mm(settings.labelW) + ';height:' + mm(settings.labelH) },
      layout(tx, settings).map(i => {
        const el = i.bits ? barcodeSvg(i.bits, tx.barcode) : i.mono ? logoSvg(i.mono) : h('div', { dir: i.rtl ? 'rtl' : 'ltr' }, i.text || '');
        el.setAttribute('class', i.bits ? 'bars' : 'label-' + i.name);
        el.setAttribute('style', 'left:' + mm(i.x) + ';top:' + mm(i.y) + ';width:' + mm(i.w) + ';height:' + mm(i.h) +
          (i.fill ? ';background:#000;border-radius:' + mm(i.radius) : '') + (i.invert ? ';color:#fff;fill:#fff' : '') +
          (!i.text ? '' : ';text-align:' + i.align + ';font-size:' + mm(i.pt * 25.4 / 72) + (i.bold ? ';font-weight:700' : '')));
        return el;
      }));
  }

  /* ---------- الطباعة ---------- */
  /** يجهز صفحة لكل نسخة في #print-root ومقاس @page مطابقًا للملصق */
  function preparePrint(tx, copies) {
    const s = App.store.state.settings;
    clearPrint();
    // الغلاف أقصر بـ 0.1 مم من الصفحة حتى لا يولّد تقريب المتصفح صفحة فارغة؛ الملصق نفسه بمقاسه الكامل
    const css = '@page{size:' + s.labelW + 'mm ' + s.labelH + 'mm;margin:0}' +
      '.label-page{width:' + s.labelW + 'mm;height:' + (s.labelH - 0.1).toFixed(2) + 'mm}';
    document.head.append(h('style', { id: 'print-page-style' }, css));
    const original = label(tx, s);
    const root = h('div', { id: 'print-root' });
    for (let i = 0; i < copies; i++) root.append(h('div', { class: 'label-page' }, original.cloneNode(true)));
    document.body.append(root);
    document.body.classList.add('printing-labels');
    return root;
  }

  function clearPrint() {
    document.body.classList.remove('printing-labels');
    ['print-root', 'print-page-style'].forEach(id => { const el = document.getElementById(id); if (el) el.remove(); });
  }

  /** يرسل الملصق إلى print-helper.ps1. يعيد اسم الطابعة إن أُرسل، وnull إن لم يكن البرنامج يعمل، ويرمي خطأ إن رُفضت الطباعة */
  async function sendDirect(tx, copies) {
    const s = App.store.state.settings;
    await loadLogo(s.logo);
    const items = layout(tx, s);
    if (!App.barcode.helperUrl) return null;
    let res;
    try {
      res = await fetch(App.barcode.helperUrl + '/print', { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ width: s.labelW, height: s.labelH, copies, items,
          printer: App.store.pref('printer') || '' }) });
    } catch (e) { return null; }
    const reply = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error('لم تُطبع الملصقات. ' + (reply.error || ''));
    return reply.printer || 'Zebra';
  }

  function markPrinted(tx, copies) {
    App.ui.attempt(() => App.store.commit({ transactions: App.store.state.transactions.map(t =>
      t.id === tx.id ? Object.assign({}, t, { printed: t.printed + copies }) : t) }));
  }

  /** طباعة مباشرة إن كان البرنامج المساعد يعمل، وإلا فنافذة المتصفح */
  async function print(tx, copies) {
    try {
      const printer = await sendDirect(tx, copies);
      if (printer) {
        markPrinted(tx, copies);
        if (location.hash !== '#pricing') App.refresh(); // نموذج التسعير قد يكون قيد التعبئة
        toast('أُرسلت الملصقات (' + copies + ') إلى ' + printer + '.');
        return true;
      }
    } catch (e) { toast(e.message, 'error'); return false; }
    if (App.barcode.helperUrl) toast('الطباعة المباشرة لا تعمل، ففتحنا نافذة المتصفح. شغّل التطبيق من start.bat.', 'warning');
    return printInBrowser(tx, copies);
  }

  /** يفتح نافذة الطباعة ثم يسأل عن النتيجة، لأن المتصفح لا يخبرنا إن أُلغيت */
  async function printInBrowser(tx, copies) {
    try { preparePrint(tx, copies); } catch (e) { clearPrint(); toast(e.message, 'error'); return false; }
    await new Promise(done => {
      window.addEventListener('afterprint', done, { once: true });
      window.print();
    });
    clearPrint();
    const ok = await confirm({
      title: 'هل طُبعت الملصقات؟',
      message: 'لا يخبرنا المتصفح إن أُلغيت الطباعة. نضيف ' + copies + ' إلى عدد الملصقات المطبوعة عند تأكيدك فقط.',
      yes: 'نعم، طُبعت', no: 'لم تُطبع'
    });
    if (ok) {
      markPrinted(tx, copies);
      App.refresh();
    }
    return ok;
  }

  const preview = tx => h('div', { class: 'label-preview' }, label(tx, App.store.state.settings));

  /** معاينة ملصق محفوظ وإعادة طباعته */
  async function reprintDialog(tx) {
    let sample;
    try { sample = preview(tx); } catch (e) { toast(e.message, 'error'); return; }
    const copies = field({ label: 'عدد النسخ', attrs: { inputmode: 'numeric', value: tx.copies } });
    let count = 0;
    const go = await modal({ title: 'إعادة طباعة الملصق', body: [sample, copies.root], actions: [
      { label: 'طباعة', kind: 'primary', value: true, id: 'print', onclick() {
        count = App.util.parseCount(copies.input.value, App.store.limits.maxCopies);
        copies.setError(count ? '' : 'أدخل عددًا من 1 إلى ' + App.store.limits.maxCopies + '.');
        return Boolean(count);
      } },
      { label: 'إلغاء', value: false, id: 'cancel' }
    ] });
    if (go) print(tx, count);
  }

  App.barcode = { helperUrl: 'http://localhost:17420', layout, loadLogo, PREFIX, MAX_HALALAS, WIDTHS, build, isValid, encode, encodeBuiltIn, decode, moduleWidth,
    label, preview, preparePrint, clearPrint, print, reprintDialog };
})(window.App);
