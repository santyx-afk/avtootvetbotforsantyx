// Bosh sahifadagi "Bizga ishonadilar" raqamlari (sof funksiya — testlanadi).
//
// Ilgari "mamnun mijoz" = telefon raqamini bergan HAR QANDAY foydalanuvchi edi
// (botga kirib raqam ulashgan, lekin hech narsa sotib olmagan odam ham), "yetkazilgan
// obuna" esa yetkazilgan buyurtmalar. Natijada saytda "1 000+ mamnun mijoz"
// yonida "400+ yetkazilgan obuna" turardi — obunadan ko'p mijoz bo'lishi mumkin emas.
//
// Endi ikkalasi BIR manbadan sanaladi — yetkazilgan xaridlar:
//   delivered — yetkazilgan (yoki yakunlangan) xarid buyurtmalari soni
//   customers — shu buyurtmalardagi takrorlanmas xaridorlar soni
// Shuning uchun customers <= delivered har doim to'g'ri.
// Balans to'ldirish (topup) obuna emas — sanalmaydi.
function isDeliveredPurchase(order) {
  if (!order) return false;
  if (String(order.order_type || 'purchase') === 'topup') return false;
  return order.status === 'completed' || order.delivery_status === 'delivered';
}

// Migratsiya qo'llanmaguncha (ustun yo'q) sayt avvalgi "1 000+" dan pastga
// tushmasin — egasi admin panelda o'zgartirguncha shu son ishlatiladi.
const DEFAULT_CUSTOMERS_BASE = 1000;

function customersBaseFromSettings(settings) {
  const raw = settings?.public_customers_base;
  if (raw === null || raw === undefined || raw === '') return DEFAULT_CUSTOMERS_BASE;
  const n = Math.floor(Number(raw));
  return Number.isFinite(n) && n >= 0 ? n : DEFAULT_CUSTOMERS_BASE;
}

function summarizePublicCounts(orders = []) {
  const buyers = new Set();
  let delivered = 0;
  for (const o of orders) {
    if (!isDeliveredPurchase(o)) continue;
    delivered += 1;
    if (o.user_telegram_id !== null && o.user_telegram_id !== undefined && o.user_telegram_id !== '') {
      buyers.add(String(o.user_telegram_id));
    }
  }
  return { buyers: buyers.size, delivered };
}

// Saytda ko'rsatiladigan yakuniy raqamlar.
function publicStats(counts, settings) {
  return {
    customers: customersBaseFromSettings(settings) + Number(counts?.buyers || 0),
    delivered: Number(counts?.delivered || 0),
  };
}

module.exports = {
  DEFAULT_CUSTOMERS_BASE,
  isDeliveredPurchase,
  summarizePublicCounts,
  customersBaseFromSettings,
  publicStats,
};
