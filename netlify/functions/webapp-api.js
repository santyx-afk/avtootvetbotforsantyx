const {
  getAdminClient,
  request,
  upsertUser,
  fetchSettings,
  createCartItem,
  listCartItems,
  updateCartItemQuantity,
  removeCartItem,
  clearCart,
  validatePromoCode,
  getUserBalance,
  createCheckoutOrder,
  setUserAwaitingReceipt,
  getOrderById,
  getOrderItems,
  fetchPlan,
  createAuditLog,
  toQuery,
  createOrder,
  isUniqueViolation,
  generateUniquePrice,
  expireOrder,
  createLead,
  stampUserSource,
  fetchBundleItemsForPlans,
  fetchAllRows,
} = require('../../shared/db');
const { summarizePublicCounts, publicStats } = require('../../shared/public-stats');
const { normalizeSourceSlug } = require('../../shared/source');
const {
  processApprovedOrderDelivery,
  resolveAutoAccount,
  resolveLicenseKey,
} = require('../../shared/delivery-service');
const { authenticate, signJwt } = require('../../shared/webapp-auth');
const { verifyWebLoginCode } = require('../../shared/web-auth-service');
const rateLimit = require('../../shared/rate-limit');
const { sendMessage } = require('../../shared/telegram');
const { escapeHtml } = require('../../shared/messages');
const { notifyNewOrder, userLink, adminChatIds } = require('../../shared/admin-notify');

const PAYMENT_WARN_SUPPORT = (process.env.SUPPORT_USERNAME || '@santyx').replace(/^@?/, '@');

function cardNumber(settings) {
  return settings?.seller_card_number || process.env.PAYMENT_CARD_NUMBER || '';
}

// To'lov kutish vaqti (daqiqa): Sozlamalar → env → 10. 1 dan 180 gacha.
function paymentTimeoutMinutes(settings) {
  const fromSettings = Number(settings?.payment_timeout_minutes);
  const value = fromSettings > 0 ? fromSettings : Number(process.env.WEBAPP_CHECKOUT_MINUTES || 10);
  return Math.min(180, Math.max(1, Math.round(value || 10)));
}

// Buyurtma/to'ldirish yaratishga chastota chegarasi. Bitta skript minutlab
// yuzlab buyurtma ochib (har biri adminга xabar + unique_price band qiladi)
// tizimni ko'mib tashlamasin. Kalit — telegram_id (autentifikatsiyalangan).
// fail-open: baza javob bermasa halol xaridorni bloklamaymiz.
async function orderRateLimit(supabase, telegramId) {
  return rateLimit.hit(supabase, {
    scope: 'order_create',
    key: String(telegramId),
    limit: Number(process.env.ORDER_RATE_LIMIT || 15),
    windowSeconds: Number(process.env.ORDER_RATE_WINDOW || 600),
    blockSeconds: Number(process.env.ORDER_RATE_BLOCK || 300),
    failClosed: false,
  });
}


// Kredensial ko'rsatiladigan yetkazish turlari ("Mening akkauntlarim").
const REVEALABLE_TYPES = new Set(['auto_account', 'license_key', 'instruction_only']);

// Buyurtmaga yetkazilgan kredensiallar (deshifrlangan). Chaqiruvchi buyurtma
// egasini OLDIN tekshiradi; bu yerda ham inventar faqat shu buyurtma VA shu
// egasiga biriktirilgani bo'yicha olinadi (ikki qavat himoya).
//
// Manba — inventory_items.assigned_order_id: zaxiradan olishda (claim RPC)
// aynan shu to'ldiriladi. Ilgari order_items.inventory_item_id ishlatilardi,
// lekin uni hech qaysi kod to'ldirmaydi — shuning uchun to'lovdan keyingi
// ekranda login/parol umuman chiqmasdi.
async function collectDeliveries(supabase, order) {
  const [items, invRes] = await Promise.all([
    getOrderItems(supabase, order.id).catch(() => []),
    request(supabase, 'inventory_items', {
      query: toQuery({
        select: '*',
        assigned_order_id: `eq.${order.id}`,
        assigned_user_telegram_id: `eq.${order.user_telegram_id}`,
        status: 'in.(sold,delivered)',
        order: 'sold_at.asc.nullslast,id.asc',
      }),
    }).catch(() => ({ data: [] })),
  ]);
  const lines = items.length
    ? items.map((it) => it.plan)
    : [await fetchPlan(supabase, order.plan_id).catch(() => null)];
  const inventory = invRes.data || [];
  const used = new Set();
  const out = [];
  for (const plan of lines) {
    const dtype = plan?.delivery_type || 'manual';
    let credential = null;
    if (dtype === 'auto_account' || dtype === 'license_key') {
      const inv = inventory.find((x) => !used.has(x.id) && String(x.plan_id) === String(plan.id));
      if (inv) {
        used.add(inv.id);
        if (dtype === 'auto_account') {
          const { login, password } = resolveAutoAccount(inv);
          if (login || password) credential = { type: 'account', login, password };
        } else {
          const key = resolveLicenseKey(inv);
          if (key) credential = { type: 'key', key, instructions: plan.deliveryInstructions || '' };
        }
      }
    } else if (dtype === 'instruction_only') {
      credential = { type: 'instruction', text: plan?.deliveryInstructions || '' };
    }
    out.push({ plan_name: plan?.name || '', delivery_type: dtype, credential });
  }
  return out;
}

const isDeliveredOrder = (order) => order.delivery_status === 'delivered' || order.status === 'completed';

// Mini App (React) uchun asosiy API.
// Har bir so'rov Telegram initData (X-Telegram-Init-Data header) bilan tasdiqlanadi.

function json(statusCode, body, extraHeaders = {}) {
  return {
    statusCode,
    headers: { 'Content-Type': 'application/json', ...extraHeaders },
    body: JSON.stringify(body),
  };
}

// Telefon raqamni tozalaydi va oddiy tekshiruvdan o'tkazadi.
function sanitizePhone(raw) {
  if (!raw) return null;
  const digits = String(raw).replace(/\D/g, '');
  if (digits.length < 7 || digits.length > 15) return null;
  return `+${digits}`;
}

function extractPhoneFromRaw(raw) {
  if (!raw || typeof raw !== 'object') return null;
  return (
    raw?.responseUnsafe?.contact?.contact?.phone_number ||
    raw?.response?.contact?.phone_number ||
    raw?.contact?.phone_number ||
    null
  );
}

// Bitta plan qatorini frontend uchun mahsulot obyektiga aylantiradi.
// Teglar bazada jsonb massiv yoki vergul bilan ajratilgan matn bo'lishi mumkin —
// ikkalasini ham massivga keltiramiz (qidiruv teglar bo'yicha ham ishlaydi).
function normalizeTags(value) {
  if (Array.isArray(value)) return value.map((t) => String(t).trim()).filter(Boolean);
  return String(value || '')
    .split(',')
    .map((t) => t.trim())
    .filter(Boolean);
}

function productShape(row, { stock, inStock, rating, bundleItems = [] }) {
  return {
    id: row.id,
    category_id: row.category_id,
    name: row.name,
    description: row.description || '',
    tags: normalizeTags(row.tags),
    price: Number(row.price || 0),
    old_price: row.old_price != null ? Number(row.old_price) : null,
    currency: row.currency || 'UZS',
    duration: row.duration || '',
    image_url: row.image_url || null,
    is_popular: Boolean(row.is_popular),
    delivery_type: row.delivery_type || 'manual',
    // To'plam (bundle): mijoz nima kirganini KO'RISHI kerak, aks holda
    // "CapCut Pro + Canva Pro" nomidan tashqari hech qanday kafolat yo'q.
    is_bundle: Boolean(row.is_bundle),
    bundle_items: bundleItems,
    stock,
    in_stock: inStock,
    rating,
  };
}

