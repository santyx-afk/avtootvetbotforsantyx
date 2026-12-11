const test = require('node:test');
const assert = require('node:assert/strict');

// Saytdagi obuna kartasi → t.me/<bot>?start=p_<uuid>[_<manba>] → bot darhol
// o'sha obunani ko'rsatadi. Referal va boshqa payload'lar avvalgidek ishlaydi.
process.env.SUPABASE_URL = 'https://mock.supabase.co';
process.env.SUPABASE_SERVICE_ROLE_KEY = 'mock';
process.env.TELEGRAM_BOT_TOKEN = '1:mock';
process.env.ADMIN_TELEGRAM_IDS = '111';
process.env.APP_BASE_URL = 'https://santyx.uz';

const { parseProductPayload, buildProductPayload, parseStartPayloadSource } = require('../shared/source');
const { handleStart } = require('../shared/bot-service');

const PLAN_ID = '3f2b8c1a-9d4e-4f6a-8b7c-1234567890ab';

test('buildProductPayload / parseProductPayload: aylanma', () => {
  const p = buildProductPayload(PLAN_ID);
  assert.equal(p, 'p_3f2b8c1a9d4e4f6a8b7c1234567890ab');
  assert.deepEqual(parseProductPayload(p), { planId: PLAN_ID, source: null });
  const withSrc = buildProductPayload(PLAN_ID, 'reels_07');
  assert.deepEqual(parseProductPayload(withSrc), { planId: PLAN_ID, source: 'reels_07' });
});

test('buildProductPayload: 64 belgidan oshmaydi, UUID bo\'lmasa null', () => {
  const p = buildProductPayload(PLAN_ID, 'instagram_bio_' + 'x'.repeat(80));
  assert.ok(p.length <= 64, `uzunlik ${p.length}`);
  assert.ok(!p.endsWith('_'));
  assert.equal(buildProductPayload('demo-1'), null);
});

test('parseStartPayloadSource: mahsulot havolasi manba emas, ichidagi manba olinadi', () => {
  assert.equal(parseStartPayloadSource(buildProductPayload(PLAN_ID)), null);
  assert.equal(parseStartPayloadSource(buildProductPayload(PLAN_ID, 'instagram_bio')), 'instagram_bio');
  assert.equal(parseStartPayloadSource('ref_123'), 'referral', 'referal o\'zgarmagan');
  assert.equal(parseProductPayload('ref_123'), null);
  assert.equal(parseProductPayload('p_123'), null);
});

function installMock({ plan }) {
  const calls = { tg: [], referrals: [] };
  global.fetch = async (url, opts = {}) => {
    const u = String(url);
    const method = opts.method || 'GET';
    const body = opts.body ? JSON.parse(opts.body) : undefined;
    const reply = (data) => ({ ok: true, status: 200, headers: { get: () => null }, text: async () => JSON.stringify(data), json: async () => data });
    if (u.includes('api.telegram.org')) {
      calls.tg.push(body);
      return reply({ ok: true, result: { message_id: 1 } });
    }
    if (u.includes('/rest/v1/plans')) return reply(plan ? [plan] : []);
    if (u.includes('/rest/v1/referrals') && method === 'POST') {
      calls.referrals.push(body);
      return reply([body]);
    }
    if (u.includes('/rest/v1/users')) return reply([{ telegram_id: 222, phone_verified_at: '2026-01-01T00:00:00Z', welcome_bonus_at: '2026-01-01T00:00:00Z' }]);
    if (u.includes('/rest/v1/settings')) return reply([{ id: 1 }]);
    return reply([]);
  };
  return calls;
}

const startMsg = (payload) => ({
  message_id: 5,
  from: { id: 222, first_name: 'Mijoz' },
  chat: { id: 222, type: 'private' },
  text: payload ? `/start ${payload}` : '/start',
});
const supabase = { url: process.env.SUPABASE_URL, key: 'mock' };

test('handleStart: p_<id> → obuna kartasi va Mini App mahsulot sahifasi', async () => {
  const calls = installMock({ plan: { id: PLAN_ID, name: 'CapCut Pro — 1 oylik', price: 45000, currency: 'UZS', duration: '1 oy', is_active: true } });
  await handleStart({ supabase, message: startMsg(buildProductPayload(PLAN_ID, 'reels_07')) });
  const sent = calls.tg.filter((b) => String(b?.chat_id) === '222' && b.text);
  const card = sent.find((b) => b.text.includes('CapCut Pro — 1 oylik'));
  assert.ok(card, 'obuna nomi bilan xabar yuborildi');
  const buttons = card.reply_markup.inline_keyboard.flat();
  const buy = buttons.find((b) => b.web_app);
  assert.equal(buy.web_app.url, `https://santyx.uz/catalog/${PLAN_ID}`);
  assert.ok(!sent.some((b) => b.text.includes('Mini ilovani oching')), 'bosh menyu o\'rniga obuna ko\'rsatildi');
});

test('handleStart: reja topilmasa bosh menyu', async () => {
  const calls = installMock({ plan: null });
  await handleStart({ supabase, message: startMsg(buildProductPayload(PLAN_ID)) });
  assert.ok(calls.tg.some((b) => String(b?.text || '').includes('Mini ilovani oching')));
});

test('handleStart: referal payload avvalgidek ishlaydi', async () => {
  const calls = installMock({ plan: null });
  await handleStart({ supabase, message: startMsg('ref_999') });
  assert.equal(calls.referrals.length, 1);
  assert.equal(String(calls.referrals[0].referrer_telegram_id), '999');
  assert.ok(calls.tg.some((b) => String(b?.text || '').includes('Mini ilovani oching')));
});
