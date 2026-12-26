/* اختبارات القبول. افتح tests.html لتشغيلها. تقود الواجهة الحقيقية بالنقر والكتابة. */
(async function (App) {
  'use strict';
  const results = [];
  const S = () => App.store.state, B = App.barcode, U = App.util;
  const $ = (sel, root) => (root || document).querySelector(sel);
  const tick = () => new Promise(r => setTimeout(r, 30));
  const assert = (ok, message) => { if (!ok) throw new Error(message || 'شرط غير محقق'); };
  const equal = (actual, expected) => assert(actual === expected, 'المتوقع ' + expected + ' والناتج ' + actual);
  const throws = fn => { let threw = false; try { fn(); } catch (e) { threw = true; } assert(threw, 'كان يجب أن يُرفض'); };
  async function test(name, fn) {
    try { await fn(); results.push([true, name]); } catch (e) { results.push([false, name + ' ← ' + e.message]); }
  }
  const type = (el, value) => { el.value = value; el.dispatchEvent(new Event('input')); el.dispatchEvent(new Event('change')); };
  const click = text => [...document.querySelectorAll('#app button')].find(b => b.textContent === text).click();
  const dialogButton = id => $('dialog:last-of-type [data-action=' + id + ']').click();
  async function fillDialog(values) {
    [...document.querySelectorAll('dialog input:not([type=hidden])')].forEach((el, i) => { if (values[i] !== undefined) el.value = values[i]; });
    dialogButton('submit');
    await tick();
  }
  const press = (el, key, more) => el.dispatchEvent(new KeyboardEvent('keydown', Object.assign({ key, bubbles: true, cancelable: true }, more)));
  const pick = text => { const el = $('[data-test=product]'); type(el, text); press(el, 'Enter'); };
  /** تسعير كامل من الواجهة: يعيد العملية المحفوظة والباركود المعروض قبل الحفظ */
  function priceInUi(code, qty, price, services, copies) {
    App.pricing.start(null);
    pick(code);
    type($('[data-test=quantity]'), qty);
    if (price) type($('[data-test=price]'), price);
    for (const [name, p, q] of services || []) {
      const line = $('[data-service="' + name + '"]');
      line.querySelector('input[type=checkbox]').click();
      const [pi, qi] = line.querySelectorAll('.mini input');
      if (p) type(pi, p);
      if (q) type(qi, q);
    }
    if (copies) type($('[data-test=copies]'), copies);
    const shown = $('[data-test=barcode]') && $('[data-test=barcode]').dataset.value;
    const before = S().transactions.length;
    $('[data-test=save]').click();
    return { shown, tx: S().transactions.length > before ? S().transactions.at(-1) : null };
  }

  B.helperUrl = ''; // الاختبارات لا ترسل شيئًا إلى الطابعة
  App.sync.on = App.sync.local = false; // ولا إلى السيرفر
  App.store.prefix = 'ppbs-test:';
  App.store.clearAll();
  App.start();

  await test('إضافة منتجات وخدمات من الواجهة، ورفض الرمز المكرر', async () => {
    App.go('products');
    click('إضافة منتج'); await fillDialog(['ورق A4 أبيض', '12345', '0.10']);
    click('إضافة منتج'); await fillDialog(['ورق ملون', '٠٠٠٠١', '٠٫٢٥']);
    equal(S().products.length, 2); equal(S().products[1].code, '00001'); equal(S().products[1].price, 25);
    click('إضافة منتج'); await fillDialog(['مكرر', '12345', '1']);
    equal(S().products.length, 2); assert($('dialog .field-error:not(:empty)'), 'لا توجد رسالة خطأ');
    dialogButton('cancel'); await tick();
    App.go('services');
    click('إضافة خدمة'); await fillDialog(['تغليف', '5']);
    click('إضافة خدمة'); await fillDialog(['قص', '2.00']);
    equal(S().services.length, 2);
  });

  let first;
  await test('1: 500 × 0.10 = 50.00 ← 2112345050000', () => {
    const r = priceInUi('12345', '500'); first = r.tx;
    equal(r.tx.finalTotal, 5000); equal(r.shown, '2112345050000'); equal(r.tx.barcode, '2112345050000');
  });
  await test('2: 50 + تغليف 5 + قص 2 = 57.00 ← 2112345057000', () => {
    const r = priceInUi('12345', '500', '0.10', [['تغليف'], ['قص']]);
    equal(r.tx.servicesTotal, 700); equal(r.tx.barcode, '2112345057000');
  });
  await test('3: الرمز 00001 بمبلغ 0.50 ← 2100001000500', () => equal(priceInUi('00001', '2').tx.barcode, '2100001000500'));
  await test('4: 999.99 ← 2112345999990، ورفض 1000.00', () => {
    equal(priceInUi('12345', '1', '999.99').tx.barcode, '2112345999990');
    const over = priceInUi('12345', '1', '1000');
    assert(!over.tx && !over.shown, 'حُفظت عملية تتجاوز الحد');
  });
  await test('5: 10 نسخ = 10 ملصقات منفصلة، كل منها 40 × 22 مم بلا قص للمحتوى', () => {
    const root = B.preparePrint(S().transactions[1], 10);
    root.style.cssText = 'display:block;position:absolute;top:0';
    const labels = [...root.querySelectorAll('.label-page > .label')], px = 96 / 25.4;
    const css = $('#print-page-style').textContent;
    const boxes = labels.map(l => l.getBoundingClientRect());
    const name = $('.label-name', root), foot = $('.label-price', root).getBoundingClientRect(), bars = $('.bars', root).getBoundingClientRect();
    B.clearPrint();
    equal(labels.length, 10);
    boxes.forEach(b => assert(Math.abs(b.width / px - 40) < .05 && Math.abs(b.height / px - 22) < .05, b.width / px + '×' + b.height / px));
    assert(css.includes('size:40mm 22mm') && css.includes('margin:0'), css);
    assert(name && foot.bottom <= boxes[0].bottom, 'المحتوى يتجاوز الملصق');
    assert(Math.abs(bars.width / px - 30.75) < .05 && bars.height / px >= 5.2, 'الأشرطة ' + bars.width / px + '×' + bars.height / px);
    assert(!$('#print-root'), 'بقي أثر للطباعة');
  });
  await test('الطباعة المباشرة: يُرسل التصميم نفسه ويُعد المطبوع بلا سؤال، والخطأ لا يُعد', async () => {
    const realFetch = window.fetch, tx = S().transactions[1], printed = () => S().transactions[1].printed;
    let sent;
    B.helperUrl = 'x';
    try {
      window.fetch = async (u, o) => { sent = JSON.parse(o.body); return new Response('{}'); };
      equal(await B.print(tx, 2), true); equal(printed(), 2); assert(!$('dialog'), 'ظهر سؤال');
      equal(sent.width + '×' + sent.height + '×' + sent.copies, '40×22×2');
      equal(B.decode(sent.items.find(i => i.bits).bits), tx.barcode);
      window.fetch = async () => new Response('{"error":"x"}', { status: 500 });
      equal(await B.print(tx, 2), false); equal(printed(), 2);
      window.fetch = async () => new Response(JSON.stringify({ printers: [{ name: 'Z (نسخة 1)', port: 'USB002', offline: false }, { name: 'Z', port: 'USB001', offline: true }] }));
      App.go('settings'); await tick();
      const select = [...document.querySelectorAll('#app select')].find(s => s.textContent.includes('USB002'));
      select.value = 'Z (نسخة 1)'; select.dispatchEvent(new Event('change'));
      assert(!App.isDirty(), 'اختيار الطابعة لا يحتاج إلى حفظ');
      window.fetch = async (u, o) => { sent = JSON.parse(o.body); return new Response('{}'); };
      App.go('home', true); await B.print(tx, 1); equal(sent.printer, 'Z (نسخة 1)');
    } finally { window.fetch = realFetch; B.helperUrl = ''; App.store.pref('printer', ''); }
    App.store.commit({ transactions: S().transactions.map(t => Object.assign({}, t, { printed: 0 })) });
  });
  await test('مقاس 37 × 23 السابق ينتقل إلى 40 × 22 مرة واحدة، والمقاس المختار لاحقًا يبقى', () => {
    const c = App.store.clean.settings, size = s => s.labelW + '×' + s.labelH;
    const old = c({ layout: 2, labelW: 37, labelH: 23, shopName: 'م', show: { price: false } });
    equal(size(old) + old.shopName, '40×22م'); assert(old.show.logo && !old.show.price, 'تغيرت اختيارات العرض');
    equal(size(c(Object.assign({}, old, { labelW: 37, labelH: 23 }))), '37×23');
    equal(size(c({ layout: 2, labelW: 50, labelH: 30 })), '50×30');
  });
  await test('رمز الريال الجديد يحل محل «ر.س» مرة واحدة، ويُرسم على الملصق ويظهر في الواجهة', async () => {
    const c = App.store.clean.settings, tx = S().transactions[0], cur = s => B.layout(tx, s).find(i => i.name === 'currency');
    const moved = c({ layout: 3, currency: 'ر.س' });
    equal(moved.currency, '\u20C1'); equal(c({ layout: 3, currency: '$' }).currency, '$');
    equal(c(Object.assign({}, moved, { currency: 'ر.س' })).currency, 'ر.س'); equal(c({ layout: 4, currency: '' }).currency, '\u20C1');
    assert(cur(moved).mono.rows.join('').includes('1') && !cur(moved).text, 'لم يُرسم الرمز');
    equal(cur(c({ layout: 4, currency: 'ر.س' })).text, 'ر.س');
    assert((await document.fonts.load('16px Riyal', '\u20C1')).length === 1, 'خط الرمز لم يُحمّل');
  });
  await test('الشعار الافتراضي: يحل مرة واحدة، وتُطبع أجزاؤه البرتقالية والزرقاء كلها، وإزالته تبقى', async () => {
    const c = App.store.clean.settings, s = c({ layout: 4, logo: 'data:image/png;base64,AAAA' });
    equal(s.logo, App.DEFAULT_LOGO); equal(c(Object.assign({}, s, { logo: '' })).logo, '');
    await B.loadLogo(s.logo);
    const { rows, w, h } = B.layout(S().transactions[0], s).find(i => i.name === 'logo').mono;
    const at = (x, y) => rows[Math.round((y - 18) / 438 * h)][Math.round((x - 66) / 401 * w)]; // إحداثيات الرسم الأصلي
    equal([at(219, 105), at(100, 145), at(95, 300), at(219, 425), at(405, 80)].join(''), '11111');
    equal([at(219, 300), at(219, 153), at(100, 40)].join(''), '000');
  });
  await test('التصميم: لا يخرج عنصر عن الملصق ولا يلامس الباركود، بشعار ودونه ومع أطول الأسماء والأسعار', async () => {
    const canvas = document.createElement('canvas');
    canvas.width = 200; canvas.height = 100;
    const g = canvas.getContext('2d');
    g.fillStyle = '#0a3'; g.fillRect(50, 20, 100, 60);
    const logo = canvas.toDataURL('image/png');
    await B.loadLogo(logo);
    for (const base of [{}, { labelW: 37, labelH: 18 }, { labelW: 60, labelH: 40, dpi: 300 }]) for (const src of ['', logo])
      for (const flags of [{}, { code: true }, { shop: false }, { quantity: false }, { digits: false }, { price: false }, { logo: false, shop: false, name: false }])
        for (const [name, total, quantity, services] of [['ورق', 1, 1, []], ['ورق A4', 5700, 500, [{ name: 'تغليف', qty: 1 }, { name: 'قص', qty: 2 }]],
          ['ورق طباعة ملون فاخر مقاس A3 وزن 120 جرام عبوة خمسمئة ورقة', 99999, 99999, ['تغليف حراري', 'تجليد سلك', 'قص', 'طباعة غلاف ملون'].map(n => ({ name: n, qty: 3 }))]]) {
          const s = App.store.clean.settings(Object.assign({}, S().settings, base, { logo: src, shopName: 'مكتبة وقرطاسية الاختبار الطويلة جدًا' }));
          Object.assign(s.show, flags);
          const items = B.layout({ productName: name, productCode: '12345', finalTotal: total, barcode: B.build('12345', total), quantity, services }, s);
          const bars = items.find(i => i.bits), at = JSON.stringify([base, flags, name.length, Boolean(src)]);
          equal(Boolean(items.find(i => i.name === 'logo')), Boolean(src && s.show.logo));
          equal(Boolean(items.find(i => i.name === 'quantity')), s.show.quantity);
          if (s.labelH === 22 && !services.length) assert(bars.h >= 8, 'باركود بلا خدمات أقصر من 8 مم ' + at);
          if (s.labelH >= 22) equal(Boolean(items.find(i => i.name === 'services')), services.length > 0);
          const row = items.filter(i => ['shop', 'quantity', 'logo', 'badge', 'digits'].includes(i.name));
          for (const a of row) for (const b of row) assert(a === b || a.x + a.w <= b.x + .01 || b.x + b.w <= a.x + .01 || a.y + a.h <= b.y || b.y + b.h <= a.y, a.name + ' فوق ' + b.name + ' ' + at);
          assert(bars.h >= (services.length && s.labelH >= 22 ? 5 : 4) && bars.x >= 2.4, 'الأشرطة ' + bars.h + ' ' + at);
          for (const i of items) {
            assert(i.w > 0 && i.x >= .9 && i.x + i.w <= s.labelW - .9 && i.y >= .4 && i.y + i.h <= s.labelH - .3, i.name + ' خارج الملصق ' + at);
            if (i !== bars) assert(i.y + i.h <= bars.y + .35 || i.y >= bars.y + bars.h, i.name + ' يلامس الباركود ' + at);
          }
        }
  });
  await test('تدفق «حفظ وطباعة»: يعد المطبوع بعد التأكيد فقط', async () => {
    const realPrint = window.print;
    let pages = 0;
    window.print = () => { pages = document.querySelectorAll('#print-root .label').length; window.dispatchEvent(new Event('afterprint')); };
    try {
      for (const [answer, printed] of [['no', 0], ['yes', 3]]) {
        App.pricing.start(null);
        pick('12345'); type($('[data-test=quantity]'), '10'); type($('[data-test=copies]'), '3');
        $('[data-test=print]').click(); await tick();
        equal(pages, 3); dialogButton(answer); await tick();
        equal(S().transactions.at(-1).printed, printed);
      }
    } finally { window.print = realPrint; }
  });
  await test('6: تعديل المنتج والخدمة لا يغير العمليات السابقة', async () => {
    const before = JSON.stringify(S().transactions);
    App.go('products');
    $('#app tbody tr:last-child .row-actions .btn:nth-child(2)').click();
    await fillDialog(['ورق A4 معدل', '12345', '0.99']);
    equal(S().products.find(p => p.code === '12345').price, 99);
    equal(App.services.save({ name: 'تغليف', price: '9' }, S().services[0].id), null);
    equal(JSON.stringify(S().transactions), before);
    App.store.init(); // إعادة تحميل من التخزين
    equal(JSON.stringify(S().transactions), before);
  });
  await test('تعديل سعر الورقة أو الخدمة داخل العملية لا يغير السعر الافتراضي', () => {
    const r = priceInUi('00001', '4', '1.15', [['قص', '3.50', '2']]);
    equal(r.tx.finalTotal, 1160); equal(S().products[1].price, 25); equal(S().services[1].price, 200);
  });
  await test('سعر العرض: السعر النهائي يحدّث سعر الورقة ويُحفظ كما كُتب، ويعود الحساب عند مسحه', () => {
    const v = name => $('[data-test=' + name + ']').value, list = S().transactions;
    App.pricing.start(null); pick('00001'); type($('[data-test=quantity]'), '100');
    equal(v('total'), '25.00');
    type($('[data-test=total]'), '20'); equal(v('price'), '0.20');
    type($('[data-test=quantity]'), '300'); equal(v('total'), '20'); equal(v('price'), '0.0667');
    $('[data-service="قص"] input').click();
    App.go('home'); App.go('pricing'); equal(v('total'), '20'); equal(v('price'), '0.0667');
    equal($('[data-test=barcode]').dataset.value, '2100001022000');
    $('[data-test=save]').click();
    const tx = S().transactions.at(-1);
    equal([tx.paperTotal, tx.unitPrice, tx.finalTotal].join(), '2000,7,2200');
    App.store.init(); equal(JSON.stringify(S().transactions.at(-1)), JSON.stringify(tx));
    assert(App.history.toCsv([tx], ',').includes('"0.0667","20.00"'), 'CSV');
    App.pricing.repeat(tx); equal(v('total'), '20.00'); equal($('[data-test=barcode]').dataset.value, tx.barcode);
    type($('[data-test=total]'), 'abc'); assert(!$('[data-test=barcode]'), 'قُبل سعر نهائي خاطئ');
    type($('[data-test=total]'), ''); equal(v('price'), '0.25'); equal(v('total'), '75.00');
    type($('[data-test=total]'), '60'); type($('[data-test=price]'), '0.30'); equal(v('total'), '90.00');
    equal(S().products[1].price, 25);
    App.store.commit({ transactions: list }); App.pricing.start(null);
  });
  await test('سهولة الاستخدام: المسودة تبقى عند التنقل، والبحث بالاسم أو برمز عربي', () => {
    App.pricing.start(null);
    pick('ملون'); type($('[data-test=quantity]'), '70');
    $('[data-service="قص"] input').click();
    App.go('home'); App.go('pricing');
    equal($('[data-test=quantity]').value, '70'); assert($('[data-service="قص"] input').checked, 'ضاعت الخدمة');
    equal($('[data-test=barcode]').dataset.value, '2100001019500');
    type($('[data-test=product]'), 'ورق'); assert(!$('[data-test=barcode]'), 'بقي ملصق منتج لم يُختر');
    click('مسح النموذج'); equal($('[data-test=quantity]').value, '');
    pick('٠٠٠٠١'); assert($('[data-test=product]').value.includes('00001'), 'لم يُختر');
  });
  await test('سهولة الاستخدام: من بحث الرئيسية إلى خانة الكمية، والأزرار السريعة تملأ العملية', () => {
    App.pricing.start(null); App.go('home');
    const search = $('.launch input');
    type(search, '00001'); press(search, 'Enter');
    equal($('#app h1').textContent, 'تسعير جديد');
    assert($('[data-test=product]').value.includes('00001'), 'لم ينتقل المنتج');
    assert($('[data-test=quantity]').hasAttribute('data-autofocus') && !$('[data-test=product]').hasAttribute('data-autofocus'), 'التركيز ليس على الكمية');
    App.pricing.start(null);
    $('.picks button').click();
    assert($('.picks').hidden && $('[data-test=product]').value, 'لم يُختر المنتج');
    const chip = $('.chip'); chip.click();
    equal($('[data-test=quantity]').value, chip.textContent.replace(',', '')); assert($('[data-test=barcode]'), 'لم يظهر الملصق');
    App.pricing.start(null);
  });
  await test('سهولة الاستخدام: التكرار،وزرا العدد، وEnter، والتنبيه قبل فقد الإعدادات', async () => {
    const tx = S().transactions.find(t => t.finalTotal === 5700);
    App.pricing.repeat(tx);
    equal($('[data-test=barcode]').dataset.value, tx.barcode);
    $('[data-service="قص"] .stepper .btn').click();
    equal($('[data-test=barcode]').dataset.value, '2112345059000');
    const realPrint = window.print, n = S().transactions.length;
    window.print = () => window.dispatchEvent(new Event('afterprint'));
    press($('[data-test=quantity]'), 'Enter'); equal(S().transactions.length, n);
    press($('[data-test=quantity]'), 'Enter', { ctrlKey: true }); await tick();
    window.print = realPrint;
    dialogButton('no'); await tick();
    equal(S().transactions.length, n + 1); App.history.remove(S().transactions.at(-1).id);
    App.go('settings');
    type($('#app main input'), 'اسم جديد'); App.go('home'); await tick();
    assert($('dialog'), 'لم يظهر التنبيه'); dialogButton('yes'); await tick();
    equal($('#app h1').textContent, 'الرئيسية'); equal(S().settings.shopName, '');
  });
  await test('7: تصدير واستعادة ودمج بلا تكرار', () => {
    App.store.commit({ settings: App.store.clean.settings(Object.assign({}, S().settings, { shopName: 'مكتبة الاختبار', defaultCopies: 4 })) });
    const snap = () => JSON.stringify([S().products, S().services, S().transactions, S().settings]);
    const text = B && App.backup.serialize(), before = snap();
    App.store.clearAll(); App.store.init();
    equal(S().transactions.length, 0);
    const parsed = App.backup.parse(text);
    App.backup.replaceAll(parsed.data);
    equal(snap(), before);
    const added = App.backup.merge(parsed.data);
    equal(added.products + added.services + added.transactions, 0); equal(snap(), before);
    App.history.remove(first.id);
    equal(App.backup.merge(parsed.data).transactions, 1);
    throws(() => App.backup.parse('{تالف')); throws(() => App.backup.parse('{"app":"x"}'));
    const bad = JSON.parse(text); bad.data.transactions[0].finalTotal++;
    equal(App.backup.parse(JSON.stringify(bad)).rejected, 1);
  });
  await test('الباركود: ريال واحد ← 001000، والعمليات القديمة تُحوّل ولا تضيع', () => {
    equal(B.build('65656', 100), '2165656001000');
    const tx = S().transactions[0], clean = App.store.clean.transactions;
    const old = Object.assign({}, tx, { barcode: '21' + tx.productCode + String(tx.finalTotal).padStart(6, '0') });
    equal(clean(old).barcode, tx.barcode);
    const big = clean(Object.assign({}, tx, { quantity: 1, unitPrice: 570000, services: [], finalTotal: 570000, barcode: '2112345570000' }));
    equal(big.barcode, '2112345570000'); equal(clean(big).barcode, big.barcode);
    throws(() => B.preview(big));
    equal(clean(Object.assign({}, tx, { barcode: '2112345000001' })), null);
  });
  await test('8: حذف المنتج يبقي عملياته في السجل', async () => {
    const n = S().transactions.length;
    App.go('products');
    $('#app tbody tr:last-child .danger-text').click(); await tick(); dialogButton('yes'); await tick();
    equal(S().products.length, 1); equal(S().transactions.length, n);
    assert(App.history.find({ query: '2112345057000' }).length === 1, 'لم تظهر في البحث');
  });
  await test('باركود: 105 رموز سليمة، والمكتبة البديلة تُقرأ لكل قيمة مجربة', () => {
    equal(B.WIDTHS.length, 106); equal(new Set(B.WIDTHS).size, 106);
    B.WIDTHS.forEach((w, i) => {
      const d = [...w].map(Number);
      equal(d.reduce((a, b) => a + b), 11);
      assert((d[0] + d[2] + d[4]) % 2 === 0, 'رمز ' + i);
    });
    for (let i = 0; i < 1000; i++) {
      const v = B.build(String(i * 97 % 100000).padStart(5, '0'), 1 + i * 1009 % 99999), bits = B.encode(v);
      equal(bits.length, 123); equal(B.decode(bits), v);
    }
    const bits = B.encode('2112345057000');
    equal(B.decode(bits.slice(0, 40) + (bits[40] === '1' ? '0' : '1') + bits.slice(41)), null);
  });
  await test('رفض المدخلات غير الصالحة وقراءة المبالغ بلا كسور عائمة', () => {
    ['-1', '1.234', '0,10', '', 'abc', '1e3'].forEach(v => assert(Number.isNaN(U.parseMoney(v)), v));
    equal(U.parseMoney('1,234.5'), 123450); equal(U.parseMoney('1.15'), 115); equal(U.formatAmount(999999), '9,999.99');
    ['0', '-5', '2.5', ''].forEach(v => assert(Number.isNaN(U.parseCount(v)), v));
    throws(() => B.build('123', 100)); throws(() => B.build('12345', 0)); throws(() => B.build('12345', 100000));
    throws(() => B.encode('2212345057000'));
  });
  await test('النص المدخل يُعرض كنص ولا يُنفذ، وCSV يحمي الأصفار والمعادلات', () => {
    equal(App.products.save({ name: '<img src=x onerror=1>', code: '55555', price: '1' }), null);
    App.go('products');
    assert(!$('#app main img') && $('#app main').textContent.includes('<img'), 'أُدرج HTML');
    const csv = App.history.toCsv([Object.assign({}, S().transactions[0], { productName: '=1+1', productCode: '00001' })], ',');
    assert(csv.startsWith('\uFEFF') && csv.includes('"\'=1+1"') && csv.includes('"=""00001"""'), csv);
  });
  await test('التخزين التالف يُعزل دون فقد الأصل، والتقارير تطابق السجل', () => {
    const list = S().transactions, r = App.reports.aggregate(list);
    equal(r.value, list.reduce((s, t) => s + t.finalTotal, 0)); equal(r.labels, 3);
    equal(r.days.reduce((s, d) => s + d.value, 0), r.value);
    localStorage.setItem('ppbs-test:services', '{oops');
    App.store.init();
    equal(S().services.length, 0); equal(S().transactions.length, list.length);
    equal(localStorage.getItem('ppbs-test:corrupt:services'), '{oops');
  });
  await test('التكلفة: تُعدّل من المنتجات، وتظهر في التسعير للعرض فقط، والمنتجات القديمة تبقى سليمة', async () => {
    App.store.commit({ products: [] });
    App.go('products'); click('إضافة منتج'); await fillDialog(['طباعة ملون', '99889', '1', '٠٫٥', 'حبة', '2 ورق']);
    const p = S().products[0];
    equal([p.cost, p.unit, p.notes].join(), '50,حبة,2 ورق');
    App.pricing.start(null); assert($('[data-test=cost]').hidden, 'تكلفة بلا منتج');
    pick('99889');
    assert($('[data-test=cost]').textContent.includes('0.50') && !$('[data-test=cost] input'), 'لم تُعرض التكلفة');
    App.go('products'); $('#app tbody .row-actions .btn:nth-child(2)').click(); await fillDialog([undefined, undefined, undefined, '1.234']);
    assert($('dialog .field-error:not(:empty)'), 'قُبلت تكلفة خاطئة');
    await fillDialog([undefined, undefined, undefined, '0.6']); equal(S().products[0].cost, 60);
    const { cost, unit, notes, ...old } = p;
    equal(JSON.stringify(App.store.clean.products(old).cost), 'null');
    App.pricing.start(null);
  });
  await test('Excel: تصدير ثم استيراد يعيد كل الحقول، ويحدّث بالرقم، ويرفض الصفوف الخاطئة', async () => {
    const P = App.products, fields = () => JSON.stringify(P.all().map(p => [p.code, p.name, p.unit, p.cost, p.price, p.notes]));
    P.save({ name: 'أ & <ب> "ج"', code: '00007', price: '3.8', cost: '', unit: '', notes: '1' });
    App.store.commit({ products: P.all().slice().sort((a, b) => a.code.localeCompare(b.code)) });
    const before = fields(), rows = P.readRows(await App.excel.read(P.toExcel()));
    equal(P.planImport(rows).same, 2);
    App.store.commit({ products: [] });
    App.store.commit({ products: P.planImport(rows).products }); equal(fields(), before);
    const head = ['م', 'رقم الصنف', 'اسم الصنف', 'الوحدة', 'التكلفة', 'سعر البيع', 'ملاحظات'].map(title => ({ title, width: 10 }));
    const file = App.excel.write('x', head, [[1, 99889, 'طباعة ملون', 'حبة', null, 1.5, null], [2, '٩٩٨٩٠', 'تغليف', 'حبة', 0.32000000000000006, 3.8, 1],
      [3, 99890, 'مكرر', '', 1, 1, ''], [4, 123456, 'طويل', '', 1, 1, ''], [5, 5, 'بلا سعر', '', 1, null, ''], [6, 6, 'تقريب', '', 1 / 3, 1, ''], [7, 8, 'سالب', '', -1, 1, '']]);
    App.go('products');
    const done = P.importExcel(file);
    while (!$('dialog')) await tick();
    equal($('dialog').querySelectorAll('.field-error p').length, 4); equal(P.all().length, 2);
    dialogButton('import'); await done;
    const at = code => P.all().find(p => p.code === code);
    equal(P.all().length, 4); equal(at('99889').price, 150); equal(at('99889').cost, 60); equal(at('99889').notes, '2 ورق');
    equal([at('99890').cost, at('99890').price, at('99890').notes].join(), '32,380,1'); equal(at('00006').cost, 33);
    await P.importExcel(new Blob(['ليس ملف إكسل'])); assert(!$('dialog') && $('#toasts .error'), 'قُبل ملف خاطئ');
    let refused = false; try { P.readRows([[{ row: 1, cells: ['أي', 'شيء'] }]]); } catch (e) { refused = true; } assert(refused, 'قُبل ملف بلا أعمدة');
  });
  await test('تقرير المبيعات: تصدير Excel ثم استيراده يعيد العمليات نفسها، بلا تكرار، ويرفض الخطأ', async () => {
    const R = App.reports, before = S().transactions;
    App.store.commit({ services: [{ id: 'svc1', name: 'تغليف (فاخر)', price: 500, createdAt: new Date().toISOString() }] });
    const offer = App.pricing.createTransaction({ product: S().products[0], quantity: 300, unitPrice: 17, offerTotal: 5000, copies: 1,
      lines: [{ serviceId: 'svc1', name: 'تغليف (فاخر)', price: 500, qty: 2 }, { serviceId: 'x', name: 'قص', price: 25, qty: 3 }] });
    const list = before.concat(offer);
    App.store.commit({ transactions: [] });
    const file = R.toExcel(list);
    App.go('reports');
    const done = R.importExcel(file); while (!$('dialog')) await tick();
    dialogButton('import'); await done;
    const key = l => JSON.stringify(l.map(t => [t.id, t.at, t.productCode, t.productName, t.quantity, t.unitPrice, t.paperTotal,
      t.services.map(s => [s.name, s.price, s.qty]), t.finalTotal, t.barcode, t.printed]).sort());
    equal(key(S().transactions), key(list));
    const again = R.planImport(R.readRows(await App.excel.read(file)));
    equal([again.added.length, again.same, again.errors.length].join(), [0, list.length, 0].join());
    const rows = [{ row: 2, at: '2026-01-31', code: 99889, quantity: 10, unit: 0.5 }, { row: 3, at: '٣١/١/٢٠٢٦ 14:05', code: '99889', quantity: '10', total: 7, services: 'قص (1 × 2.00)' },
      { row: 4, at: '2026-02-31', code: 99889, quantity: 1, unit: 1 }, { row: 5, at: '2026-01-01', code: 99889, quantity: 10, unit: 1, total: 11 },
      { row: 6, at: '2026-01-01', code: 77777, quantity: 1, unit: 1 }, { row: 7, at: '2026-01-31', code: 99889, quantity: 10, unit: 0.5 }];
    const p = R.planImport(rows);
    equal(p.added.map(t => t.finalTotal).join(), '500,700,500'); equal(p.errors.length, 3); equal(new Date(p.added[1].at).getHours(), 14);
    App.store.commit({ transactions: S().transactions.concat(p.added) }); equal(R.planImport(rows).same, 3);
    App.store.commit({ transactions: before });
  });
  for (const local of [false, true]) await test((local ? 'ملف الجهاز (start.bat)' : 'قاعدة الموقع') + ': جهازان يريان البيانات نفسها، والحذف والتعديل المتزامن والانقطاع بلا فقد', async () => {
    const realFetch = window.fetch, main = App.store.prefix, server = { text: null, rev: 'none', n: 0, up: true };
    window.fetch = async (u, o) => {
      equal(u, local ? B.helperUrl + '/data' : '/api/data'); // كل طريقة فتح لا تلمس إلا مكانها
      if (!server.up) throw new TypeError('offline');
      const base = o.headers['X-Base'], reply = (status, body) => new Response(body, { status, headers: { 'X-Rev': server.rev } });
      if (o.method === 'GET') return server.text === null ? reply(404) : base === server.rev ? reply(204, null) : reply(200, server.text);
      if (base !== server.rev) return reply(409);
      server.text = o.body; server.rev = 'r' + (++server.n); return reply(200, '{}');
    };
    const use = async name => { App.store.prefix = 'ppbs-test:' + name + ':'; App.store.init(); await App.sync.run(); };
    const add = (name, code) => equal(App.products.save({ name, code, price: '1' }), null);
    const codes = () => S().products.map(p => p.code).sort().join();
    const fileCodes = () => JSON.parse(server.text).data.products.map(p => p.code).sort().join();
    try {
      // متصفحان فيهما بيانات مختلفة قبل أول اتصال
      App.store.prefix = 'ppbs-test:b:'; App.store.init(); add('ب', '00002');
      App.store.prefix = 'ppbs-test:a:'; App.store.init(); add('أ', '00001');
      App.sync.on = true; App.sync.local = local; window.PAPER_PRICING_KEY = 'k';
      await use('new'); equal(server.text, null); // متصفح فارغ لا ينشئ ملفًا فارغًا
      await use('a'); equal(fileCodes(), '00001');
      await use('b'); equal(codes(), '00001,00002'); equal(fileCodes(), '00001,00002');
      await use('new'); equal(codes(), '00001,00002');
      // حذف في متصفح وإضافة في آخر وهو منقطع
      await use('a'); App.products.remove(S().products.find(p => p.code === '00002').id); await App.sync.run(); equal(fileCodes(), '00001');
      server.up = false; await use('b'); equal(App.sync.status, 'error'); add('ج', '00003'); await App.sync.run();
      equal(codes(), '00001,00002,00003'); equal(fileCodes(), '00001');
      server.up = true; await App.sync.run(); equal(App.sync.status, 'ok'); equal(codes(), '00001,00003'); equal(fileCodes(), '00001,00003');
      // تلف التخزين في متصفح لا يمسح الملف
      localStorage.setItem('ppbs-test:b:products', '{oops'); await use('b'); equal(codes(), '00001,00003');
      localStorage.setItem('ppbs-test:b:products', '{oops'); App.store.init(); add('د', '00004'); await App.sync.run();
      equal(codes(), '00001,00003,00004'); equal(fileCodes(), '00001,00003,00004');
      // ملف لا يُقرأ يبقى كما هو
      server.text = 'تالف'; server.rev = 'bad'; add('هـ', '00005'); await App.sync.run(); equal(server.text, 'تالف'); equal(App.sync.status, 'error');
    } finally {
      window.fetch = realFetch; App.sync.on = false; App.sync.status = 'off';
      for (const n of ['a', 'b', 'new']) { App.store.prefix = 'ppbs-test:' + n + ':'; App.store.clearAll(); }
      App.sync.local = false; window.PAPER_PRICING_KEY = ''; App.store.prefix = main; App.store.init();
    }
  });
  await test('كل الصفحات تُعرض بلا أخطاء', () => {
    ['home', 'pricing', 'products', 'services', 'history', 'reports', 'settings'].forEach(v => { App.go(v); assert($('#app h1'), v); });
  });

  App.store.clearAll();
  document.querySelectorAll('#toasts, dialog').forEach(e => e.remove());
  const h = App.ui.h, failed = results.filter(r => !r[0]).length;
  $('#report').replaceChildren(h('h2', {}, failed ? 'فشل ' + failed + ' من ' + results.length : 'نجحت كل الاختبارات: ' + results.length),
    ...results.map(([ok, name]) => h('div', { class: ok ? 'pass' : 'fail' }, (ok ? '✓ ' : '✗ ') + name)));
})(window.App);
