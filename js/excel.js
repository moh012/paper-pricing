/* قراءة وكتابة ملفات Excel (‏.xlsx) بلا مكتبات خارجية، فتعمل بلا إنترنت.
   ملف xlsx أرشيف ZIP يضم ملفات XML. لا علاقة لهذه الوحدة بالمنتجات. */
(function (App) {
  'use strict';
  const XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
  const MAIN = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
  const RELS = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
  const PACKAGE = 'http://schemas.openxmlformats.org/package/2006/';
  const MAX_BYTES = 10 * 1024 * 1024;

  /* ---------- ZIP ---------- */
  const CRC = Array.from({ length: 256 }, (_, n) => {
    for (let k = 0; k < 8; k++) n = n & 1 ? 0xEDB88320 ^ (n >>> 1) : n >>> 1;
    return n >>> 0;
  });
  function crc32(bytes) {
    let c = 0xFFFFFFFF;
    for (const b of bytes) c = CRC[(c ^ b) & 255] ^ (c >>> 8);
    return (c ^ 0xFFFFFFFF) >>> 0;
  }

  /** files: {المسار: نص}. يعيد أجزاء الأرشيف بلا ضغط */
  function zip(files) {
    const enc = new TextEncoder(), parts = [], central = [];
    let offset = 0, centralSize = 0;
    const record = (size, write) => { const v = new DataView(new ArrayBuffer(size)); write(v); return new Uint8Array(v.buffer); };
    for (const [path, text] of Object.entries(files)) {
      const name = enc.encode(path), data = enc.encode(text), crc = crc32(data);
      const common = (v, at) => { // الحقول المشتركة بين الترويسة المحلية والفهرس
        v.setUint16(at, 20, true); v.setUint16(at + 2, 0x0800, true); v.setUint16(at + 8, 0x21, true);
        v.setUint32(at + 10, crc, true); v.setUint32(at + 14, data.length, true); v.setUint32(at + 18, data.length, true);
        v.setUint16(at + 22, name.length, true);
      };
      parts.push(record(30, v => { v.setUint32(0, 0x04034b50, true); common(v, 4); }), name, data);
      const start = offset;
      central.push(record(46, v => { v.setUint32(0, 0x02014b50, true); v.setUint16(4, 20, true); common(v, 6); v.setUint32(42, start, true); }), name);
      offset += 30 + name.length + data.length;
      centralSize += 46 + name.length;
    }
    const count = Object.keys(files).length;
    return parts.concat(central, record(22, v => {
      v.setUint32(0, 0x06054b50, true); v.setUint16(8, count, true); v.setUint16(10, count, true);
      v.setUint32(12, centralSize, true); v.setUint32(16, offset, true);
    }));
  }

  /** يعيد دالة تقرأ ملفًا من الأرشيف كنص، أو null إن لم يوجد */
  function unzip(buffer) {
    const v = new DataView(buffer), entries = new Map();
    let end = buffer.byteLength - 22;
    while (end >= 0 && v.getUint32(end, true) !== 0x06054b50) end--;
    if (end < 0) throw new Error('zip');
    let at = v.getUint32(end + 16, true);
    for (let i = v.getUint16(end + 10, true); i > 0; i--) {
      if (v.getUint32(at, true) !== 0x02014b50) throw new Error('zip');
      const nameLength = v.getUint16(at + 28, true);
      entries.set(new TextDecoder().decode(new Uint8Array(buffer, at + 46, nameLength)),
        { method: v.getUint16(at + 10, true), size: v.getUint32(at + 20, true), start: v.getUint32(at + 42, true) });
      at += 46 + nameLength + v.getUint16(at + 30, true) + v.getUint16(at + 32, true);
    }
    return async path => {
      const e = entries.get(path);
      if (!e) return null;
      const from = e.start + 30 + v.getUint16(e.start + 26, true) + v.getUint16(e.start + 28, true);
      const raw = new Blob([new Uint8Array(buffer, from, e.size)]);
      if (e.method === 0) return raw.text();
      if (e.method !== 8) throw new Error('zip');
      return new Response(raw.stream().pipeThrough(new DecompressionStream('deflate-raw'))).text();
    };
  }

  /* ---------- الكتابة ---------- */
  const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const letter = i => String.fromCharCode(65 + i); // حتى 26 عمودًا

  /** columns: [{title, width, format?: 'money'|'code'|'date'|'unit'}]، rows: صفوف من نصوص أو أعداد أو null */
  function write(sheetName, columns, rows) {
    const strings = new Map();
    const shared = s => { if (!strings.has(s)) strings.set(s, strings.size); return strings.get(s); };
    const styles = { money: 1, code: 2, date: 4, unit: 5 };
    const cell = (value, c, r) => {
      const at = ' r="' + letter(c) + r + '" s="' + (r > 1 && styles[columns[c].format] || 3) + '"';
      if (value == null || value === '') return '<c' + at + '/>';
      return typeof value === 'number' ? '<c' + at + '><v>' + value + '</v></c>' : '<c' + at + ' t="s"><v>' + shared(value) + '</v></c>';
    };
    const line = (values, r) => '<row r="' + r + '">' + values.map((x, c) => cell(x, c, r)).join('') + '</row>';
    const sheetData = [columns.map(c => c.title)].concat(rows).map((x, i) => line(x, i + 1)).join('');
    const ref = 'A1:' + letter(columns.length - 1) + Math.max(2, rows.length + 1); // الجدول يلزمه صف بيانات واحد على الأقل
    const rel = (id, type, target) => '<Relationship Id="' + id + '" Type="' + RELS + '/' + type + '" Target="' + target + '"/>';
    const rels = (...list) => XML + '<Relationships xmlns="' + PACKAGE + 'relationships">' + list.join('') + '</Relationships>';
    const part = (path, type) => '<Override PartName="/' + path + '" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.' + type + '+xml"/>';
    const align = '<alignment horizontal="center" vertical="center"/>';
    const xf = id => '<xf numFmtId="' + id + '" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1" applyAlignment="1">' + align + '</xf>';

    const files = {
      '[Content_Types].xml': XML + '<Types xmlns="' + PACKAGE + 'content-types">' +
        '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>' +
        part('xl/workbook.xml', 'sheet.main') + part('xl/worksheets/sheet1.xml', 'worksheet') + part('xl/tables/table1.xml', 'table') +
        part('xl/styles.xml', 'styles') + part('xl/sharedStrings.xml', 'sharedStrings') + '</Types>',
      '_rels/.rels': rels(rel('rId1', 'officeDocument', 'xl/workbook.xml')),
      'xl/workbook.xml': XML + '<workbook xmlns="' + MAIN + '" xmlns:r="' + RELS + '"><sheets><sheet name="' + esc(sheetName) + '" sheetId="1" r:id="rId1"/></sheets></workbook>',
      'xl/_rels/workbook.xml.rels': rels(rel('rId1', 'worksheet', 'worksheets/sheet1.xml'), rel('rId2', 'styles', 'styles.xml'), rel('rId3', 'sharedStrings', 'sharedStrings.xml')),
      'xl/worksheets/sheet1.xml': XML + '<worksheet xmlns="' + MAIN + '" xmlns:r="' + RELS + '"><sheetViews><sheetView rightToLeft="1" workbookViewId="0">' +
        '<pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><cols>' +
        columns.map((c, i) => '<col min="' + (i + 1) + '" max="' + (i + 1) + '" width="' + c.width + '" customWidth="1"/>').join('') +
        '</cols><sheetData>' + sheetData + '</sheetData><tableParts count="1"><tablePart r:id="rId1"/></tableParts></worksheet>',
      'xl/worksheets/_rels/sheet1.xml.rels': rels(rel('rId1', 'table', '../tables/table1.xml')),
      'xl/tables/table1.xml': XML + '<table xmlns="' + MAIN + '" id="1" name="Table1" displayName="Table1" ref="' + ref + '"><autoFilter ref="' + ref + '"/>' +
        '<tableColumns count="' + columns.length + '">' + columns.map((c, i) => '<tableColumn id="' + (i + 1) + '" name="' + esc(c.title) + '"/>').join('') +
        '</tableColumns><tableStyleInfo name="TableStyleMedium2" showRowStripes="1"/></table>',
      'xl/styles.xml': XML + '<styleSheet xmlns="' + MAIN + '"><numFmts count="3"><numFmt numFmtId="164" formatCode="00000"/>' +
        '<numFmt numFmtId="165" formatCode="yyyy\\-mm\\-dd\\ hh:mm"/><numFmt numFmtId="166" formatCode="0.00##"/></numFmts>' +
        '<fonts count="1"><font><sz val="11"/><name val="Arial"/></font></fonts>' +
        '<fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills>' +
        '<borders count="1"><border/></borders><cellStyleXfs count="1"><xf/></cellStyleXfs>' +
        '<cellXfs count="6"><xf xfId="0"/>' + xf(2) + xf(164) + xf(0) + xf(165) + xf(166) + '</cellXfs></styleSheet>',
      'xl/sharedStrings.xml': XML + '<sst xmlns="' + MAIN + '">' + [...strings.keys()].map(s => '<si><t xml:space="preserve">' + esc(s) + '</t></si>').join('') + '</sst>'
    };
    return new Blob(zip(files), { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
  }

  /* ---------- القراءة ---------- */
  function xml(text) {
    const doc = new DOMParser().parseFromString(text, 'application/xml');
    if (doc.getElementsByTagName('parsererror').length) throw new Error('xml');
    return doc;
  }
  const tags = (node, name) => [...node.getElementsByTagNameNS('*', name)];
  /** نص الخلية، دون الشروح الصوتية التي يضيفها Excel لبعض اللغات */
  const textOf = node => tags(node, 't').filter(t => t.parentNode.localName !== 'rPh').map(t => t.textContent).join('');
  const columnIndex = ref => [...ref.replace(/\d+$/, '')].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0) - 1;

  function readSheet(doc, strings) {
    const rows = [];
    let r = 0;
    for (const row of tags(doc, 'row')) {
      r = Number(row.getAttribute('r')) || r + 1;
      const cells = [];
      let c = -1;
      for (const el of tags(row, 'c')) {
        c = el.getAttribute('r') ? columnIndex(el.getAttribute('r')) : c + 1;
        const type = el.getAttribute('t') || 'n', v = tags(el, 'v')[0], raw = v ? v.textContent : '';
        cells[c] = type === 'inlineStr' ? textOf(el) : type === 's' ? strings[Number(raw)] || ''
          : type === 'n' && raw !== '' ? Number(raw) : raw;
      }
      rows.push({ row: r, cells });
    }
    return rows;
  }

  /** يعيد أوراق الملف بترتيبها: [[{row, cells}]]. الأعداد تبقى أعدادًا. يرمي خطأ واضحًا إن تعذرت القراءة */
  async function read(file) {
    if (file.size > MAX_BYTES) throw new Error('الملف أكبر من 10 ميجابايت.');
    try {
      const open = unzip(await file.arrayBuffer());
      const targets = new Map(tags(xml(await open('xl/_rels/workbook.xml.rels')), 'Relationship').map(x => [x.getAttribute('Id'), x]));
      const path = x => { const t = x.getAttribute('Target'); return t.startsWith('/') ? t.slice(1) : 'xl/' + t; };
      const shared = [...targets.values()].find(x => x.getAttribute('Type').endsWith('/sharedStrings'));
      const strings = shared ? tags(xml(await open(path(shared))), 'si').map(textOf) : [];
      const sheets = [];
      for (const s of tags(xml(await open('xl/workbook.xml')), 'sheet')) {
        const id = [...s.attributes].find(a => a.localName === 'id' && a.prefix);
        const target = id && targets.get(id.value);
        if (target && target.getAttribute('Type').endsWith('/worksheet')) sheets.push(readSheet(xml(await open(path(target))), strings));
      }
      return sheets;
    } catch (e) {
      throw new Error('تعذرت قراءة الملف. افتحه في Excel واحفظه بصيغة ‎.xlsx بلا كلمة مرور ثم أعد المحاولة.');
    }
  }

  /** يجد صف العناوين في أول ورقة تحتويه، ويعيد الصفوف بعده بأسماء الحقول. العمود الغائب لا يظهر في السجل.
      headers: {الحقل: [العناوين المقبولة]} */
  function records(sheets, headers, required, missing) {
    const U = App.util;
    for (const rows of sheets) {
      for (let i = 0; i < Math.min(rows.length, 20); i++) {
        const titles = Array.from(rows[i].cells, x => U.searchKey(x)), at = {};
        for (const f in headers) {
          const c = titles.findIndex(t => headers[f].some(name => U.searchKey(name) === t));
          if (c >= 0) at[f] = c;
        }
        if (required.some(f => !(f in at))) continue;
        return rows.slice(i + 1).map(({ row, cells }) => {
          const r = { row };
          for (const f in at) r[f] = typeof cells[at[f]] === 'number' ? cells[at[f]] : U.cleanText(cells[at[f]], 5000);
          return r;
        }).filter(r => Object.keys(at).some(f => r[f] !== ''));
      }
    }
    throw new Error(missing);
  }

  /** التاريخ في Excel: عدد الأيام بالتوقيت المحلي منذ 1899-12-30 */
  const fromDate = iso => { const d = new Date(iso); return (d.getTime() - d.getTimezoneOffset() * 6e4) / 864e5 + 25569; };
  function toDate(serial) {
    const u = new Date(Math.round((serial - 25569) * 864e5));
    return new Date(u.getUTCFullYear(), u.getUTCMonth(), u.getUTCDate(), u.getUTCHours(), u.getUTCMinutes(), u.getUTCSeconds(), u.getUTCMilliseconds());
  }

  App.excel = { write, read, records, fromDate, toDate };
})(window.App);
