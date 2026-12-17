// Formatlash yordamchilari.

// Narxni "45 000 UZS" ko'rinishida formatlaydi.
export function formatPrice(amount, currency = 'UZS') {
  const value = Number(amount || 0);
  const formatted = new Intl.NumberFormat('ru-RU').format(Math.round(value));
  return currency ? `${formatted} ${currency}` : formatted;
}

// Summani "bosh" va oxirgi 3 raqamga ajratadi: 100523 -> { head: "100",
// tail: "523" }. Oxirgi 3 raqam — har bir buyurtmaning noyob qo'shimchasi,
// shu orqali to'lov avtomatik aniqlanadi. rounded — odamlar odatda
// adashib tashlaydigan yaxlit summa (100 000); oxiri 000 bo'lsa null.
export function splitAmount(amount) {
  const raw = Math.max(0, Math.round(Number(amount) || 0));
  const headNum = Math.floor(raw / 1000);
  const tailNum = raw % 1000;
  return {
    raw,
    head: headNum > 0 ? new Intl.NumberFormat('ru-RU').format(headNum).replace(/\s/g, ' ') : '',
    tail: headNum > 0 ? String(tailNum).padStart(3, '0') : String(tailNum),
    rounded: headNum > 0 && tailNum > 0 ? headNum * 1000 : null,
  };
}

// Faqat raqamni formatlaydi (valyutasiz).
export function formatNumber(amount) {
  return new Intl.NumberFormat('ru-RU').format(Number(amount || 0));
}

// Chegirma foizini hisoblaydi (eski narxdan yangi narxga).
export function discountPercent(oldPrice, newPrice) {
  const o = Number(oldPrice || 0);
  const n = Number(newPrice || 0);
  if (!o || o <= n) return 0;
  return Math.round(((o - n) / o) * 100);
}

// Sanani lokalga mos ko'rsatadi.
export function formatDate(value, locale = 'uz-UZ') {
  if (!value) return '';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleDateString(locale, { day: '2-digit', month: 'short', year: 'numeric' });
}

// Necha kun qolganini hisoblaydi (musbat = kelajak).
export function daysUntil(value) {
  if (!value) return null;
  const d = new Date(value).getTime();
  if (Number.isNaN(d)) return null;
  return Math.ceil((d - Date.now()) / (24 * 60 * 60 * 1000));
}
