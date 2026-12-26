/* التسعير: الحساب وحفظ العملية، ثم واجهة العملية الجديدة */
(function (App) {
  'use strict';
  const U = App.util, { h, icon, swatch, emptyState, button, toast, field, combobox, stepper, page, panel } = App.ui;

  /* ---------- المنطق ---------- */
  /** كل المدخلات أعداد صحيحة بالهللات. lines: [{serviceId, name, price, qty}] */
  // offerTotal: سعر نهائي محدد للورق كله (عرض)، يُعتمد كما هو بدل ضرب سعر الورقة المقرّب
  function calculate(quantity, unitPrice, lines, offerTotal) {
    const services = lines.map(l => Object.assign({}, l, { total: l.price * l.qty }));
    const paperTotal = offerTotal === undefined ? quantity * unitPrice : offerTotal;
    const servicesTotal = services.reduce((sum, l) => sum + l.total, 0);
    return { paperTotal, services, servicesTotal, finalTotal: paperTotal + servicesTotal };
  }

  /** يبني عملية مكتملة بنسخة مستقلة من بيانات المنتج والخدمات */
  function createTransaction(input) {
    const totals = calculate(input.quantity, input.unitPrice, input.lines, input.offerTotal);
    const ids = new Set(App.store.state.transactions.map(t => t.id));
    const tx = App.store.clean.transactions(Object.assign({
      id: U.transactionId(ids), at: new Date().toISOString(),
      productId: input.product.id, productName: input.product.name, productCode: input.product.code,
      quantity: input.quantity, unitPrice: input.unitPrice,
      barcode: App.barcode.build(input.product.code, totals.finalTotal),
      copies: input.copies, printed: 0
    }, totals));
    if (!tx) throw new Error('بيانات العملية غير مكتملة.');
    App.barcode.encode(tx.barcode); // يرمي خطأ إن لم يُقرأ الباركود مطابقًا
    return tx;
  }

  function saveTransaction(input) {
    const tx = createTransaction(input);
    App.store.commit({ transactions: App.store.state.transactions.concat(tx) });
    return tx;
  }

  /* ---------- المسودة: تبقى عند التنقل بين الصفحات حتى تُحفظ أو تُمسح ---------- */
  // {productId, quantity, price, total (للعرض فقط), copies, lines: {serviceId: {price, qty}}} — القيم كما كُتبت في الحقول
  let draft = null, lastId = null;

  /** يفتح تسعيرًا جديدًا ببيانات جاهزة */
  function start(values) { draft = values; App.go('pricing'); }
  const startWith = p => start({ productId: p.id, price: U.toInput(p.price) });

  /** عملية جديدة بنفس تفاصيل عملية محفوظة وأسعارها */
  function repeat(tx) {
    const S = App.store.state;
    const product = S.products.find(p => p.id === tx.productId) || S.products.find(p => p.code === tx.productCode);
    if (!product) return toast('حُذف منتج هذه العملية، فلا يمكن تكرارها. أضفه من صفحة المنتجات أولًا.', 'error');
    const lines = {}, missing = [];
    for (const l of tx.services) {
      if (S.services.some(s => s.id === l.serviceId)) lines[l.serviceId] = { price: U.toInput(l.price), qty: String(l.qty) };
      else missing.push(l.name);
    }
    start({ productId: product.id, quantity: String(tx.quantity), price: U.toInput(tx.unitPrice),
      total: tx.paperTotal === tx.quantity * tx.unitPrice ? '' : U.toInput(tx.paperTotal), copies: String(tx.copies), lines });
    if (missing.length) toast('لم نُضف خدمات محذوفة: ' + missing.join('، ') + '.', 'warning');
  }

  /* ---------- الواجهة ---------- */
  /** أقرب أربعة منتجات كأزرار كبيرة تغني عن الكتابة */
  const picks = (products, onPick) => h('div', { class: 'picks' }, products.slice(0, 4).map(p =>
    h('button', { type: 'button', onclick: () => onPick(p) }, swatch(p.code), h('strong', {}, p.name),
      h('span', { class: 'num' }, U.formatMoney(p.price)))));

  const COMMON = [100, 250, 500, 1000]; // كميات مقترحة حتى يتكون سجل للمنتج

  function view() {
    const S = App.store.state, cur = S.settings.currency, maxCopies = App.store.limits.maxCopies;
    if (!S.products.length) {
      return page('تسعير جديد', null, emptyState('box', 'أضف منتجًا واحدًا على الأقل لتبدأ التسعير.',
        button('الذهاب إلى المنتجات', () => App.go('products'), 'primary')));
    }
    const d = Object.assign({ lines: {} }, draft);
    let offer = Boolean(d.total); // true: السعر النهائي للورق هو المدخل، وسعر الورقة يُحسب منه
    let ready = false; // لا تُكتب المسودة قبل اكتمال بناء الحقول

    /* المنتج: الأحدث استخدامًا أولًا */
    const recency = new Map(S.transactions.map((t, i) => [t.productCode, i + 1]));
    const items = S.products.slice().sort((a, b) => (recency.get(b.code) || 0) - (recency.get(a.code) || 0) || a.name.localeCompare(b.name, 'ar'));
    const quantityNext = Boolean(d.productId && !d.quantity); // المنتج معروف، فالخطوة التالية هي الكمية
    function defaultPrice(p) {
      offer = false;
      price.input.value = p ? U.toInput(p.price) : '';
    }
    function onProduct(p, picked) {
      defaultPrice(p);
      refresh();
      if (picked) { quantity.input.focus(); quantity.input.select(); }
    }
    const product = combobox({
      label: 'المنتج', placeholder: 'اكتب الاسم أو الرمز', items,
      text: p => p.name + ' (' + p.code + ')', keys: p => [p.name, p.code],
      detail: p => U.formatMoney(p.price), empty: 'لا يوجد منتج مطابق',
      attrs: { 'data-test': 'product', 'data-autofocus': !quantityNext }, onChange: onProduct
    });
    const shortcuts = picks(items, p => { product.set(p.id); onProduct(p, true); });
    const costNote = h('div', { class: 'cost-note', 'data-test': 'cost' }); // للعرض فقط؛ التعديل من صفحة المنتجات
    product.root.append(shortcuts, costNote);

    const numeric = (label, value, mode, name, extra, oninput) => field(Object.assign({ label,
      attrs: { value: value || '', inputmode: mode, oninput: oninput || refresh, 'data-test': name, 'data-step': true } }, extra));
    const quantity = numeric('عدد الأوراق', d.quantity, 'numeric', 'quantity');
    const price = numeric('سعر الورقة (' + cur + ')', d.price, 'decimal', 'price', null, () => { offer = false; refresh(); });
    const total = numeric('السعر النهائي للورق (' + cur + ')', d.total, 'decimal', 'total', null, () => {
      if (total.input.value.trim()) offer = true;
      else defaultPrice(product.item());
      refresh();
    });
    total.input.addEventListener('change', () => refresh()); // الحقل الممسوح يعود إلى المجموع المحسوب عند مغادرته
    const copies = numeric('عدد الملصقات', d.copies || String(S.settings.defaultCopies), 'numeric', 'copies', { stepper: maxCopies });
    const used = h('div', { class: 'chips' }), priceNote = h('div', { class: 'hint' }), totalNote = h('div', { class: 'hint' });
    quantity.root.append(used);
    price.root.append(priceNote);
    total.root.append(totalNote);
    quantity.root.classList.add('big');
    price.root.classList.add('big');
    total.root.classList.add('big');
    if (quantityNext) quantity.input.setAttribute('data-autofocus', '');

    /** كميات سبق تسعيرها للمنتج نفسه، تكملها كميات شائعة */
    function drawUsed(p, now) {
      const list = p ? [...new Set(S.transactions.filter(t => t.productCode === p.code).map(t => t.quantity).reverse().slice(0, 40).concat(COMMON))].slice(0, 4) : [];
      used.replaceChildren(...list.map(n => button(U.formatCount(n), () => { quantity.input.value = n; refresh(); }, 'chip',
        { 'aria-label': 'الكمية ' + n, 'aria-pressed': String(n === now) })));
    }

    /* الخدمات: السعر والكمية يظهران بعد الاختيار */
    const lines = S.services.slice().sort((a, b) => a.name.localeCompare(b.name, 'ar')).map(s => {
      const saved = d.lines && d.lines[s.id], line = { service: s };
      line.on = h('input', { type: 'checkbox', checked: Boolean(saved), onchange: refresh });
      line.price = h('input', { value: saved ? saved.price : U.toInput(s.price), inputmode: 'decimal', 'aria-label': 'سعر ' + s.name, oninput: refresh });
      line.qty = h('input', { value: saved ? saved.qty : '1', inputmode: 'numeric', 'aria-label': 'كمية ' + s.name, oninput: refresh });
      line.total = h('output', { class: 'num' });
      line.edit = h('div', { class: 'service-edit' }, h('div', { class: 'mini' }, 'السعر', line.price),
        h('div', { class: 'mini' }, 'الكمية', stepper(line.qty)));
      line.root = h('div', { class: 'service-line', 'data-service': s.name },
        h('label', { class: 'check' }, line.on, h('span', {}, s.name), line.total), line.edit);
      return line;
    });

    /* الملخص */
    const summary = h('div'), labelBox = h('div', { class: 'label-stage' }), anatomy = h('div');
    const barTotal = h('strong', { class: 'num' });
    const saveBtn = button('حفظ فقط', () => submit(false), '', { 'data-test': 'save' });
    const printBtn = button('حفظ وطباعة', () => submit(true), 'primary', { 'data-test': 'print', icon: 'printer' });
    let feeding = true, shownTotal = null; // حالة الحركة: خروج الملصق وتغير المجموع

    /** يقرأ الحقول؛ mark=true يعرض رسائل الخطأ بجانبها */
    function read(mark) {
      const p = product.item();
      const input = { product: p, quantity: U.parseCount(quantity.input.value), unitPrice: U.parseMoney(price.input.value),
        copies: U.parseCount(copies.input.value, maxCopies), lines: [] };
      if (offer) {
        input.offerTotal = U.parseMoney(total.input.value);
        input.unitPrice = Math.round(input.offerTotal / input.quantity);
      }
      const problems = [];
      const check = (f, name, bad, message) => {
        if (bad) problems.push({ name, message, input: f.input });
        // ما كُتب خطأً يُنبَّه إليه فورًا، والحقل الفارغ عند الحفظ فقط
        if (mark || !bad || (f !== product && f.input.value.trim())) f.setError(bad ? message : '');
      };
      check(product, 'المنتج', !p, 'اختر المنتج من القائمة.');
      check(quantity, 'عدد الأوراق', !input.quantity, 'أدخل عدد أوراق صحيحًا أكبر من صفر.');
      check(price, 'سعر الورقة', !offer && Number.isNaN(input.unitPrice), 'أدخل سعرًا صحيحًا بخانتين عشريتين كحد أقصى.');
      check(total, 'السعر النهائي للورق', offer && Number.isNaN(input.offerTotal), 'أدخل سعرًا نهائيًا صحيحًا بخانتين عشريتين كحد أقصى.');
      check(copies, 'عدد الملصقات', !input.copies, 'أدخل عددًا من 1 إلى ' + maxCopies + '.');
      for (const l of lines) {
        const on = l.on.checked, linePrice = U.parseMoney(l.price.value), qty = U.parseCount(l.qty.value);
        const bad = on && (Number.isNaN(linePrice) || !qty);
        l.root.classList.toggle('on', on);
        l.root.classList.toggle('bad', bad);
        l.edit.hidden = !on;
        l.total.textContent = bad ? '' : U.formatAmount(on ? linePrice * qty : l.service.price);
        if (bad) problems.push({ name: 'خدمة ' + l.service.name, message: 'راجع سعر وكمية خدمة «' + l.service.name + '».', input: l.price });
        else if (on) input.lines.push({ serviceId: l.service.id, name: l.service.name, price: linePrice, qty });
      }
      return { input, problems };
    }

    function remember() {
      draft = { productId: product.item() ? product.item().id : '', quantity: quantity.input.value, price: price.input.value,
        total: offer ? total.input.value : '', copies: copies.input.value, lines: {} };
      for (const l of lines) if (l.on.checked) draft.lines[l.service.id] = { price: l.price.value, qty: l.qty.value };
    }

    function refresh() {
      if (!ready) return;
      remember();
      const { input, problems } = read(false), p = input.product;
      const known = input.quantity && !Number.isNaN(input.unitPrice);
      const t = calculate(known ? input.quantity : 0, known ? input.unitPrice : 0, input.lines, known ? input.offerTotal : undefined);
      // الحقل الذي لم يُكتب فيه يتبع الآخر
      const unitText = known ? U.formatUnit(t.paperTotal, input.quantity) : '';
      if (offer) price.input.value = unitText;
      else if (document.activeElement !== total.input || total.input.value.trim()) total.input.value = known ? U.toInput(t.paperTotal) : '';
      totalNote.textContent = offer ? 'سعر عرض ثابت لهذا العدد، وسعر الورقة محسوب منه.' : 'لو فيه عرض، اكتب سعر الكمية كلها هنا. الخدمات تُضاف فوقه.';
      drawUsed(p, input.quantity);
      shortcuts.hidden = Boolean(p);
      costNote.hidden = !p;
      if (p) costNote.replaceChildren('سعر التكلفة' + (p.unit ? ' (' + p.unit + ')' : ''), h('strong', { class: 'num' }, p.cost === null ? 'غير مسجل' : U.formatMoney(p.cost)));
      priceNote.replaceChildren(...(p && (offer || input.unitPrice !== p.price)
        ? ['لهذه العملية فقط. ', button('إعادة السعر الافتراضي ' + U.formatAmount(p.price), () => { defaultPrice(p); refresh(); }, 'link')]
        : ['يمكن تغييره لهذه العملية فقط.']));
      const row = (label, value, cls) => h('div', { class: cls }, h('dt', {}, label), h('dd', { class: 'num' }, value));
      summary.replaceChildren(h('dl', { class: 'receipt' },
        row('الورق: ' + (known ? U.formatCount(input.quantity) + ' × ' + unitText : ''), U.formatAmount(t.paperTotal)),
        t.services.map(l => row(l.name + ': ' + U.formatCount(l.qty) + ' × ' + U.formatAmount(l.price), U.formatAmount(l.total))),
        t.services.length ? row('مجموع الخدمات', U.formatAmount(t.servicesTotal), 'subtotal') : null,
        row('المجموع النهائي', U.formatMoney(t.finalTotal), 'total' + (shownTotal !== null && shownTotal !== t.finalTotal ? ' changed' : ''))));
      shownTotal = t.finalTotal;
      barTotal.textContent = U.formatMoney(t.finalTotal);

      let blocked = problems.length ? 'أكمل: ' + problems.map(x => x.name).join('، ') : '';
      if (!blocked) {
        try {
          const barcode = App.barcode.build(p.code, t.finalTotal);
          labelBox.replaceChildren(App.barcode.preview({ productName: p.name, productCode: p.code, finalTotal: t.finalTotal, barcode,
            quantity: input.quantity, services: t.services }));
          const part = (digits, name) => h('div', {}, h('b', { dir: 'ltr' }, digits), h('span', {}, name));
          anatomy.replaceChildren(h('div', { class: 'anatomy', dir: 'ltr', 'data-test': 'barcode', 'data-value': barcode },
            part(barcode.slice(0, 2), 'ثابت'), part(barcode.slice(2, 7), 'رمز المنتج'), part(barcode.slice(7), 'السعر (3 منازل عشرية)')));
          // يخرج الملصق من الفتحة مرة واحدة عند اكتمال البيانات، لا مع كل حرف
          labelBox.classList.toggle('feed', feeding);
          feeding = false;
        } catch (e) { blocked = e.message; }
      }
      if (blocked) {
        feeding = true;
        labelBox.replaceChildren(h('div', { class: 'ghost-label', 'data-test': 'blocked' }, icon(problems.length ? 'barcode' : 'alert'),
          h('p', { class: problems.length ? 'hint' : 'field-error' }, blocked)));
        anatomy.replaceChildren();
      }
    }

    function submit(withPrint) {
      const { input, problems } = read(true);
      if (problems.length) {
        toast(problems[0].message, 'error');
        problems[0].input.focus();
        return;
      }
      let tx;
      try { tx = saveTransaction(input); } catch (e) { toast(e.message, 'error'); return; }
      toast('حُفظت العملية بمبلغ ' + U.formatMoney(tx.finalTotal) + '.');
      lastId = tx.id;
      start(null); // نموذج نظيف يمنع حفظ العملية نفسها مرتين
      if (withPrint) App.barcode.print(tx, tx.copies);
    }

    /** Enter ينتقل للحقل التالي، وCtrl+Enter يحفظ ويطبع */
    function onKey(e) {
      if (e.key !== 'Enter' || e.defaultPrevented) return;
      if (e.ctrlKey || e.metaKey) { e.preventDefault(); submit(true); return; }
      if (!e.target.matches('[data-step]')) return;
      e.preventDefault();
      const order = [quantity.input, price.input, total.input, copies.input, printBtn];
      const next = order[order.indexOf(e.target) + 1];
      next.focus();
      if (next.select) next.select();
    }

    const last = S.transactions.find(t => t.id === lastId);
    if (d.productId) product.set(d.productId);
    ready = true;
    refresh();
    return h('div', { onkeydown: onKey }, page('تسعير جديد', button('مسح النموذج', () => start(null), '', { icon: 'close' }),
      last && h('div', { class: 'last-op' }, icon('check'),
        h('span', {}, 'آخر عملية: ', h('strong', {}, last.productName), ' بمبلغ ' + U.formatMoney(last.finalTotal)),
        h('div', { class: 'actions' }, button('طباعة الملصق', () => App.barcode.reprintDialog(S.transactions.find(t => t.id === lastId)), 'small', { icon: 'printer' }),
          button('تكرار العملية', () => repeat(last), 'small', { icon: 'repeat' }))),
      h('div', { class: 'pricing' },
        h('div', { class: 'stack' },
          panel(['sheet', 'الورق'], product.root, h('div', { class: 'grid2' }, quantity.root, price.root, total.root)),
          panel(['scissors', 'الخدمات الإضافية'], lines.length ? h('div', { class: 'tiles' }, lines.map(l => l.root))
            : h('p', { class: 'hint' }, 'لا توجد خدمات مسجلة. أضفها من صفحة الخدمات إن احتجت إليها.'))),
        h('aside', { class: 'panel checkout' }, h('h2', { class: 'sr-only' }, 'الملصق والسعر'),
          h('div', { class: 'printer' }, h('div', { class: 'printer-slot' }), labelBox), anatomy, summary,
          h('div', { class: 'checkout-actions' }, copies.root, h('div', { class: 'actions' }, printBtn, saveBtn),
            h('p', { class: 'hint keys' }, 'Enter للحقل التالي، وCtrl + Enter للحفظ والطباعة.')))),
      h('div', { class: 'paybar' }, h('div', {}, h('span', {}, 'المجموع النهائي'), barTotal),
        button('حفظ وطباعة', () => submit(true), 'primary', { icon: 'printer' }))));
  }

  App.pricing = { calculate, createTransaction, saveTransaction, picks, start, startWith, repeat };
  App.views.pricing = view;
})(window.App);
