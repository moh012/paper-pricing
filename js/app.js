/* التشغيل والهيكل والتنقل والصفحة الرئيسية */
(function (App) {
  'use strict';
  const U = App.util, { h, ltr, icon, iconButton, button, combobox, toast, confirm, page, panel, stats } = App.ui;

  /* ---------- الصفحة الرئيسية ---------- */
  function guide(S) {
    const step = (done, title, text, label, view) => h('li', { class: done ? 'done' : '' }, h('span', { class: 'mark' }, done && icon('check')),
      h('div', {}, h('strong', {}, title), h('p', { class: 'hint' }, done ? 'تم' : text)),
      !done && button(label, () => App.go(view), 'small'));
    return panel(['store', 'جهّز محلك', 'أربع خطوات قصيرة، ثم تطبع أول ملصق.'], h('ol', { class: 'guide' },
      step(S.products.length > 0, 'أضف منتجاتك', 'الاسم، ورمز من 5 أرقام، وسعر الورقة.', 'إضافة المنتجات', 'products'),
      step(S.services.length > 0, 'أضف خدماتك (اختياري)', 'مثل التغليف والقص والتجليد.', 'إضافة الخدمات', 'services'),
      step(false, 'اضبط الطابعة', 'مقاس الملصق ودقة الطابعة وخطوات الإعداد.', 'فتح الإعدادات', 'settings'),
      step(false, 'سعّر أول عملية', 'اختر المنتج والكمية، ثم اطبع الملصق.', 'بدء التسعير', 'pricing')));
  }

  /** آخر سبعة أيام، ومنها الأيام التي بلا عمليات */
  function lastWeek(list) {
    const values = new Map(App.reports.aggregate(list).days.map(d => [d.key, d.value]));
    return [6, 5, 4, 3, 2, 1, 0].map(back => {
      const day = new Date();
      day.setDate(day.getDate() - back);
      const key = U.dayKey(day);
      return { key, value: values.get(key) || 0, label: back ? day.toLocaleDateString('ar-SA-u-ca-gregory', { weekday: 'long' }) : 'اليوم' };
    });
  }

  /** نقطة البداية: سؤال واحد، واختيار المنتج ينقل مباشرة إلى خانة الكمية */
  function launch(products) {
    const search = combobox({
      label: 'ماذا تريد أن تسعّر؟', placeholder: 'اسم المنتج أو رمزه', items: products,
      text: p => p.name + ' (' + p.code + ')', keys: p => [p.name, p.code], detail: p => U.formatMoney(p.price),
      empty: 'لا يوجد منتج مطابق', attrs: { 'data-autofocus': true },
      onChange: (p, picked) => { if (p && picked) App.pricing.startWith(p); }
    });
    search.root.querySelector('.combo').prepend(icon('search'));
    return h('section', { class: 'launch' }, search.root, App.pricing.picks(products, App.pricing.startWith));
  }

  App.views.home = function () {
    const S = App.store.state;
    if (!S.transactions.length) return page('الرئيسية', null, guide(S));

    const all = App.reports.aggregate(S.transactions);
    const now = App.reports.aggregate(App.history.inRange(S.transactions, U.dayKey(new Date()), ''));
    const recent = S.transactions.slice().sort((a, b) => b.at.localeCompare(a.at)).slice(0, 6);
    // الأكثر تسعيرًا أولًا، ثم بقية المنتجات
    const quick = all.products.map(x => S.products.find(p => p.code === x.key)).filter(Boolean);
    S.products.forEach(p => { if (!quick.includes(p)) quick.push(p); });

    return page('الرئيسية', null,
      quick.length ? launch(quick) : null, App.backup.reminder(),
      h('section', { class: 'today' },
        h('div', { class: 'today-sum' }, h('h2', {}, 'تسعير اليوم'), h('strong', { class: 'num' }, U.formatMoney(now.value)),
          h('p', {}, 'العمليات: ' + U.formatCount(now.count) + '، الأوراق: ' + U.formatCount(now.sheets))),
        App.reports.columnsChart(lastWeek(S.transactions))),
      stats([['قيمة كل العمليات', U.formatMoney(all.value), 'wallet'], ['عمليات التسعير', U.formatCount(all.count), 'receipt'],
        ['الملصقات المطبوعة', U.formatCount(all.labels), 'printer'], ['المنتجات', U.formatCount(S.products.length), 'box'],
        ['الخدمات', U.formatCount(S.services.length), 'scissors']]),
      h('section', { class: 'day' }, h('header', {}, h('h2', {}, 'آخر العمليات'), button('عرض السجل', () => App.go('history'), 'link')),
        App.history.flatList(recent)));
  };

  /* ---------- الهيكل ---------- */
  const NAV = [
    [['home', 'الرئيسية', 'home'], ['history', 'سجل العمليات', 'receipt'], ['reports', 'التقارير', 'chart']],
    [['products', 'المنتجات', 'box'], ['services', 'الخدمات', 'scissors']],
    [['settings', 'الإعدادات', 'sliders']]
  ];
  const TABS = [['home', 'الرئيسية', 'home'], ['products', 'المنتجات', 'box'], ['pricing', 'تسعير', 'tag'], ['history', 'السجل', 'receipt']];
  const shell = () => document.getElementById('app');
  let main, moreTab, backupStatus, current = 'home';

  App.isDirty = null; // تضبطها صفحة الإعدادات للتنبيه قبل فقد التعديلات

  const link = ([name, label, iconName], cls) => h('a', { href: '#' + name, 'data-view': name, class: cls,
    onclick: e => { e.preventDefault(); App.go(name); } }, icon(iconName), h('span', {}, label));

  function setDrawer(open) {
    const was = shell().classList.contains('drawer');
    shell().classList.toggle('drawer', open);
    moreTab.setAttribute('aria-expanded', String(open));
    if (open) document.querySelector('.sidebar a').focus();
    else if (was) moreTab.focus();
  }

  /** الطي يخفي الأسماء، فتظهر كتلميح عند المرور */
  function setCollapsed(on) {
    shell().classList.toggle('collapsed', on);
    document.querySelectorAll('.sidebar a').forEach(a => { if (on) a.title = a.textContent; else a.removeAttribute('title'); });
    const label = on ? 'توسيع القائمة' : 'طي القائمة', toggle = document.querySelector('.collapse');
    toggle.title = label;
    toggle.setAttribute('aria-label', label);
    toggle.setAttribute('aria-expanded', String(!on));
  }

  /** حالة النسخ الاحتياطي في أسفل القائمة */
  App.syncBackupStatus = function () {
    const last = App.store.lastBackup(), offline = App.sync.status === 'error';
    backupStatus.title = App.sync.message;
    backupStatus.classList.toggle('late', offline || !last || Date.now() - Date.parse(last) > 7 * 864e5);
    backupStatus.querySelector('span').replaceChildren(offline ? App.sync.local ? 'ملف البيانات غير متصل' : 'غير متصل بالسيرفر' : last ? 'آخر نسخة ' : 'لا توجد نسخة احتياطية', last && !offline ? ltr(U.dayKey(last)) : '');
  };

  App.renderShell = function () {
    const s = App.store.state.settings;
    main = h('main');
    backupStatus = link(['settings', '', 'shield'], 'backup-status');
    backupStatus.removeAttribute('data-view');
    moreTab = h('button', { type: 'button', 'aria-expanded': 'false', 'aria-controls': 'sidebar', onclick: () => setDrawer(true) }, icon('menu'), h('span', {}, 'المزيد'));
    shell().classList.remove('drawer');
    shell().replaceChildren(
      h('aside', { class: 'sidebar', id: 'sidebar' },
        h('div', { class: 'brand' }, h('div', { class: 'brand-mark' }, s.logo ? h('img', { src: s.logo, alt: '' }) : icon('barcode')),
          h('span', {}, s.shopName || 'تسعير الورق')),
        link(['pricing', 'تسعير جديد', 'tag'], 'cta'),
        h('nav', { 'aria-label': 'القائمة الرئيسية' }, NAV.map(group => h('div', { class: 'nav-group' }, group.map(item => link(item))))),
        h('footer', {}, backupStatus, iconButton('sidebar', 'طي القائمة', () => {
          const on = !shell().classList.contains('collapsed');
          App.store.pref('collapsed', on ? '1' : '0');
          setCollapsed(on);
        }, 'collapse'))),
      h('div', { class: 'scrim', onclick: () => setDrawer(false) }),
      main,
      h('nav', { class: 'tabbar', 'aria-label': 'تنقل سريع' }, TABS.map(item => link(item)), moreTab));
    App.syncBackupStatus();
    setCollapsed(App.store.pref('collapsed') === '1');
    App.go(current, true);
    // تحميل الشعار غير متزامن: أعد رسم الملصقات المعروضة عند اكتماله
    if (s.logo) App.barcode.loadLogo(s.logo).then(() => { if (!document.querySelector('dialog') && !(App.isDirty && App.isDirty())) App.refresh(); });
  };

  /* ---------- التنقل ---------- */
  function focusPage() {
    const field = matchMedia('(pointer: fine)').matches && main.querySelector('[data-autofocus]');
    (field || main.querySelector('h1')).focus({ preventScroll: true });
  }

  App.refresh = function () {
    App.isDirty = null;
    main.replaceChildren(App.views[current]());
    if (document.activeElement === document.body) focusPage();
  };

  App.go = function (name, force) {
    if (!force && App.isDirty && App.isDirty()) {
      confirm({ title: 'لم تُحفظ الإعدادات', message: 'إذا غادرت الآن فستفقد تعديلاتك.', yes: 'مغادرة دون حفظ', no: 'متابعة التعديل', danger: true })
        .then(ok => { if (ok) App.go(name, true); else history.replaceState(null, '', '#' + current); });
      return;
    }
    current = App.views[name] ? name : 'home';
    if (location.hash.slice(1) !== current) history.replaceState(null, '', '#' + current);
    document.querySelectorAll('#app [data-view]').forEach(a => {
      if (a.dataset.view === current) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
    });
    if (shell().classList.contains('drawer')) setDrawer(false);
    App.refresh();
    main.firstElementChild.classList.add('enter');
    window.scrollTo(0, 0);
    focusPage();
  };

  App.start = function () {
    App.store.init();
    current = App.views[location.hash.slice(1)] ? location.hash.slice(1) : 'home';
    App.renderShell();
    App.store.warnings.forEach(w => toast(w, 'warning'));
    window.addEventListener('hashchange', () => App.go(location.hash.slice(1)));
    document.addEventListener('keydown', e => {
      if (e.key === 'Escape' && shell().classList.contains('drawer')) setDrawer(false);
    });
    // تعديل من تبويب آخر: حدّث العرض، إلا أثناء تعبئة نموذج
    App.store.watch(() => {
      if (current !== 'pricing' && current !== 'settings' && !document.querySelector('dialog')) App.refresh();
    });
    // بيانات جديدة من جهاز آخر. أول مرة تُرسم الصفحة كاملة (المسودة محفوظة)، وبعدها دون مقاطعة التسعير
    let first = true;
    App.sync.start(() => {
      const busy = document.querySelector('dialog') || (App.isDirty && App.isDirty());
      if (!busy && (first || (current !== 'pricing' && current !== 'settings'))) App.renderShell();
      first = false;
    });
  };
})(window.App);
