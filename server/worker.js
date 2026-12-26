/* المزامنة مع السيرفر ملغاة: لا يُقرأ منه شيء ولا يُكتب.
   الصنف ShopData باقٍ لأن Cloudflare يرفض النشر إذا حُذف وفيه بيانات محفوظة. */
import { DurableObject } from 'cloudflare:workers';

export class ShopData extends DurableObject {}

export default {
  fetch: () => new Response('Not found', { status: 404 })
};