// Sharhlar ro'yxatidan {plan_id: {avg, count}} xaritasini quradi.
function aggregateRatings(reviews) {
  const map = {};
  for (const r of reviews) {
    const m = map[r.plan_id] || (map[r.plan_id] = { sum: 0, count: 0 });
    m.sum += Number(r.rating || 0);
    m.count += 1;
  }
  const out = {};
  for (const [id, m] of Object.entries(map)) {
    out[id] = { avg: m.count ? Math.round((m.sum / m.count) * 10) / 10 : 0, count: m.count };
  }
  return out;
}

// Mijozga ZAXIRA HOLATI ko'rsatilmaydi. Egasi so'ragan: avto-akkaunt obuna
// zaxirada qolmasa ham "mavjud emas / tugagan" chiqmasin — mijoz obuna
// tugaganini ko'rmasin va bemalol sotib olsin. To'lovdan keyin akkaunt bo'lmasa
// admin qo'lda ulaydi (admin alohida ogohlantiriladi). Shuning uchun katalog/
// mahsulot/wishlist hamma joyda stock=null (son yashirin), in_stock=true.
// Eslatma: haqiqiy zaxira baribir DB darajasida (claim_inventory_item) tekshiriladi,
// bu faqat KO'RSATISHGA taalluqli — ortiqcha sotishga olib kelmaydi.
const CUSTOMER_STOCK = { stock: null, inStock: true };

function reviewShape(row) {
  return {
    id: row.id,
    rating: Number(row.rating || 0),
    text: row.text || '',
    admin_reply: row.admin_reply || null,
    user_name: row.user_name || null,
    created_at: row.created_at,
  };
}

// Foydalanuvchining muddati o'tgan tugallanmagan to'lovlarini "expired" ga o'tkazadi.
// Mini App har ochilganda (init) chaqiriladi — shunda "Kutilmoqda" holatda
// osilib qolgan buyurtma tarixda "Rad etilgan" bo'lib ko'rinadi.
async function expireStalePendingOrders(supabase, telegramId) {
  try {
    const now = new Date().toISOString();
    const { data } = await request(supabase, 'orders', {
      query: `select=*&user_telegram_id=eq.${telegramId}&status=in.(waiting_payment,pending_payment)&expires_at=lt.${encodeURIComponent(now)}`,
    });
    for (const order of data || []) {
      await expireOrder(supabase, order).catch((e) => console.warn('expireOrder warn:', e?.message));
    }
  } catch (e) {
    console.warn('expireStalePendingOrders warn:', e?.message);
  }
}

// Buyurtma holatini foydalanuvchi uchun 3 toifaga keltiradi.
function statusCategory(s) {
  if (['completed', 'approved'].includes(s)) return 'confirmed';
  if (['cancelled', 'rejected', 'expired', 'failed'].includes(s)) return 'cancelled';
  return 'waiting';
}

// Brauzer (Landing page) uchun auth TALAB QILMAYDIGAN katalog.
// Faqat faol mahsulotlar; foydalanuvchiga xos ma'lumot (wishlist/savat) YO'Q.
async function handlePublicCatalog(supabase) {
  const [categoriesRes, plansRes, reviewsRes] = await Promise.all([
    request(supabase, 'categories', {
      query: 'select=id,name,button_label,sort_order&is_active=eq.true&order=sort_order.asc,created_at.asc',
    }).catch(() => ({ data: [] })),
    request(supabase, 'plans', {
      query: 'select=*&is_active=eq.true&order=sort_order.asc,created_at.asc',
    }),
    request(supabase, 'reviews', { query: 'select=plan_id,rating&is_hidden=eq.false&status=neq.rejected' })
      .catch(() => request(supabase, 'reviews', { query: 'select=plan_id,rating&is_hidden=eq.false' }).catch(() => ({ data: [] }))),
  ]);

  const plans = plansRes.data || [];
  const ratingMap = aggregateRatings(reviewsRes.data || []);

  const parentIds = new Set(plans.map((p) => p.parent_plan_id).filter(Boolean));
  const visible = plans.filter((p) => !parentIds.has(p.id));
  // To'plamlar tarkibi — bittada (har bir to'plam uchun alohida so'rov emas).
  const bundleMap = await fetchBundleItemsForPlans(
    supabase,
    visible.filter((p) => p.is_bundle).map((p) => p.id),
  );
  const products = visible.map((p) =>
    productShape(p, {
      ...CUSTOMER_STOCK,
      rating: ratingMap[p.id] || { avg: 0, count: 0 },
      bundleItems: (bundleMap.get(p.id) || []).map((b) => ({
        name: b.plan?.name || '',
        duration: b.plan?.duration || '',
        quantity: b.quantity,
        price: Number(b.plan?.price || 0),
      })),
    }),
  );

  return json(200, {
    ok: true,
    categories: (categoriesRes.data || []).map((c) => ({ id: c.id, name: c.button_label || c.name, sort_order: c.sort_order })),
    products,
  });
}

// Sharh matnlarini bosh sahifada ko'rsatish uchun tozalaydi.
// Ism qisqartiriladi ("Jasur A."): to'liq ism + sharh birgalikda odamni
// tanitib qo'yishi mumkin, bu esa ochiq sahifada keraksiz.
function shortenName(name) {
  const parts = String(name || '').trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return 'Mijoz';
  if (parts.length === 1) return parts[0].slice(0, 20);
  return `${parts[0].slice(0, 20)} ${parts[1][0].toUpperCase()}.`;
}

const TESTIMONIAL_MIN_LEN = 25; // "zo'r", "rahmat" kabi sharhlar isbot bo'lmaydi
const TESTIMONIAL_LIMIT = 6;

// Landing har ochilganda butun buyurtmalar ro'yxatini sahifalab o'qimaslik
// uchun natija funksiya nusxasida 10 daqiqa saqlanadi (raqam pastga
// yaxlitlanadi, shuning uchun bir necha daqiqalik kechikish sezilmaydi).
const PUBLIC_COUNTS_TTL_MS = 10 * 60 * 1000;
let publicCountsCache = null;

async function fetchPublicCounts(supabase) {
  if (publicCountsCache && Date.now() - publicCountsCache.at < PUBLIC_COUNTS_TTL_MS) {
    return publicCountsCache.value;
  }
  const rows = await fetchAllRows(
    supabase,
    'orders',
    'select=id,user_telegram_id,order_type,status,delivery_status&or=(status.eq.completed,delivery_status.eq.delivered)&order=id.asc',
  );
  const value = summarizePublicCounts(rows);
  publicCountsCache = { at: Date.now(), value };
  return value;
}

async function handlePublicStats(supabase) {
  const [counts, reviewsRes, settings] = await Promise.all([
    // Bot xaridorlari va yetkazilgan obunalar (shared/public-stats.js).
    fetchPublicCounts(supabase).catch(() => ({ buyers: 0, delivered: 0 })),
    request(supabase, 'reviews', {
      query: toQuery({
        select: 'rating,text,user_name,created_at,plans(name)',
        is_hidden: 'eq.false',
        order: 'created_at.desc',
        limit: 200,
      }),
    }).catch(() => ({ data: [] })),
    // Referal shartlari va mijozlar bazaviy soni (public_customers_base).
    // Referal ochiq ma'lumot: bot ham har kimga xuddi shu raqamlarni aytadi.
    fetchSettings(supabase).catch(() => null),
  ]);

  // Mijozlar = admin'dagi bazaviy son (botdan tashqari sotuvlar) + bot xaridorlari.
  const shown = publicStats(counts, settings);
  const reviews = reviewsRes.data || [];
  const ratingSum = reviews.reduce((sum, r) => sum + Number(r.rating || 0), 0);
  const testimonials = reviews
    .filter((r) => Number(r.rating || 0) >= 4 && String(r.text || '').trim().length >= TESTIMONIAL_MIN_LEN)
    .slice(0, TESTIMONIAL_LIMIT)
    .map((r) => ({
      rating: Number(r.rating || 0),
      text: String(r.text).trim().slice(0, 400),
      author: shortenName(r.user_name),
      product: r.plans?.name || '',
      created_at: r.created_at,
    }));

  return json(200, {
    ok: true,
    stats: {
      customers: shown.customers,
      delivered: shown.delivered,
      reviews_count: reviews.length,
      rating_avg: reviews.length ? Math.round((ratingSum / reviews.length) * 10) / 10 : null,
      testimonials,
      referral: {
        percent: Number(settings?.referral_percent || 0),
        fixed_bonus: Math.round(Number(settings?.referral_fixed_bonus || 0)),
      },
    },
  });
}

