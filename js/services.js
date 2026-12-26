/* إدارة الخدمات الإضافية. الخدمات تؤثر في السعر النهائي فقط، ولا تدخل في بنية الباركود. */
(function (App) {
  'use strict';
  const U = App.util, { h, ltr, button, iconButton, emptyState, searchBox, toast, attempt, confirm, formDialog, table, page } = App.ui;
  const all = () => App.store.state.services;

  /* ---------- المنطق ---------- */
  function save(values, id) {
    const name = U.cleanText(values.name), price = U.parseMoney(values.price);
    const errors = {};
    if (!name) errors.name = 'اكتب اسم الخدمة.';
    else if (all().some(s => s.id !== id && U.searchKey(s.name) === U.searchKey(name))) errors.name = 'توجد خدمة بهذا الاسم.';
    if (Number.isNaN(price)) errors.price = 'أدخل سعرًا صحيحًا بخانتين عشريتين كحد أقصى، مثل 5.00.';
    if (Object.keys(errors).length) return errors;
    App.store.commit({ services: id
      ? all().map(s => s.id === id ? Object.assign({}, s, { name, price }) : s)
      : all().concat({ id: U.recordId(), name, price, createdAt: new Date().toISOString() }) });
    return null;
  }

  const remove = id => App.store.commit({ services: all().filter(s => s.id !== id) });

  /* ---------- الواجهة ---------- */
  function edit(service) {
    formDialog({
      title: service ? 'تعديل الخدمة' : 'إضافة خدمة',
      submitLabel: service ? 'حفظ التعديلات' : 'إضافة الخدمة',
      fields: [
        { name: 'name', label: 'اسم الخدمة', hint: 'مثل: تغليف، قص، تجليد، تغليف حراري.', attrs: { value: service ? service.name : '', maxlength: 60 } },
        { name: 'price', label: 'السعر الافتراضي (' + App.store.state.settings.currency + ')',
          hint: 'يمكن تغييره داخل كل عملية تسعير.',
          attrs: { value: service ? U.toInput(service.price) : '', inputmode: 'decimal' } }
      ],
      onSubmit: values => save(values, service && service.id)
    }).then(ok => {
      if (!ok) return;
      toast(service ? 'حُفظت تعديلات الخدمة.' : 'أُضيفت الخدمة.');
      App.refresh();
    });
  }

  async function askRemove(s) {
    const ok = await confirm({ title: 'حذف خدمة «' + s.name + '»؟', danger: true, yes: 'حذف الخدمة',
      message: 'تبقى في العمليات المحفوظة بسعرها وقت التسعير.' });
    if (ok && attempt(() => remove(s.id))) { toast('حُذفت الخدمة.'); App.refresh(); }
  }

  function view() {
    const list = h('div');
    const search = h('input', { type: 'search', placeholder: 'ابحث باسم الخدمة', 'aria-label': 'ابحث في الخدمات', oninput: draw });
    function draw() {
      const rows = all().filter(s => U.matches(search.value, [s.name])).sort((a, b) => a.name.localeCompare(b.name, 'ar'));
      list.replaceChildren(table([
        { title: 'الخدمة', cell: s => h('strong', {}, s.name) },
        { title: 'السعر الافتراضي', cell: s => h('strong', {}, U.formatMoney(s.price)), cls: 'num' },
        { title: 'أُضيفت', cell: s => ltr(U.dayKey(s.createdAt)) },
        { title: 'إجراءات', cls: 'row-actions', cell: s => [
          iconButton('edit', 'تعديل ' + s.name, () => edit(s)), iconButton('trash', 'حذف ' + s.name, () => askRemove(s), 'danger-text')] }
      ], rows, all().length ? emptyState('search', 'لا توجد خدمة تطابق البحث.')
        : emptyState('scissors', 'أضف ما تقدمه، مثل التغليف والقص، ليظهر أثناء التسعير.', button('إضافة خدمة', () => edit(), 'primary', { icon: 'plus' }))));
    }
    draw();
    return page('الخدمات الإضافية', button('إضافة خدمة', () => edit(), 'primary', { icon: 'plus' }),
      all().length ? h('div', { class: 'toolbar' }, searchBox(search)) : null, list);
  }

  App.services = { save, remove, all };
  App.views.services = view;
})(window.App);
