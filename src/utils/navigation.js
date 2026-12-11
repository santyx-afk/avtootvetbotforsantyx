// "Orqaga" — tarixda oldingi sahifa bo'lmasa (masalan, Mini App bot
// tugmasidan to'g'ridan-to'g'ri /catalog/<id> ga ochilgan) katalogga qaytadi.
// Aks holda navigate(-1) hech narsa qilmaydi va foydalanuvchi qamalib qoladi.
// react-router BrowserRouter tarix holatiga `idx` yozadi: 0 — birinchi sahifa.
export function goBack(navigate, fallback = '/catalog') {
  const idx = typeof window !== 'undefined' ? window.history.state?.idx : undefined;
  if (typeof idx === 'number' && idx > 0) {
    navigate(-1);
  } else {
    navigate(fallback, { replace: true });
  }
}
