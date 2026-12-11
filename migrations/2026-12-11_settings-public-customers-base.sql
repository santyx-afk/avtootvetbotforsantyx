-- 2026-12-11 — Bosh sahifadagi "mamnun mijoz" uchun bazaviy son (PR #71)
--
-- Nima uchun: sotuv faqat botda emas (shaxsiy yozishmalar, guruhlar).
-- Saytdagi mijozlar soni = shu bazaviy son (egasi admin panel → Sozlamalar'da
-- qo'lda kiritadi) + bot orqali sotib olgan xaridorlar (avtomatik).
--
-- Xavfsiz: faqat yangi ustun qo'shiladi, mavjud ma'lumot o'zgarmaydi.
-- Idempotent — qayta ishga tushirilsa ham buzilmaydi.
-- Migratsiya qo'llanmaguncha kod 1000 ni bazaviy son deb oladi, admin
-- paneldagi maydon esa o'chiq turadi (saqlashda xato chiqmasin).

alter table settings add column if not exists public_customers_base integer not null default 1000;

comment on column settings.public_customers_base is 'Botdan tashqari mijozlar soni; saytda bot xaridorlariga qo''shib ko''rsatiladi.';
