/* إعدادات التطبيق وتعليمات الطابعة */
(function (App) {
  'use strict';
  const U = App.util, { h, button, toast, field, page, panel } = App.ui;

  /** يصغّر الشعار قبل حفظه حتى لا يستهلك مساحة التخزين */
  async function readLogo(file) {
    const url = URL.createObjectURL(file);
    try {
      const img = new Image();
      img.src = url;
      await img.decode();
      const scale = Math.min(1, 480 / Math.max(img.width, img.height));
      const canvas = h('canvas', { width: Math.max(1, Math.round(img.width * scale)), height: Math.max(1, Math.round(img.height * scale)) });
      canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
      return canvas.toDataURL('image/png');
    } catch (e) {
      throw new Error('تعذر فتح الصورة. اختر ملف PNG أو JPG أو WebP أو SVG.');
    } finally { URL.revokeObjectURL(url); }
  }

  /** اختيار طابعة الملصقات. يُحفظ فورًا على هذا الجهاز ولا يدخل في النسخ الاحتياطي */
  function printerField() {
    const saved = App.store.pref('printer') || '';
    const option = (value, text) => h('option', { value }, text);
    const select = h('select', { onchange: () => { App.store.pref('printer', select.value); toast('حُفظ اختيار الطابعة.'); } },
      option('', 'تلقائي'), saved && option(saved, saved));
    select.value = saved;
    const f = field({ label: 'طابعة الملصقات', control: select, hint: 'إذا لم يخرج الملصق فاختر الطابعة الأخرى من القائمة.' });
    if (App.barcode.helperUrl) {
      fetch(App.barcode.helperUrl + '/printers').then(r => r.json()).then(r => {
        if (r.error) return f.setError(r.error);
        const chosen = select.value;
        const list = r.printers.map(p => option(p.name, p.name + ' [' + p.port + ']' + (p.offline ? ' (غير متصلة)' : '')));
        if (chosen && !r.printers.some(p => p.name === chosen)) list.push(option(chosen, chosen + ' (غير موجودة)'));
        select.replaceChildren(option('', 'تلقائي: ' + r.printers[0].name), ...list);
        select.value = chosen;
      }).catch(() => f.setError('الطباعة المباشرة لا تعمل. افتح التطبيق من start.bat لتظهر الطابعات.'));
    }
    return f.root;
  }

  function view() {
    const s = App.store.state.settings, L = App.store.limits;
    let logo = s.logo;
    const f = {
      shopName: field({ label: 'اسم المحل', attrs: { value: s.shopName, maxlength: 40 } }),
      currency: field({ label: 'رمز العملة', hint: 'اتركه فارغًا لاستخدام رمز الريال السعودي.', attrs: { value: s.currency, maxlength: 8 } }),
      labelW: field({ label: 'عرض الملصق (مم)', attrs: { value: s.labelW, inputmode: 'decimal' } }),
      labelH: field({ label: 'ارتفاع الملصق (مم)', attrs: { value: s.labelH, inputmode: 'decimal' } }),
      dpi: field({ label: 'دقة الطابعة', hint: 'مذكورة في مواصفات الطابعة، ومعظم الطابعات الحرارية 203.',
        control: h('select', {}, h('option', { value: '203' }, '203 نقطة/بوصة'), h('option', { value: '300' }, '300 نقطة/بوصة')) }),
      defaultCopies: field({ label: 'عدد الملصقات الافتراضي', attrs: { value: s.defaultCopies, inputmode: 'numeric' } }),
      csvSeparator: field({ label: 'فاصل ملف CSV', hint: 'إذا ظهرت الأعمدة مدموجة في Excel فاختر الفاصلة المنقوطة.',
        control: h('select', {}, h('option', { value: ',' }, 'فاصلة ( , )'), h('option', { value: ';' }, 'فاصلة منقوطة ( ; )')) })
    };
    f.dpi.input.value = String(s.dpi);
    f.csvSeparator.input.value = s.csvSeparator;

    const logoBox = h('div', { class: 'logo-box' });
    const picker = h('input', { type: 'file', accept: 'image/png,image/jpeg,image/webp,image/svg+xml', hidden: true, onchange: async () => {
      const file = picker.files[0];
      picker.value = '';
      if (!file) return;
      try { logo = await readLogo(file); await App.barcode.loadLogo(logo); drawLogo(); draw(); } catch (e) { toast(e.message, 'error'); }
    } });
    function drawLogo() {
      logoBox.replaceChildren(...[logo && h('img', { src: logo, alt: 'شعار المحل' }),
        button(logo ? 'تغيير الشعار' : 'اختيار شعار', () => picker.click(), 'small'),
        logo !== App.DEFAULT_LOGO && button('شعار المحل الأصلي', async () => { logo = App.DEFAULT_LOGO; await App.barcode.loadLogo(logo); drawLogo(); draw(); }, 'small'),
        logo && button('إزالة الشعار', () => { logo = ''; drawLogo(); draw(); }, 'small danger-text')].filter(Boolean));
    }
    drawLogo();

    const labels = { logo: 'الشعار', name: 'اسم المنتج', quantity: 'عدد الورق', services: 'الخدمات الإضافية', code: 'رمز المنتج', price: 'السعر النهائي', digits: 'رقم الباركود', shop: 'اسم المحل' };
    const show = {};
    const checks = Object.keys(labels).map(k => h('label', { class: 'check' },
      show[k] = h('input', { type: 'checkbox', checked: s.show[k], onchange: draw }), h('span', {}, labels[k])));

    const sample = h('div', { class: 'label-stage' });
    function read() {
      const errors = {};
      const mm = (key, lo, hi) => {
        const v = Number(U.latinDigits(f[key].input.value).trim().replace('٫', '.') || NaN);
        if (!(v >= lo && v <= hi)) errors[key] = 'أدخل قيمة من ' + lo + ' إلى ' + hi + ' مم.';
        return v;
      };
      const next = {
        shopName: f.shopName.input.value, logo, currency: f.currency.input.value,
        labelW: mm('labelW', L.minW, L.maxW), labelH: mm('labelH', L.minH, L.maxH),
        dpi: Number(f.dpi.input.value), defaultCopies: U.parseCount(f.defaultCopies.input.value, L.maxCopies),
        csvSeparator: f.csvSeparator.input.value, layout: 5, show: {}
      };
      for (const k in show) next.show[k] = show[k].checked;
      if (!next.defaultCopies) errors.defaultCopies = 'أدخل عددًا من 1 إلى ' + L.maxCopies + '.';
      return { next: App.store.clean.settings(next), errors };
    }
    function draw() {
      const { next } = read();
      sample.replaceChildren(h('div', { class: 'label-preview' }, App.barcode.label(
        { productName: 'ورق A4 أبيض', productCode: '12345', finalTotal: 5700, barcode: '2112345057000',
          quantity: 500, services: [{ name: 'تغليف', qty: 1 }, { name: 'قص', qty: 1 }] }, next)));
    }
    Object.values(f).forEach(x => x.input.addEventListener('input', draw));
    draw();
    const initial = JSON.stringify(read().next);
    App.isDirty = () => JSON.stringify(read().next) !== initial;

    function save() {
      const { next, errors } = read();
      for (const k in f) f[k].setError(errors[k]);
      const bad = Object.keys(errors)[0];
      if (bad) { f[bad].input.focus(); toast('لم تُحفظ الإعدادات. راجع الحقول المحددة.', 'error'); return; }
      try { App.store.commit({ settings: next }); } catch (e) { toast(e.message, 'error'); return; }
      toast('حُفظت الإعدادات.');
      App.renderShell();
    }

    const root = page('الإعدادات', button('حفظ الإعدادات', save, 'primary', { icon: 'check' }),
      panel(['store', 'المحل'], h('div', { class: 'grid2' }, f.shopName.root, f.currency.root, f.defaultCopies.root, f.csvSeparator.root),
        h('div', { class: 'field' }, h('span', { class: 'field-label' }, 'الشعار (في القائمة وعلى الملصق بالأبيض والأسود؛ الشعار البسيط أوضح)'), logoBox, picker)),
      panel(['barcode', 'الملصق', 'المعاينة تتغير مع كل تعديل. بادئة الباركود ثابتة: 21.'], h('div', { class: 'split' },
        h('div', { class: 'stack' }, h('div', { class: 'grid2' }, f.labelW.root, f.labelH.root, f.dpi.root),
          h('fieldset', {}, h('legend', {}, 'ما يظهر على الملصق'), h('div', { class: 'checks' }, checks))), sample)),
      panel(['printer', 'إعداد الطابعة', 'شغّل التطبيق من start.bat لتخرج الملصقات مباشرة إلى طابعة Zebra. الخطوات التالية لنافذة طباعة المتصفح فقط.'], printerField(), h('ol', { class: 'steps' },
        h('li', {}, 'في إعدادات الطابعة في Windows أنشئ مقاس ورق جديدًا بعرض ' + s.labelW + ' مم وارتفاع ' + s.labelH + ' مم، واختره افتراضيًا.'),
        h('li', {}, 'اختر نوع الوسائط: ملصقات بفجوة (Labels with gaps)، ثم شغّل معايرة الطابعة.'),
        h('li', {}, 'في نافذة الطباعة: الهوامش «بلا»، والمقياس 100، وأوقف «الرؤوس والتذييلات» و«ملاءمة الصفحة».'),
        h('li', {}, 'اترك عدد النسخ في نافذة الطباعة 1، لأن التطبيق يجهز صفحة لكل ملصق.'),
        h('li', {}, 'اطبع ملصقًا واحدًا، وقِسه بالمسطرة، وامسحه بالقارئ قبل طباعة كمية.'))),
      App.backup.panel());
    root.classList.add('sticky-head'); // زر الحفظ ظاهر طوال الصفحة
    return root;
  }

  App.views.settings = view;
})(window.App);