exports.handler = async (event) => {
  if (event.httpMethod !== 'POST') return json(405, { ok: false, error: 'method_not_allowed' });

  let body;
  try {
    body = JSON.parse(event.body || '{}');
  } catch {
    return json(400, { ok: false, error: 'invalid_json' });
  }

  const supabase = getAdminClient();

  // ---- Public amallar (auth talab qilinmaydi — brauzer Landing/login uchun) ----
  if (body.action === 'public-catalog') {
    try {
      return await handlePublicCatalog(supabase);
    } catch (error) {
      console.error('public-catalog error', error);
      return json(500, { ok: false, error: 'server_error' });
    }
  }
  // Bosh sahifadagi ijtimoiy isbot: HAQIQIY raqamlar.
  //
  // Nima uchun bazadan: "1000+ mijoz" ni kodga yozib qo'yish mumkin edi, lekin
  // u bir oydan keyin yolg'onga aylanadi (yoki o'sishni ko'rsatmaydi). Bu
  // endpoint sanaydi, UI esa pastga yaxlitlab "1 200+" ko'rinishida chiqaradi —
  // ko'rsatilgan raqam har doim haqiqatdan KICHIK yoki teng bo'ladi.
  //
  // Auth talab qilinmaydi (ochiq landing), shuning uchun faqat AGREGAT
  // qiymatlar va sharh matnlari qaytadi — bironta telegram_id yoki telefon yo'q.
  if (body.action === 'public-stats') {
    try {
      return await handlePublicStats(supabase);
    } catch (error) {
      console.error('public-stats error', error);
      // Statistika chiqmasa landing baribir ishlashi kerak — bo'sh javob.
      return json(200, { ok: true, stats: null });
    }
  }
  if (body.action === 'verify-web-code') {
    // Kod 4 xonali (9 000 variant) — himoya to'liq shu chegaralarda, shuning
    // uchun ikkalasida ham failClosed: baza javob bermasa tekshiruv yopiladi
    // (kod qidiruvi baribir o'sha bazada, demak bunda yo'qotish yo'q).
    const ip = rateLimit.clientIp(event.headers);
    // 1) IP boshiga: 10 daqiqada 5 ta urinish, oshsa 30 daqiqa blok.
    let gate = await rateLimit.hit(supabase, {
      scope: 'web_code',
      key: ip,
      limit: 5,
      windowSeconds: 600,
      blockSeconds: 1800,
      failClosed: true,
    });
    // 2) Umumiy to'siq: hujumchi IP larni aylantirsa per-IP chegara ojiz —
    // barcha IP lar yig'indisi 10 daqiqada 80 tadan oshsa tekshiruv 15
    // daqiqaga to'liq yopiladi. Halol trafik (kuniga o'nlab kirish) bunga
    // yaqinlashmaydi; ataylab yopdirishga urinish esa faqat sayt loginini
    // vaqtincha to'xtatadi — bot orqali xizmat ishlayveradi.
    if (gate.allowed) {
      gate = await rateLimit.hit(supabase, {
        scope: 'web_code_global',
        key: 'all',
        limit: 80,
        windowSeconds: 600,
        blockSeconds: 900,
        failClosed: true,
      });
    }
    if (!gate.allowed) {
      return json(
        429,
        { ok: false, error: 'too_many_attempts', retry_after: gate.retryAfter },
        { 'Retry-After': String(gate.retryAfter) },
      );
    }
    try {
      const result = await verifyWebLoginCode(supabase, body.code);
      if (!result.ok) return json(400, { ok: false, error: result.reason });
      // To'g'ri kod — IP hisoblagichi tozalanadi, halol foydalanuvchi
      // jazolanmasin. Umumiy to'siq ataylab tozalanmaydi: muvaffaqiyatlar
      // taqsimlangan hujum statistikasini o'chirib yubormasligi kerak.
      await rateLimit.reset(supabase, 'web_code', ip);
      const token = signJwt({ telegram_id: result.telegram_id });
      return json(200, { ok: true, token, telegram_id: result.telegram_id });
    } catch (error) {
      console.error('verify-web-code error', error);
      return json(500, { ok: false, error: 'server_error' });
    }
  }
  // Landing lead formasi — auth talab qilinmaydi (tashrifchi login qilmagan).
  // Lead avval bazaga yoziladi, keyin adminlarga bot orqali xabar boradi;
  // baza yozuvi muvaffaqiyatsiz bo'lsa ham xabar ketadi (lead yo'qolmasin).
  if (body.action === 'submit-lead') {
    try {
      // Honeypot: oddiy foydalanuvchi bu maydonni ko'rmaydi va to'ldirmaydi.
      if (body.website) return json(200, { ok: true });

      // Spamga qarshi: bir IP dan soatiga 5 ta so'rov. Har bir lead adminga
      // Telegram xabari yuboradi, shuning uchun chegara kerak.
      const leadGate = await rateLimit.hit(supabase, {
        scope: 'lead',
        key: rateLimit.clientIp(event.headers),
        limit: 5,
        windowSeconds: 3600,
        blockSeconds: 3600,
      });
      if (!leadGate.allowed) {
        return json(
          429,
          { ok: false, error: 'too_many_requests', retry_after: leadGate.retryAfter },
          { 'Retry-After': String(leadGate.retryAfter) },
        );
      }
      const wanted = String(body.wanted || '').trim().slice(0, 300);
      const contact = String(body.contact || '').trim().slice(0, 120);
      const name = String(body.name || '').trim().slice(0, 120);
      if (!wanted || !contact) return json(400, { ok: false, error: 'required' });

      let saved = null;
      try {
        saved = await createLead(supabase, { wanted, contact, name });
      } catch (error) {
        console.error('lead save error', error?.message);
      }

      let notified = false;
      try {
        const settings = await fetchSettings(supabase).catch(() => null);
        const ids = new Set();
        if (settings?.admin_telegram_id) ids.add(String(settings.admin_telegram_id));
        if (process.env.ADMIN_CHAT_ID) ids.add(String(process.env.ADMIN_CHAT_ID));
        if (process.env.ADMIN_TELEGRAM_ID) ids.add(String(process.env.ADMIN_TELEGRAM_ID));
        (process.env.ADMIN_TELEGRAM_IDS || '')
          .split(',')
          .map((item) => item.trim())
          .filter(Boolean)
          .forEach((id) => ids.add(id));
        const text = [
          '📥 <b>Yangi lead!</b> (saytdagi forma)',
          '',
          `🔎 Izlayapti: ${escapeHtml(wanted)}`,
          `📞 Kontakt: ${escapeHtml(contact)}`,
          name ? `👤 Ism: ${escapeHtml(name)}` : null,
          '',
          saved ? 'Admin panel → Leadlar bo\'limida turibdi.' : '⚠️ Bazaga yozilmadi (leads jadvali yo\'q?) — bu xabarni yo\'qotmang!',
        ].filter((line) => line !== null).join('\n');
        const results = await Promise.allSettled([...ids].map((id) => sendMessage(id, text, null)));
        notified = results.some((r) => r.status === 'fulfilled');
      } catch (error) {
        console.warn('lead notify warn', error?.message);
      }

      if (!saved && !notified) return json(500, { ok: false, error: 'server_error' });
      return json(200, { ok: true });
    } catch (error) {
      console.error('submit-lead error', error);
      return json(500, { ok: false, error: 'server_error' });
    }
  }

  // ---- Autentifikatsiya: Telegram initData (Mini App) YOKI JWT (brauzer) ----
  const auth = authenticate(event.headers, body);
  if (!auth.ok) return json(401, { ok: false, error: 'unauthorized', reason: auth.reason });

  const isTelegramSource = auth.source === 'telegram';
  const tgUser = auth.user;
  const telegramId = String(tgUser.id);

  try {
    // Profilni yangilash (upsert) va eskirgan buyurtmalarni tozalash FAQAT
    // init'da bajariladi — ilgari upsert har bir so'rovda ketardi va bazaga
    // eng ko'p yuk beradigan so'rov edi. Ikkalasi ham foydalanuvchi qatorini
    // o'qish bilan parallel ketadi: init bitta baza bosqichidan iborat.
    const isInit = body.action === 'init';
    const [, userRowRes] = await Promise.all([
      isInit && isTelegramSource
        ? upsertUser(supabase, tgUser).catch((e) => console.warn('upsertUser warn:', e?.message))
        : Promise.resolve(),
      request(supabase, 'users', {
        query: `select=phone,is_blocked,full_name,username,language_code,photo_url&telegram_id=eq.${telegramId}&limit=1`,
      }).catch((e) => {
        console.warn('user row read warn:', e?.message);
        return { data: [] };
      }),
      isInit ? expireStalePendingOrders(supabase, telegramId) : Promise.resolve(),
    ]);
    const userRow = userRowRes?.data?.[0] || null;
    if (userRow?.is_blocked) {
      return json(403, { ok: false, error: 'blocked' });
    }

    // Ko'rsatish uchun foydalanuvchi obyekti: Telegram'da to'g'ridan-to'g'ri,
    // brauzerda (JWT) users jadvalidagi ma'lumotdan quramiz.
    const acctUser = isTelegramSource
      ? tgUser
      : {
          id: telegramId,
          first_name: (userRow?.full_name || '').trim().split(/\s+/)[0] || null,
          last_name: (userRow?.full_name || '').trim().split(/\s+/).slice(1).join(' ') || null,
          username: userRow?.username || null,
          language_code: userRow?.language_code || null,
          photo_url: userRow?.photo_url || null,
        };

    if (body.action === 'init') {
      // Texnik tanaffus: Mini App yopiq (adminlar uchun ochiq — sinab ko'rish
      // uchun), bot va to'lovni aniqlash ishlayveradi.
      const settings = await fetchSettings(supabase).catch(() => null);
      if (settings?.maintenance_mode && !adminChatIds(settings).includes(telegramId)) {
        return json(503, { ok: false, error: 'maintenance', text: settings.maintenance_text || '' });
      }
      // Trafik manbasi: sayt yoki Mini App birinchi ochilganda yuboradi
      // (?utm_source=..., ?src=..., yoki Telegram startapp payload'i).
      // Mijoz yuborgan qiymatga ishonmaymiz — serverda normallashtiriladi
      // (normalizeSourceSlug: faqat [a-z0-9_-], 40 belgi). Birinchi teginish
      // qoidasi stampUserSource ichida.
      if (body.source) {
        const slug = normalizeSourceSlug(body.source);
        if (slug) await stampUserSource(supabase, telegramId, slug).catch(() => {});
      }
      // Muddati o'tgan to'lovlar yuqorida (expireStalePendingOrders) tozalangan
      const hasPhone = Boolean(userRow?.phone);
      return json(200, {
        ok: true,
        hasPhone,
        user: {
          id: telegramId,
          first_name: acctUser.first_name || null,
          last_name: acctUser.last_name || null,
          username: acctUser.username || null,
          language_code: acctUser.language_code || null,
        },
      });
    }

    if (body.action === 'save-contact') {
      const raw = body.phone || extractPhoneFromRaw(body.raw);
      const phone = sanitizePhone(raw);
      let saved = false;
      if (phone) {
        try {
          await request(supabase, 'users', {
            method: 'PATCH',
            query: `telegram_id=eq.${telegramId}`,
            body: { phone, updated_at: new Date().toISOString() },
          });
          saved = true;
        } catch (e) {
          console.warn('save phone warn:', e?.message);
        }
      }
      // Telefon topilmasa ham xato bermaymiz: requestContact kontaktni botga ham
      // yuboradi va webhook uni ushlab qoladi.
      return json(200, { ok: true, saved });
    }

    if (body.action === 'catalog') {
      const now = Date.now();

      // Stok ham shu paketda — u boshqa so'rovlarga bog'liq emas, ilgari
      // alohida, ketma-ket bosqich bo'lib kelardi.
      const [bannersRes, categoriesRes, plansRes, reviewsRes, wishlistRes] = await Promise.all([
        request(supabase, 'banners', {
          query: 'select=id,title,subtitle,btn_text,image_url,link,gradient,expires_at&is_active=eq.true&order=sort_order.asc',
        }).catch(() =>
          request(supabase, 'banners', {
            query: 'select=id,title,image_url,link,expires_at&is_active=eq.true&order=sort_order.asc',
          }).catch(() => ({ data: [] })),
        ),
        request(supabase, 'categories', {
          query: 'select=id,name,button_label,sort_order&is_active=eq.true&order=sort_order.asc,created_at.asc',
        }),
        request(supabase, 'plans', {
          query: 'select=*&is_active=eq.true&order=sort_order.asc,created_at.asc',
        }),
        request(supabase, 'reviews', { query: 'select=plan_id,rating&is_hidden=eq.false&status=neq.rejected' })
          .catch(() => request(supabase, 'reviews', { query: 'select=plan_id,rating&is_hidden=eq.false' }).catch(() => ({ data: [] }))),
        request(supabase, 'wishlist', {
          query: `select=plan_id&user_telegram_id=eq.${telegramId}`,
        }).catch(() => ({ data: [] })),
      ]);

      const banners = (bannersRes.data || []).filter(
        (b) => !b.expires_at || new Date(b.expires_at).getTime() > now,
      );
      const plans = plansRes.data || [];
      const ratingMap = aggregateRatings(reviewsRes.data || []);
      const wishlistIds = (wishlistRes.data || []).map((w) => w.plan_id);

      // Faqat "yaproq" rejalar (variantlari bo'lmagan) mahsulot sifatida ko'rsatiladi.
      // Zaxira holati mijozga ko'rsatilmaydi (CUSTOMER_STOCK) — hamma mahsulot
      // sotib olishga ochiq (yuqoridagi izohga qarang).
      const parentIds = new Set(plans.map((p) => p.parent_plan_id).filter(Boolean));
      const visiblePlans = plans.filter((p) => !parentIds.has(p.id));
      const catalogBundles = await fetchBundleItemsForPlans(
        supabase,
        visiblePlans.filter((p) => p.is_bundle).map((p) => p.id),
      );
      const products = visiblePlans.map((p) =>
        productShape(p, {
          ...CUSTOMER_STOCK,
          rating: ratingMap[p.id] || { avg: 0, count: 0 },
          bundleItems: (catalogBundles.get(p.id) || []).map((b) => ({
            name: b.plan?.name || '',
            duration: b.plan?.duration || '',
            quantity: b.quantity,
            price: Number(b.plan?.price || 0),
          })),
        }),
      );

      return json(200, {
        ok: true,
        banners,
        categories: (categoriesRes.data || []).map((c) => ({
          id: c.id,
          name: c.button_label || c.name,
          sort_order: c.sort_order,
        })),
        products,
        wishlist: wishlistIds,
      });
    }

    if (body.action === 'product') {
      const productId = body.productId;
      if (!productId) return json(400, { ok: false, error: 'no_product_id' });

      // Hammasi bitta paketda: reja, sharhlar, wishlist, sozlamalar va shu
      // rejaning stoki — birortasi boshqasining natijasiga bog'liq emas.
      // Ilgari bu 3 ta ketma-ket bosqich edi.
      // Zaxira so'rovi (inventory_items) olib tashlandi — mijozga stok holati
      // ko'rsatilmaydi (CUSTOMER_STOCK). waitRes hozircha qoladi (waitlist ma'lumoti).
      const [planRes, reviewsRes, wishRes, settings, waitRes] = await Promise.all([
        request(supabase, 'plans', {
          query: `select=*&id=eq.${productId}&limit=1`,
        }),
        request(supabase, 'reviews', {
          query: `select=id,rating,text,admin_reply,user_name,created_at&plan_id=eq.${productId}&is_hidden=eq.false&status=neq.rejected&order=created_at.desc`,
        }).catch(() =>
          request(supabase, 'reviews', {
            query: `select=id,rating,text,admin_reply,user_name,created_at&plan_id=eq.${productId}&is_hidden=eq.false&order=created_at.desc`,
          }).catch(() => ({ data: [] })),
        ),
        request(supabase, 'wishlist', {
          query: `select=id&user_telegram_id=eq.${telegramId}&plan_id=eq.${productId}&limit=1`,
        }).catch(() => ({ data: [] })),
        fetchSettings(supabase).catch(() => null),
        request(supabase, 'stock_waitlist', {
          query: `select=id&user_telegram_id=eq.${telegramId}&plan_id=eq.${productId}&notified=eq.false&limit=1`,
        }).catch(() => ({ data: [] })),
      ]);
      const p = planRes.data?.[0];
      if (!p) return json(404, { ok: false, error: 'not_found' });

      const reviews = (reviewsRes.data || []).map(reviewShape);
      const rating = reviews.length
        ? {
            avg:
              Math.round(
                (reviews.reduce((s, r) => s + r.rating, 0) / reviews.length) * 10,
              ) / 10,
            count: reviews.length,
          }
        : { avg: 0, count: 0 };

      const detailBundle = p.is_bundle ? await fetchBundleItemsForPlans(supabase, [p.id]) : new Map();
      return json(200, {
        ok: true,
        product: {
          ...productShape(p, {
            ...CUSTOMER_STOCK,
            rating,
            bundleItems: (detailBundle.get(p.id) || []).map((b) => ({
              name: b.plan?.name || '',
              duration: b.plan?.duration || '',
              quantity: b.quantity,
              price: Number(b.plan?.price || 0),
            })),
          }),
          warranty_text: p.warranty_text || '',
          rules_text: p.rules_text || '',
          how_it_works_text: p.how_it_works_text || '',
        },
        general_terms: settings?.general_terms || '',
        reviews,
        in_wishlist: Boolean(wishRes.data?.length),
        in_waitlist: Boolean(waitRes.data?.length),
      });
    }

    // "Kelganda xabar ber": tugagan mahsulot uchun navbat
    if (body.action === 'waitlist-toggle') {
      const productId = body.productId;
      if (!productId) return json(400, { ok: false, error: 'no_product_id' });
      const { toggleWaitlist } = require('../../shared/stock-waitlist');
      const result = await toggleWaitlist(supabase, telegramId, productId);
      return json(200, { ok: true, ...result });
    }

    if (body.action === 'wishlist-toggle') {
      const productId = body.productId;
      if (!productId) return json(400, { ok: false, error: 'no_product_id' });

      const { data } = await request(supabase, 'wishlist', {
        query: `select=id&user_telegram_id=eq.${telegramId}&plan_id=eq.${productId}&limit=1`,
      });
      if (data?.[0]) {
        await request(supabase, 'wishlist', { method: 'DELETE', query: `id=eq.${data[0].id}` });
        return json(200, { ok: true, in_wishlist: false });
      }
      await request(supabase, 'wishlist', {
        method: 'POST',
        query: 'on_conflict=user_telegram_id,plan_id',
        headers: { Prefer: 'resolution=ignore-duplicates' },
        body: { user_telegram_id: telegramId, plan_id: productId },
      });
      // "Narx tushdi" kuzatuvi uchun qo'shilgan paytdagi narxni yozamiz (best-effort).
      try {
        const { data: planRow } = await request(supabase, 'plans', {
          query: `select=price&id=eq.${productId}&limit=1`,
        });
        await request(supabase, 'wishlist', {
          method: 'PATCH',
          query: `user_telegram_id=eq.${telegramId}&plan_id=eq.${productId}`,
          body: { price_at_add: Number(planRow?.[0]?.price || 0) },
        });
      } catch {
        /* price_at_add ustuni hali yo'q bo'lishi mumkin — jiddiy emas */
      }
      return json(200, { ok: true, in_wishlist: true });
    }

    if (body.action === 'add-review') {
      const productId = body.productId;
      const rating = Math.round(Number(body.rating || 0));
      const text = String(body.text || '').trim().slice(0, 1000);
      if (!productId) return json(400, { ok: false, error: 'no_product_id' });
      if (!(rating >= 1 && rating <= 5)) return json(400, { ok: false, error: 'bad_rating' });

      const orderId = body.orderId || null;
      const userName = acctUser.first_name || 'Foydalanuvchi';
      // on_conflict=(plan_id,user_telegram_id) — bir foydalanuvchi bir reja uchun bitta sharh
      // (qayta yuborilsa yangilanadi) => amalda "buyurtma uchun 1 ta sharh" cheklovi.
      const reviewBody = {
        plan_id: productId,
        user_telegram_id: telegramId,
        user_name: userName,
        rating,
        text,
        updated_at: new Date().toISOString(),
      };
      if (orderId) reviewBody.order_id = orderId;
      let data;
      try {
        ({ data } = await request(supabase, 'reviews', {
          method: 'POST',
          query: 'on_conflict=plan_id,user_telegram_id',
          headers: { Prefer: 'return=representation,resolution=merge-duplicates' },
          body: reviewBody,
        }));
      } catch {
        // order_id ustuni hali qo'shilmagan bo'lishi mumkin — usiz qayta urinamiz
        delete reviewBody.order_id;
        ({ data } = await request(supabase, 'reviews', {
          method: 'POST',
          query: 'on_conflict=plan_id,user_telegram_id',
          headers: { Prefer: 'return=representation,resolution=merge-duplicates' },
          body: reviewBody,
        }));
      }

      // Adminга Telegram xabari (best-effort — sharhni bloklamaydi)
      try {
        const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
        // Mijoz bosiladigan havola bilan (profil ochiladi)
        const who = userLink({
          telegram_id: telegramId,
          username: acctUser.username || null,
          full_name: [acctUser.first_name, acctUser.last_name].filter(Boolean).join(' '),
        });
        const settings = await fetchSettings(supabase).catch(() => null);
        const admins = adminChatIds(settings);
        const msg = `⭐ Yangi sharh (${rating}/5): ${who}${text ? ` — ${esc(text)}` : ''}`;
        await Promise.all(admins.map((id) => sendMessage(id, msg, null).catch(() => {})));
      } catch {
        /* ignore */
      }

      return json(200, { ok: true, review: data?.[0] ? reviewShape(data[0]) : null });
    }

    if (body.action === 'cart-add') {
      const productId = body.productId;
      const qty = Math.min(5, Math.max(1, Math.round(Number(body.quantity || 1))));
      if (!productId) return json(400, { ok: false, error: 'no_product_id' });

      // Savat BIR marta o'qiladi: undan ham shu rejaning joriy miqdori, ham
      // yozuvdan keyingi umumiy son chiqadi (ilgari 3 ta ketma-ket so'rov edi).
      let items = [];
      try {
        items = await listCartItems(supabase, telegramId);
      } catch {
        /* bo'sh savat deb qaraymiz */
      }
      const sameId = (i) => String(i.plan_id) === String(productId);
      const current = Number(items.find(sameId)?.quantity || 0);
      const newQty = Math.min(5, current + qty);
      await createCartItem(supabase, {
        user_telegram_id: telegramId,
        plan_id: productId,
        quantity: newQty,
      });

      const cartCount =
        items.reduce((s, i) => s + (sameId(i) ? 0 : Number(i.quantity || 0)), 0) + newQty;
      return json(200, { ok: true, cartCount, quantity: newQty });
    }

    if (body.action === 'cart-count') {
      let cartCount = 0;
      try {
        const items = await listCartItems(supabase, telegramId);
        cartCount = items.reduce((s, i) => s + Number(i.quantity || 0), 0);
      } catch {
        /* ignore */
      }
      return json(200, { ok: true, cartCount });
    }

    if (body.action === 'cart') {
      const [items, wallet, settings] = await Promise.all([
        listCartItems(supabase, telegramId),
        getUserBalance(supabase, telegramId).catch(() => ({ balance: 0 })),
        fetchSettings(supabase).catch(() => null),
      ]);
      const mapped = (items || [])
        .filter((i) => i.plan)
        .map((i) => ({
          id: i.id,
          plan_id: i.plan_id,
          name: i.plan.name,
          image_url: i.plan.image_url || null,
          price: Number(i.plan.price || 0),
          old_price: i.plan.old_price != null ? Number(i.plan.old_price) : null,
          currency: i.plan.currency || 'UZS',
          quantity: Number(i.quantity || 1),
          rules: i.plan.rulesText || '',
        }));
      return json(200, {
        ok: true,
        items: mapped,
        balance: Number(wallet?.balance || 0),
        card_number: cardNumber(settings),
        general_terms: settings?.general_terms || '',
      });
    }

    if (body.action === 'cart-update') {
      const { itemId, quantity } = body;
      if (!itemId) return json(400, { ok: false, error: 'no_item_id' });
      const qty = Math.min(5, Math.max(1, Math.round(Number(quantity || 1))));
      await updateCartItemQuantity(supabase, itemId, qty);
      return json(200, { ok: true, quantity: qty });
    }

    if (body.action === 'cart-remove') {
      const { itemId } = body;
      if (!itemId) return json(400, { ok: false, error: 'no_item_id' });
      await removeCartItem(supabase, itemId);
      return json(200, { ok: true });
    }

    if (body.action === 'promo-validate') {
      const code = String(body.code || '').trim();
      if (!code) return json(400, { ok: false, error: 'no_code' });
      const items = await listCartItems(supabase, telegramId);
      const basePrice = (items || []).reduce(
        (s, i) => s + Number(i.plan?.price || 0) * Number(i.quantity || 1),
        0,
      );
      // Promokod tanlangan tovarlarga bog'langan bo'lishi mumkin — savatdagi
      // rejalar ro'yxatini uzatamiz.
      const planIds = (items || []).map((i) => i.plan?.id).filter(Boolean);
      const result = await validatePromoCode(supabase, code, basePrice, planIds);
      if (!result.ok) return json(200, { ok: true, valid: false, reason: result.reason });
      return json(200, {
        ok: true,
        valid: true,
        code: result.promo.code,
        discount: result.discount,
        cashback: result.cashback || 0,
        discount_type: result.promo.discount_type,
        discount_value: Number(result.promo.discount_value),
      });
    }

    if (body.action === 'checkout') {
      // Sozlamalar faqat javob uchun kerak — savat bilan parallel o'qiladi.
      const [items, settings] = await Promise.all([
        listCartItems(supabase, telegramId),
        fetchSettings(supabase).catch(() => null),
      ]);
      if (settings?.maintenance_mode && !adminChatIds(settings).includes(telegramId)) {
        return json(503, { ok: false, error: 'maintenance', text: settings.maintenance_text || '' });
      }
      const cartItems = (items || []).filter((i) => i.plan);
      if (!cartItems.length) return json(400, { ok: false, error: 'empty_cart' });

      const checkoutGate = await orderRateLimit(supabase, telegramId);
      if (!checkoutGate.allowed) {
        return json(429, { ok: false, error: 'too_many_requests', retry_after: checkoutGate.retryAfter }, { 'Retry-After': String(checkoutGate.retryAfter) });
      }

      const basePrice = cartItems.reduce(
        (s, i) => s + Number(i.plan.price || 0) * Number(i.quantity || 1),
        0,
      );

      // Promo va balans bir-biriga bog'liq emas — parallel o'qiladi.
      const [promoRes, wallet] = await Promise.all([
        body.promoCode
          ? validatePromoCode(
              supabase,
              String(body.promoCode).trim(),
              basePrice,
              cartItems.map((i) => i.plan.id).filter(Boolean),
            )
          : Promise.resolve(null),
        body.useBalance
          ? getUserBalance(supabase, telegramId).catch(() => ({ balance: 0 }))
          : Promise.resolve(null),
      ]);

      let promo = null;
      let discount = 0;
      let cashback = 0;
      if (promoRes?.ok) {
        promo = promoRes.promo;
        discount = promoRes.discount;
        cashback = promoRes.cashback || 0;
      }

      // Balans qancha ishlatilishini SERVER hal qiladi. Bu yerda faqat "tilak"
      // (payableAfterPromo gacha) uzatiladi — haqiqiy band qilish createCheckoutOrder
      // ichida atomik bo'ladi (reserveWalletBalance), balans yetishiga qarab.
      // `wallet` o'qishi faqat "yetarli balans bormi" ni oldindan bilish uchun.
      let balanceWanted = 0;
      if (body.useBalance) {
        const payableAfterPromo = Math.max(0, basePrice - discount);
        balanceWanted = Math.min(Number(wallet?.balance || 0), payableAfterPromo);
      }

      const order = await createCheckoutOrder(supabase, {
        user_telegram_id: telegramId,
        items: cartItems,
        promo,
        balanceUsed: balanceWanted,
        cashbackAmount: cashback,
        // To'lov kutish vaqti — Sozlamalardan (bo'lmasa env, sukut 10 daqiqa)
        expiresMinutes: paymentTimeoutMinutes(settings),
      });

      // Haqiqatan band qilingan balans (yetmagan bo'lsa kamroq bo'lishi mumkin).
      const balanceUsed = Number(order.balance_used || 0);

      // Reserved inventory OLIB TASHLANDI — checkout inventarni band qilmaydi.
      // Stock faqat to'lov tasdiqlangach tekshiriladi (processApprovedOrderDelivery).
      await Promise.all([
        setUserAwaitingReceipt(supabase, telegramId, { current_order_id: order.id }).catch(() => {}),
        clearCart(supabase, telegramId).catch(() => {}),
      ]);

      const fullyCovered = Number(order.unique_price || 0) <= 0;

      // To'liq balansdan qoplangan bo'lsa — darhol yetkazamiz. Balans allaqachon
      // checkout'da band qilingan (yechilgan), shuning uchun bu yerda QAYTA yechilmaydi.
      if (fullyCovered && balanceUsed > 0) {
        const delivery = await processApprovedOrderDelivery({
          supabase,
          order,
          adminTelegramId: 'webapp_balance',
        }).catch((e) => {
          console.warn('deliver warn:', e?.message);
          return { ok: false, message: e?.message || 'xato' };
        });
        // Pul hodisasi — adminga xabar (tugmasiz: to'lov kutilmaydi)
        const deliveryLine = delivery?.code === 'MANUAL_REQUIRED'
          ? '📦 Yetkazish: qo‘lda ulash kerak (admin panel → Buyurtmalar)'
          : delivery?.ok ? '📦 Yetkazish: yetkazildi ✅' : `📦 Yetkazish: e’tibor kerak — ${delivery?.message || 'xato'}`;
        await notifyNewOrder(supabase, { order, items: cartItems, kind: 'balance', extraLines: ['', deliveryLine] });
      } else {
        // To'lov kutilmoqda — adminga "To'lov keldi" tugmali xabar
        await notifyNewOrder(supabase, { order, items: cartItems, kind: 'purchase' });
      }

      return json(200, {
        ok: true,
        order_id: order.id,
        order_number: order.order_number,
        base_price: Number(order.base_price || basePrice),
        discount,
        cashback,
        balance_used: balanceUsed,
        amount: Number(order.unique_price || 0),
        card_number: cardNumber(settings),
        support: PAYMENT_WARN_SUPPORT,
        expires_at: order.expires_at,
        fully_paid: fullyCovered,
      });
    }

    if (body.action === 'profile') {
      const lang = body.lang || 'uz';
      const BOT = process.env.BOT_USERNAME || 'santyxnarxbot';
      const [wallet, settings, userRes, subsRes, txRes, refRes, faqRes] = await Promise.all([
        getUserBalance(supabase, telegramId).catch(() => ({ balance: 0 })),
        fetchSettings(supabase).catch(() => null),
        request(supabase, 'users', {
          query: `select=phone,birthday,photo_url,phone_verified_at&telegram_id=eq.${telegramId}&limit=1`,
        }).catch(() => ({ data: [] })),
        request(supabase, 'subscriptions', {
          query: `select=plan_name,expires_at,status&user_telegram_id=eq.${telegramId}&status=eq.active&order=expires_at.asc`,
        }).catch(() => ({ data: [] })),
        request(supabase, 'wallet_transactions', {
          query: `select=amount,type,description,created_at&user_telegram_id=eq.${telegramId}&order=created_at.desc&limit=20`,
        }).catch(() => ({ data: [] })),
        request(supabase, 'referrals', {
          query: `select=status,total_earned&referrer_telegram_id=eq.${telegramId}`,
        }).catch(() =>
          request(supabase, 'referrals', {
            query: `select=status,reward_value&referrer_telegram_id=eq.${telegramId}`,
          }).catch(() => ({ data: [] })),
        ),
        request(supabase, 'faq', {
          query: 'select=id,question,answer,lang,sort_order&is_active=eq.true&order=sort_order.asc',
        }).catch(() => ({ data: [] })),
      ]);

      const now = Date.now();
      const subscriptions = (subsRes.data || [])
        .filter((s) => !s.expires_at || new Date(s.expires_at).getTime() > now)
        .map((s) => {
          const daysLeft = s.expires_at
            ? Math.ceil((new Date(s.expires_at).getTime() - now) / 86400000)
            : null;
          return {
            plan_name: s.plan_name,
            expires_at: s.expires_at,
            days_left: daysLeft,
            warn: daysLeft != null && daysLeft <= 3,
          };
        });

      const refs = refRes.data || [];
      const u = userRes.data?.[0] || {};
      const faq = (faqRes.data || [])
        .filter((f) => !f.lang || f.lang === lang)
        .map((f) => ({ id: f.id, question: f.question, answer: f.answer }));

      return json(200, {
        ok: true,
        user: {
          first_name: acctUser.first_name || null,
          last_name: acctUser.last_name || null,
          username: acctUser.username || null,
          phone: u.phone || null,
          birthday: u.birthday || null,
          photo_url: u.photo_url || acctUser.photo_url || null,
        },
        balance: Number(wallet?.balance || 0),
        transactions: (txRes.data || []).map((tx) => ({
          amount: Number(tx.amount),
          type: tx.type,
          description: tx.description,
          created_at: tx.created_at,
        })),
        subscriptions,
        referral: {
          link: `https://t.me/${BOT}?start=ref_${telegramId}`,
          // Havola faqat raqamini Telegram orqali tasdiqlaganlarga ochiladi
          // (nakrutkaga qarshi; qo'lda terilgan raqam tasdiq hisoblanmaydi).
          locked: !u.phone_verified_at,
          invited: refs.length,
          bonus_earned: refs.reduce((s, r) => s + Number(r.total_earned ?? r.reward_value ?? 0), 0),
          percent: Number(settings?.referral_percent ?? 10),
        },
        faq,
        birthday_discount: Number(settings?.birthday_discount_percent ?? 10),
        cashback_enabled: Boolean(settings?.cashback_enabled),
        cashback_percent: Number(settings?.cashback_percent ?? 10),
        min_topup: Number(settings?.min_topup ?? 5000),
        support: PAYMENT_WARN_SUPPORT,
      });
    }

    if (body.action === 'topup') {
      const settings = await fetchSettings(supabase).catch(() => null);
      if (settings?.maintenance_mode && !adminChatIds(settings).includes(telegramId)) {
        return json(503, { ok: false, error: 'maintenance', text: settings.maintenance_text || '' });
      }
      const minTopup = Number(settings?.min_topup ?? 5000);
      const base = Math.round(Number(body.amount || 0));
      if (!(base >= minTopup)) return json(400, { ok: false, error: 'min_topup', min: minTopup });

      const topupGate = await orderRateLimit(supabase, telegramId);
      if (!topupGate.allowed) {
        return json(429, { ok: false, error: 'too_many_requests', retry_after: topupGate.retryAfter }, { 'Retry-After': String(topupGate.retryAfter) });
      }

      const cashbackEnabled = Boolean(settings?.cashback_enabled);
      const cashbackPercent = Number(settings?.cashback_percent ?? 10);
      const cashback = cashbackEnabled ? Math.round((base * cashbackPercent) / 100) : 0;
      const expiresAt = new Date(Date.now() + paymentTimeoutMinutes(settings) * 60000).toISOString();

      // unique_price to'qnashuvida (partial unique index) suffiksni qayta
      // generatsiya qilib qayta uramiz. Credit = unique_price + cashback, shuning
      // uchun har urinishda qayta hisoblanadi.
      let uniquePrice = await generateUniquePrice(supabase, base);
      let credit = uniquePrice + cashback;
      let order;
      for (let attempt = 0; ; attempt += 1) {
        try {
          order = await createOrder(supabase, {
            user_telegram_id: telegramId,
            order_type: 'topup',
            amount: uniquePrice,
            base_price: base,
            unique_price: uniquePrice,
            expires_at: expiresAt,
            status: 'waiting_payment',
            delivery_status: 'not_required',
            payment_method: 'humo_card_bot',
            payment_source: 'humo_card_bot',
            topup_credit: credit,
          });
          break;
        } catch (error) {
          if (attempt < 5 && isUniqueViolation(error, 'unique_price')) {
            uniquePrice = await generateUniquePrice(supabase, base);
            credit = uniquePrice + cashback;
            continue;
          }
          throw error;
        }
      }

      // Pul hodisasi — adminga "To'lov keldi" tugmali xabar
      await notifyNewOrder(supabase, { order, kind: 'topup' });

      return json(200, {
        ok: true,
        order_id: order.id,
        order_number: order.order_number,
        amount: uniquePrice,
        credit,
        cashback,
        cashback_enabled: cashbackEnabled,
        card_number: cardNumber(settings),
        support: PAYMENT_WARN_SUPPORT,
        expires_at: expiresAt,
      });
    }

    if (body.action === 'order-status') {
      const orderId = body.orderId;
      if (!orderId) return json(400, { ok: false, error: 'no_order_id' });
      const order = await getOrderById(supabase, orderId);
      if (!order || String(order.user_telegram_id) !== telegramId) {
        return json(404, { ok: false, error: 'not_found' });
      }
      // Taymer tugaganda SERVER holatini o'zgartirmaymiz (band qiladigan narsa yo'q).
      // "Muddat o'tdi"ni expires_at asosida hisoblab qaytaramiz; haqiqiy "expired"
      // holatini har daqiqalik maintenance cron va init tozalash qo'yadi.
      const isExpiredNow =
        order.status === 'expired' ||
        (['waiting_payment', 'pending_payment'].includes(order.status) &&
          order.expires_at &&
          new Date(order.expires_at).getTime() < Date.now());
      const paid = ['payment_detected', 'delivering', 'completed'].includes(order.status);
      const delivered = order.delivery_status === 'delivered' || order.status === 'completed';
      const deliveries = delivered ? await collectDeliveries(supabase, order).catch(() => []) : [];
      return json(200, {
        ok: true,
        status: order.status,
        delivery_status: order.delivery_status,
        paid,
        delivered,
        waiting_stock: order.delivery_status === 'waiting_stock',
        manual: order.delivery_status === 'manual_required',
        expired: isExpiredNow,
        order_number: order.order_number,
        amount: Number(order.unique_price || 0),
        expires_at: order.expires_at,
        deliveries,
      });
    }

    // "Mening akkauntlarim": yetkazilgan login/parol/kalitni qayta ko'rsatish.
    // Faqat buyurtma egasiga, faqat so'ralganda; har ko'rish audit_logs ga
    // yoziladi va chastotasi cheklangan (bitta hisobdan ko'plab so'rov — shubhali).
    if (body.action === 'my-credentials') {
      const orderId = String(body.orderId || '');
      if (!/^[0-9a-f-]{36}$/i.test(orderId)) return json(400, { ok: false, error: 'bad_order_id' });
      const gate = await rateLimit.hit(supabase, {
        scope: 'credentials_view',
        key: telegramId,
        limit: 20,
        windowSeconds: 600,
        blockSeconds: 600,
      });
      if (!gate.allowed) {
        return json(429, { ok: false, error: 'too_many_requests', retry_after: gate.retryAfter }, { 'Retry-After': String(gate.retryAfter) });
      }
      const order = await getOrderById(supabase, orderId);
      // Begona buyurtma — "topilmadi" (borligini ham oshkor qilmaymiz)
      if (!order || String(order.user_telegram_id) !== telegramId) return json(404, { ok: false, error: 'not_found' });
      if (!isDeliveredOrder(order)) return json(409, { ok: false, error: 'not_delivered' });
      const deliveries = await collectDeliveries(supabase, order);
      await createAuditLog(supabase, {
        order_id: order.id,
        user_telegram_id: telegramId,
        action: 'credentials_viewed',
        status: order.status,
        metadata: { source: auth.source, shown: deliveries.filter((d) => d.credential).length },
      });
      return json(200, { ok: true, order_number: order.order_number, deliveries }, { 'Cache-Control': 'no-store' });
    }

    if (body.action === 'history') {
      const ordersRes = await request(supabase, 'orders', {
        query: `select=*&user_telegram_id=eq.${telegramId}&order=created_at.desc&limit=50`,
      });
      const purchases = (ordersRes.data || []).filter(
        (o) => String(o.order_type || 'purchase') !== 'topup',
      );

      const itemsByOrder = {};
      const subsByOrder = {};
      if (purchases.length) {
        const inList = `(${purchases.map((o) => o.id).join(',')})`;
        const [oiRes, subsRes] = await Promise.all([
          request(supabase, 'order_items', {
            query: `select=order_id,quantity,unit_price,plans(name,delivery_type)&order_id=in.${inList}`,
          }).catch(() => ({ data: [] })),
          request(supabase, 'subscriptions', {
            query: `select=order_id,started_at,expires_at&order_id=in.${inList}`,
          }).catch(() => ({ data: [] })),
        ]);
        for (const it of oiRes.data || []) {
          (itemsByOrder[it.order_id] || (itemsByOrder[it.order_id] = [])).push({
            name: it.plans?.name || '—',
            quantity: Number(it.quantity || 1),
            price: Number(it.unit_price || 0),
            delivery_type: it.plans?.delivery_type || 'manual',
          });
        }
        for (const s of subsRes.data || []) {
          subsByOrder[s.order_id] = { started_at: s.started_at, expires_at: s.expires_at };
        }
      }

      // Elementsiz (eski/bot) buyurtmalar uchun reja turi orders.plan_id dan
      const legacyPlanIds = [...new Set(purchases.filter((o) => !itemsByOrder[o.id] && o.plan_id).map((o) => o.plan_id))];
      const planTypes = {};
      if (legacyPlanIds.length) {
        const { data: planRows } = await request(supabase, 'plans', {
          query: `select=id,delivery_type&id=in.(${legacyPlanIds.join(',')})`,
        }).catch(() => ({ data: [] }));
        for (const p of planRows || []) planTypes[p.id] = p.delivery_type;
      }

      const orders = purchases.map((o) => {
        const items = itemsByOrder[o.id] || [];
        const types = items.length ? items.map((it) => it.delivery_type) : [planTypes[o.plan_id] || 'manual'];
        return {
          id: o.id,
          order_number: o.order_number,
          status: statusCategory(o.status),
          amount: Number(o.unique_price ?? o.amount ?? 0),
          currency: 'UZS',
          created_at: o.created_at,
          items: items.map(({ delivery_type: _omit, ...it }) => it),
          subscription: subsByOrder[o.id] || null,
          // "👁 Ko'rsatish" tugmasi: yetkazilgan va avtomatik ma'lumotli bo'lsa.
          // Kredensialning o'zi bu yerda YUBORILMAYDI — faqat tugma bosilganda.
          can_reveal: isDeliveredOrder(o) && types.some((t) => REVEALABLE_TYPES.has(t)),
        };
      });

      return json(200, { ok: true, orders });
    }

    if (body.action === 'wishlist') {
      const wlRes = await request(supabase, 'wishlist', {
        query: `select=plan_id,price_at_add,created_at&user_telegram_id=eq.${telegramId}&order=created_at.desc`,
      });
      const wl = wlRes.data || [];
      if (!wl.length) return json(200, { ok: true, items: [] });

      const planIds = wl.map((w) => w.plan_id);
      const plansRes = await request(supabase, 'plans', { query: `select=*&id=in.(${planIds.join(',')})` });
      const byId = {};
      for (const p of plansRes.data || []) byId[p.id] = p;

      const items = wl
        .map((w) => {
          const p = byId[w.plan_id];
          if (!p || !p.is_active) return null;
          const priceAtAdd = w.price_at_add != null ? Number(w.price_at_add) : null;
          // Zaxira holati mijozga ko'rsatilmaydi (CUSTOMER_STOCK).
          return {
            ...productShape(p, { ...CUSTOMER_STOCK, rating: { avg: 0, count: 0 } }),
            price_at_add: priceAtAdd,
            price_dropped: priceAtAdd != null && Number(p.price) < priceAtAdd,
          };
        })
        .filter(Boolean);

      return json(200, { ok: true, items });
    }

    return json(400, { ok: false, error: 'unknown_action' });
  } catch (error) {
    console.error('webapp-api error', error);
    return json(500, { ok: false, error: 'server_error' });
  }
};
