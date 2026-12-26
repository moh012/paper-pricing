/* سيرفر البيانات على Cloudflare: نسخة واحدة يتزامن معها كل جهاز. الصفحات نفسها تُقدَّم كملفات ثابتة.
   GET  /api/data     البيانات، أو 204 إن كانت X-Base هي النسخة الحالية، أو 404 إن لم تُحفظ بيانات بعد
   POST /api/data     يحفظ إن كانت X-Base هي النسخة الحالية، وإلا 409 (سبقه جهاز آخر)
   GET  /api/backups  أيام النسخ التلقائية، ومع ?day=2026-01-31 تنزيل نسخة ذلك اليوم */
import { DurableObject } from 'cloudflare:workers';

const APP_ID = 'paper-pricing-barcode';
const MAX_BYTES = 20 * 1024 * 1024, CHUNK = 1024 * 1024, KEEP_DAYS = 30;
const reply = (status, body, headers) => new Response(body == null ? null : typeof body === 'string' || body instanceof Uint8Array ? body : JSON.stringify(body),
  { status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...headers } });

export class ShopData extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    this.sql.exec('CREATE TABLE IF NOT EXISTS docs (name TEXT PRIMARY KEY, rev TEXT NOT NULL)');
    this.sql.exec('CREATE TABLE IF NOT EXISTS chunks (name TEXT, i INTEGER, bytes BLOB, PRIMARY KEY (name, i))');
  }

  rev(name) { const row = this.sql.exec('SELECT rev FROM docs WHERE name = ?', name).toArray()[0]; return row ? row.rev : 'none'; }

  load(name) {
    const parts = this.sql.exec('SELECT bytes FROM chunks WHERE name = ? ORDER BY i', name).toArray().map(r => new Uint8Array(r.bytes));
    const all = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
    let at = 0;
    for (const p of parts) { all.set(p, at); at += p.length; }
    return all;
  }

  /** نسخة تلقائية من بيانات ما قبل أول تعديل في اليوم (بتوقيت السعودية واليمن)، لآخر 30 يوم عمل */
  keepDaily() {
    const day = 'day:' + new Date(Date.now() + 3 * 36e5).toISOString().slice(0, 10);
    if (this.rev('data') === 'none' || this.rev(day) !== 'none') return;
    this.sql.exec("INSERT INTO chunks SELECT ?, i, bytes FROM chunks WHERE name = 'data'", day);
    this.sql.exec("INSERT INTO docs SELECT ?, rev FROM docs WHERE name = 'data'", day);
    for (const { name } of this.sql.exec("SELECT name FROM docs WHERE name LIKE 'day:%' ORDER BY name DESC LIMIT -1 OFFSET ?", KEEP_DAYS).toArray()) {
      this.sql.exec('DELETE FROM chunks WHERE name = ?', name);
      this.sql.exec('DELETE FROM docs WHERE name = ?', name);
    }
  }

  async save(request) {
    const body = await request.arrayBuffer();
    if (body.byteLength > MAX_BYTES) return reply(413, { error: 'البيانات أكبر من الحد المسموح.' });
    try {
      const file = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(body));
      if (file.app !== APP_ID || !['products', 'services', 'transactions'].every(k => Array.isArray(file.data[k]))) throw 0;
    } catch (e) { return reply(400, { error: 'بيانات غير صالحة.' }); }
    // من هنا بلا انتظار: لا يدخل طلب آخر بين المقارنة والحفظ
    const current = this.rev('data');
    if (request.headers.get('X-Base') !== current) return reply(409, {}, { 'X-Rev': current });
    const next = crypto.randomUUID();
    this.ctx.storage.transactionSync(() => {
      this.keepDaily();
      this.sql.exec("DELETE FROM chunks WHERE name = 'data'");
      for (let i = 0; i * CHUNK < body.byteLength; i++) this.sql.exec("INSERT INTO chunks VALUES ('data', ?, ?)", i, body.slice(i * CHUNK, (i + 1) * CHUNK));
      this.sql.exec("INSERT OR REPLACE INTO docs VALUES ('data', ?)", next);
    });
    return reply(200, {}, { 'X-Rev': next });
  }

  async fetch(request) {
    const { pathname, searchParams } = new URL(request.url), get = request.method === 'GET';
    if (pathname === '/api/data' && request.method === 'POST') return this.save(request);
    if (pathname === '/api/data' && get) {
      const rev = this.rev('data');
      if (rev === 'none') return reply(404, {}, { 'X-Rev': rev });
      return request.headers.get('X-Base') === rev ? reply(204, null, { 'X-Rev': rev }) : reply(200, this.load('data'), { 'X-Rev': rev });
    }
    if (pathname === '/api/backups' && get) {
      const day = searchParams.get('day');
      if (!day) return reply(200, this.sql.exec("SELECT name FROM docs WHERE name LIKE 'day:%' ORDER BY name DESC").toArray().map(r => r.name.slice(4)));
      if (this.rev('day:' + day) !== 'none') return reply(200, this.load('day:' + day));
    }
    return reply(404, { error: 'غير موجود.' }, { 'X-Rev': 'unknown' });
  }
}

export default {
  async fetch(request, env) {
    if (!new URL(request.url).pathname.startsWith('/api/')) return new Response('Not found', { status: 404 });
    // نسخة start.bat تفتح من القرص، ومصدرها null
    const cors = request.headers.get('Origin') === 'null' ? { 'Access-Control-Allow-Origin': 'null', 'Access-Control-Allow-Headers': 'Content-Type, X-Base',
      'Access-Control-Expose-Headers': 'X-Rev', 'Access-Control-Max-Age': '86400' } : {};
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
    const res = await env.SHOP.get(env.SHOP.idFromName('shop')).fetch(request);
    const out = new Response(res.body, res);
    for (const k in cors) out.headers.set(k, cors[k]);
    return out;
  }
};
