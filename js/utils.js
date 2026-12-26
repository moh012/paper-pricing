/* أدوات عامة بلا أي علاقة بالواجهة: المبالغ، الأرقام، التواريخ، المعرّفات.
   كل المبالغ في التطبيق أعداد صحيحة بالهللات. */
window.App = window.App || { views: {} };

(function (App) {
  'use strict';

  /** يحوّل الأرقام العربية والفارسية إلى 0-9 */
  function latinDigits(value) {
    return String(value == null ? '' : value)
      .replace(/[٠-٩]/g, d => d.charCodeAt(0) - 0x0660)
      .replace(/[۰-۹]/g, d => d.charCodeAt(0) - 0x06F0);
  }

  /** نص بالريال ← هللات (عدد صحيح)، أو NaN. التحويل نصي بالكامل لتفادي أخطاء الكسور العشرية. */
  function parseMoney(value) {
    let s = latinDigits(value).trim().replace(/٫/g, '.').replace(/٬/g, ',');
    // الفاصلة مقبولة كفاصل آلاف فقط؛ "0,10" مرفوضة لأنها ملتبسة
    if (/^\d{1,3}(,\d{3})+(\.\d*)?$/.test(s)) s = s.replace(/,/g, '');
    const m = /^(\d{1,7})(?:\.(\d{1,2}))?$/.exec(s);
    return m ? Number(m[1]) * 100 + Number((m[2] || '').padEnd(2, '0')) : NaN;
  }

  /** خلية Excel ← هللات. العدد الناتج عن معادلة قد يحمل خانات أكثر، فيُقرّب إلى أقرب هللة */
  function cellMoney(value) {
    if (typeof value !== 'number') return { money: parseMoney(value) };
    const exact = Number((value * 100).toPrecision(12)), money = Math.round(exact);
    return { money: value >= 0 && money <= 999999999 ? money : NaN, rounded: money !== exact };
  }

  /** عدد صحيح موجب ضمن الحد، أو NaN */
  function parseCount(value, max) {
    const s = latinDigits(value).trim();
    if (!/^\d{1,7}$/.test(s)) return NaN;
    const n = Number(s);
    return n >= 1 && n <= (max || 9999999) ? n : NaN;
  }

  /** هللات ← "1,234.50" */
  function formatAmount(halalas) {
    const n = Math.trunc(halalas);
    const riyals = String(Math.floor(n / 100)).replace(/\B(?=(\d{3})+$)/g, ',');
    return riyals + '.' + String(n % 100).padStart(2, '0');
  }

  /** هللات ← نص قابل للتحرير داخل حقل إدخال */
  const toInput = h => Math.floor(h / 100) + '.' + String(h % 100).padStart(2, '0');

  /** سعر الورقة للعرض: بخانتين، أو حتى أربع خانات إن كان مجموع الورق محددًا ولا ينقسم بالتساوي */
  const formatUnit = (paperTotal, quantity) => paperTotal % quantity === 0 ? formatAmount(paperTotal / quantity)
    : (paperTotal / quantity / 100).toFixed(4).replace(/0{1,2}$/, '');

  /** رمز الريال السعودي (U+20C1). يعرضه خط صغير مضمّن في style.css لأن معظم الأجهزة لا تحتويه */
  const RIYAL = '\u20C1';

  const formatMoney = h => formatAmount(h) + ' ' + App.store.state.settings.currency;
  const formatCount = n => String(n).replace(/\B(?=(\d{3})+$)/g, ',');

  const pad = n => String(n).padStart(2, '0');

  /** اليوم المحلي بصيغة YYYY-MM-DD (وليس UTC) */
  function dayKey(date) {
    const d = new Date(date);
    return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
  }

  function formatDateTime(iso) {
    const d = new Date(iso);
    return dayKey(d) + ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes());
  }

  /** معرّف عملية فريد: تاريخ + وقت + لاحقة عشوائية، مع التحقق من عدم التكرار */
  function transactionId(existingIds, now) {
    const d = now || new Date();
    const stem = dayKey(d).slice(2).replace(/-/g, '') + '-' +
      pad(d.getHours()) + pad(d.getMinutes()) + pad(d.getSeconds()) + '-';
    const alphabet = 'ABCDEFGHJKMNPQRSTVWXYZ23456789';
    let id;
    do {
      id = stem;
      for (let i = 0; i < 4; i++) id += alphabet[Math.floor(Math.random() * alphabet.length)];
    } while (existingIds.has(id));
    return id;
  }

  /** 21 + رمز المنتج (5) + السعر بثلاث منازل عشرية كما يقرؤه نظام البيع (6): ريال واحد ← 001000 */
  const priceBarcode = (code, halalas) => '21' + code + String(halalas * 10).padStart(6, '0');

  const recordId = () =>
    Date.now().toString(36) + Math.random().toString(36).slice(2, 10);

  const cleanText = (value, max) =>
    String(value == null ? '' : value).replace(/[\u0000-\u001f\u007f]/g, ' ')
      .replace(/\s+/g, ' ').trim().slice(0, max || 60);

  /** توحيد النص للبحث: الألف والياء والتاء المربوطة والتشكيل */
  const searchKey = value => latinDigits(value).toLowerCase()
    .replace(/[\u064B-\u0652\u0640]/g, '').replace(/[أإآ]/g, 'ا')
    .replace(/ى/g, 'ي').replace(/ة/g, 'ه').replace(/\s+/g, ' ').trim();

  function matches(query, fields) {
    const q = searchKey(query);
    return !q || fields.some(f => searchKey(f).includes(q));
  }

  function download(filename, content, type) {
    const url = URL.createObjectURL(new Blob([content], { type: type }));
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  }

  App.util = {
    latinDigits, parseMoney, cellMoney, parseCount, formatAmount, formatUnit, formatMoney, RIYAL, formatCount, toInput,
    dayKey, formatDateTime, transactionId, priceBarcode, recordId, cleanText, searchKey, matches, download
  };
})(window.App);
