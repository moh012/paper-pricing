/* مكونات الواجهة المشتركة. كل النصوص تُدرج كعُقد نصية (لا innerHTML إطلاقًا). */
(function (App) {
  'use strict';
  const SVG_NS = 'http://www.w3.org/2000/svg';

  function fill(el, attrs, kids) {
    for (const [k, v] of Object.entries(attrs || {})) {
      if (v == null || v === false) continue;
      if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
      else if (k === 'value') el.value = v;
      else el.setAttribute(k, v === true ? '' : v);
    }
    for (const kid of kids.flat(Infinity)) {
      if (kid == null || kid === false) continue;
      el.append(kid instanceof Node ? kid : document.createTextNode(String(kid)));
    }
    return el;
  }
  const h = (tag, attrs, ...kids) => fill(document.createElement(tag), attrs, kids);
  const svg = (tag, attrs, ...kids) => fill(document.createElementNS(SVG_NS, tag), attrs, kids);

  /** نص لاتيني/رقمي داخل سياق عربي */
  const ltr = (text, cls) => h('bdi', { dir: 'ltr', class: 'num ' + (cls || '') }, text);

  /** الصنف i-<الاسم> يربط الأيقونة بلون قسمها في style.css */
  const icon = name => svg('svg', { class: 'icon i-' + name, viewBox: '0 0 24 24', 'aria-hidden': 'true' },
    svg('path', { d: App.ICONS[name] }));

  /** دائرة بلون ثابت مشتق من رمز المنتج، فيُعرف المنتج بلونه في كل الصفحات */
  const swatch = code => h('span', { class: 'swatch tone' + Number(code) % 6 }, icon('sheet'));

  /** زر نصي، مع أيقونة اختيارية عبر attrs.icon */
  function button(label, onclick, kind, attrs) {
    const rest = Object.assign({ type: 'button', class: 'btn ' + (kind || ''), onclick }, attrs);
    const name = rest.icon;
    delete rest.icon;
    return h('button', rest, name && icon(name), label);
  }

  /** زر أيقونة فقط؛ الاسم يظهر كتلميح ويقرؤه قارئ الشاشة */
  const iconButton = (name, label, onclick, kind) =>
    h('button', { type: 'button', class: 'btn icon-btn ' + (kind || ''), title: label, 'aria-label': label, onclick }, icon(name));

  /** خيارات متجاورة، واحد منها فعال. options: [[value, label]] */
  const segmented = (label, options, value, onPick) => h('div', { class: 'segmented', role: 'group', 'aria-label': label },
    options.map(([v, text]) => h('button', { type: 'button', 'aria-pressed': String(v === value), onclick: () => onPick(v) }, text)));

  const emptyState = (name, text, action) => h('div', { class: 'empty' }, h('span', { class: 'empty-icon' }, icon(name)), h('p', {}, text), action);

  const searchBox = input => h('div', { class: 'search' }, icon('search'), input);

  /* ---------- الإشعارات ---------- */
  function toast(message, kind) {
    let box = document.getElementById('toasts');
    if (!box) document.body.append(box = h('div', { id: 'toasts', 'aria-live': 'polite' }));
    const item = h('div', { class: 'toast ' + (kind || 'success'), role: kind === 'error' ? 'alert' : 'status' },
      icon(kind === 'error' || kind === 'warning' ? 'alert' : 'check'), h('span', {}, message),
      h('button', { type: 'button', 'aria-label': 'إغلاق الإشعار', onclick: () => item.remove() }, icon('close')));
    box.append(item);
    setTimeout(() => item.remove(), kind === 'error' || kind === 'warning' ? 9000 : 4500);
  }

  /** ينفذ عملية قد ترمي خطأ ويعرضه للمستخدم */
  function attempt(fn) {
    try { fn(); return true; } catch (e) { toast(e.message, 'error'); return false; }
  }

  /* ---------- النوافذ ---------- */
  /** actions: [{label, kind, value, onclick?}]؛ إذا أعادت onclick القيمة false تبقى النافذة مفتوحة */
  function modal({ title, body, actions, sheet, mark }) {
    return new Promise(resolve => {
      let result = null;
      const dlg = h('dialog', { class: sheet ? 'sheet' : '', onclick: e => { if (sheet && e.target === dlg) dlg.close(); } },
        h('header', { class: 'dialog-head' }, mark && h('span', { class: 'mark ' + mark[1] }, icon(mark[0])), h('h2', {}, title),
          h('button', { type: 'button', class: 'btn icon-btn ghost', 'aria-label': 'إغلاق', onclick: () => dlg.close() }, icon('close'))),
        h('div', { class: 'dialog-body' }, body),
        h('div', { class: 'dialog-actions' }, actions.map(a => button(a.label, () => {
          if (a.onclick && a.onclick() === false) return;
          result = a.value === undefined ? null : a.value;
          dlg.close();
        }, a.kind, { 'data-action': a.id || a.value, autofocus: a.focus, icon: a.icon }))));
      dlg.addEventListener('close', () => { dlg.remove(); resolve(result); });
      document.body.append(dlg);
      dlg.showModal();
    });
  }

  const confirm = ({ title, message, yes, no, danger }) => modal({
    title, mark: danger ? ['alert', 'danger'] : ['printer', ''], body: [].concat(message).map(m => h('p', {}, m)),
    actions: [
      { label: yes, kind: danger ? 'danger' : 'primary', value: true, id: 'yes', focus: !danger },
      { label: no || 'إلغاء', value: false, id: 'no', focus: danger }
    ]
  }).then(Boolean);

  /* ---------- الحقول ---------- */
  let fieldSeq = 0;
  /** حقل بعنوان وتلميح ورسالة خطأ؛ يعيد {root, input, setError} */
  function field({ label, hint, control, type, attrs, stepper: max, wrap }) {
    const id = 'f' + (++fieldSeq);
    const input = control || h('input', Object.assign({ type: type || 'text', autocomplete: 'off' }, attrs));
    input.id = id;
    const error = h('div', { class: 'field-error', id: id + 'e' });
    input.setAttribute('aria-describedby', id + 'e');
    const root = h('div', { class: 'field' },
      h('label', { for: id }, label), max ? stepper(input, max) : wrap || input, hint && h('div', { class: 'hint' }, hint), error);
    return {
      root, input,
      setError(message) {
        error.textContent = message || '';
        input.setAttribute('aria-invalid', message ? 'true' : 'false');
      }
    };
  }

  /** زرا زيادة ونقصان حول حقل عدد */
  function stepper(input, max) {
    const add = (n, label, sign) => button(sign, () => {
      const now = App.util.parseCount(input.value) || (n > 0 ? 0 : 2);
      input.value = Math.min(max || 9999999, Math.max(1, now + n));
      input.dispatchEvent(new Event('input'));
    }, 'step', { 'aria-label': label });
    return h('div', { class: 'stepper' }, add(1, 'زيادة', '+'), input, add(-1, 'إنقاص', '−'));
  }

  /** حقل بحث واختيار في مكان واحد. onChange(item|undefined, pickedByUser) */
  function combobox({ label, placeholder, items, text, keys, detail, empty, attrs, onChange }) {
    let chosen, active = 0, found = [];
    const listId = 'list' + (++fieldSeq);
    const list = h('ul', { id: listId, role: 'listbox', 'aria-label': label, hidden: true });
    const input = h('input', Object.assign({ type: 'text', autocomplete: 'off', placeholder, role: 'combobox',
      'aria-expanded': 'false', 'aria-controls': listId, 'aria-autocomplete': 'list',
      oninput() {
        const had = chosen;
        chosen = undefined;
        active = 0;
        open();
        if (had) onChange(undefined, false);
      },
      onfocus: () => input.select(), onclick: open,
      onblur() { // كتابة رمز المنتج كاملًا تكفي لاختياره
        const q = App.util.searchKey(input.value);
        const exact = !chosen && q && items.find(i => keys(i).some(k => App.util.searchKey(k) === q));
        close();
        if (exact) choose(exact, false);
      },
      onkeydown(e) {
        if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
          e.preventDefault();
          if (list.hidden) return open();
          active = (active + (e.key === 'ArrowDown' ? 1 : -1) + found.length) % (found.length || 1);
          draw();
        } else if (e.key === 'Escape') close();
        else if (e.key === 'Enter' && !e.ctrlKey && !e.metaKey) {
          e.preventDefault();
          if (list.hidden && chosen) onChange(chosen, true);
          else if (list.hidden) open();
          else if (found[active]) choose(found[active], true);
        }
      }
    }, attrs));
    function open() {
      found = items.filter(i => chosen || App.util.matches(input.value, keys(i))).slice(0, 50);
      if (chosen) active = Math.max(0, found.indexOf(chosen));
      list.hidden = false;
      input.setAttribute('aria-expanded', 'true');
      draw();
    }
    function close() {
      list.hidden = true;
      input.setAttribute('aria-expanded', 'false');
      input.removeAttribute('aria-activedescendant');
    }
    function draw() {
      list.replaceChildren(...(found.length ? found.map((item, i) => h('li', {
        id: listId + '-' + i, role: 'option', 'aria-selected': String(i === active),
        onmousedown: e => e.preventDefault(), onclick: () => choose(item, true)
      }, h('span', {}, text(item)), h('span', { class: 'num' }, detail(item)))) : [h('li', { class: 'none' }, empty)]));
      if (!found.length) return;
      input.setAttribute('aria-activedescendant', listId + '-' + active);
      list.children[active].scrollIntoView({ block: 'nearest' });
    }
    function choose(item, byUser) {
      chosen = item;
      input.value = text(item);
      close();
      onChange(item, byUser);
    }
    const f = field({ label, control: input, wrap: h('div', { class: 'combo' }, input, list) });
    return Object.assign(f, {
      item: () => chosen,
      /** اختيار برمجي دون استدعاء onChange */
      set(id) { chosen = items.find(i => i.id === id); input.value = chosen ? text(chosen) : ''; }
    });
  }

  /** نموذج في نافذة. onSubmit(values) يعيد كائن أخطاء {name: رسالة} أو null عند النجاح */
  function formDialog({ title, fields, submitLabel, onSubmit }) {
    const controls = {};
    const roots = fields.map(f => {
      controls[f.name] = field(f);
      return controls[f.name].root;
    });
    const submit = () => {
      const values = {};
      for (const k in controls) values[k] = controls[k].input.value;
      let errors;
      try { errors = onSubmit(values); } catch (e) { toast(e.message, 'error'); return false; }
      for (const k in controls) controls[k].setError(errors && errors[k]);
      if (!errors) return true;
      const first = Object.keys(errors)[0];
      if (controls[first]) controls[first].input.focus();
      return false;
    };
    const form = h('form', { onsubmit: e => {
      e.preventDefault();
      form.closest('dialog').querySelector('[data-action=submit]').click();
    } }, roots, h('button', { type: 'submit', hidden: true }));
    return modal({ title, body: form, actions: [
      { label: submitLabel, kind: 'primary', value: true, id: 'submit', onclick: submit },
      { label: 'إلغاء', value: false, id: 'cancel' }
    ] });
  }

  /* ---------- الجداول ---------- */
  /** columns: [{title, cell(row), cls}] — على الجوال يتحول كل صف إلى بطاقة بعناوين */
  function table(columns, rows, empty, pageSize) {
    if (!rows.length) return empty;
    const body = h('tbody');
    const box = h('div', { class: 'table-wrap' }, h('table', {},
      h('thead', {}, h('tr', {}, columns.map(c => h('th', { class: c.cls, scope: 'col' }, c.title)))), body));
    let shown = 0;
    const step = pageSize || 100;
    const more = button('عرض المزيد', addPage, 'more');
    function addPage() {
      rows.slice(shown, shown += step).forEach(r => body.append(h('tr', {},
        columns.map(c => h('td', { class: c.cls, 'data-title': c.title }, c.cell(r))))));
      if (shown < rows.length) box.append(more); else more.remove();
    }
    addPage();
    return box;
  }

  const page = (title, actions, ...content) => h('section', { class: 'page' },
    h('header', { class: 'page-head' }, h('h1', { tabindex: '-1' }, title), h('div', { class: 'actions' }, actions)), content);

  /** title: نص، أو [أيقونة، عنوان، شرح اختياري] */
  function panel(title, ...content) {
    const [name, text, note] = Array.isArray(title) ? title : [null, title];
    return h('section', { class: 'panel' }, h('header', { class: 'panel-head' }, name && icon(name),
      h('div', {}, h('h2', {}, text), note && h('p', { class: 'hint' }, note))), content);
  }

  /** items: [[عنوان، قيمة، أيقونة]] */
  const stats = items => h('dl', { class: 'stats' }, items.map(([label, value, name]) =>
    h('div', {}, icon(name), h('dt', {}, label), h('dd', { class: 'num' }, value))));

  App.ui = { h, svg, ltr, icon, swatch,iconButton, segmented, emptyState, searchBox, button, toast, attempt, modal, confirm, field, stepper, combobox, formDialog, table, page, panel, stats };
})(window.App);
