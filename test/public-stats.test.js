const test = require('node:test');
const assert = require('node:assert/strict');
const {
  summarizePublicCounts,
  customersBaseFromSettings,
  publicStats,
  DEFAULT_CUSTOMERS_BASE,
} = require('../shared/public-stats');

test('summarizePublicCounts: bot xaridorlari yetkazilgan xaridlardan sanaladi', () => {
  const orders = [
    { user_telegram_id: 1, status: 'completed', delivery_status: 'delivered' },
    { user_telegram_id: 1, status: 'completed', delivery_status: null },
    { user_telegram_id: 2, status: 'approved', delivery_status: 'delivered' },
    { user_telegram_id: 3, status: 'completed', order_type: 'topup' }, // to'ldirish — obuna emas
    { user_telegram_id: 4, status: 'waiting_payment', delivery_status: null }, // yetkazilmagan
  ];
  assert.deepEqual(summarizePublicCounts(orders), { buyers: 2, delivered: 3 });
  assert.deepEqual(summarizePublicCounts([]), { buyers: 0, delivered: 0 });
});

test('customersBaseFromSettings: ustun yo\'q yoki noto\'g\'ri bo\'lsa 1000', () => {
  assert.equal(DEFAULT_CUSTOMERS_BASE, 1000);
  assert.equal(customersBaseFromSettings(null), 1000, 'sozlamalar o\'qilmasa');
  assert.equal(customersBaseFromSettings({}), 1000, 'migratsiya qo\'llanmagan');
  assert.equal(customersBaseFromSettings({ public_customers_base: null }), 1000);
  assert.equal(customersBaseFromSettings({ public_customers_base: 'abc' }), 1000);
  assert.equal(customersBaseFromSettings({ public_customers_base: -5 }), 1000);
  assert.equal(customersBaseFromSettings({ public_customers_base: 1500 }), 1500);
  assert.equal(customersBaseFromSettings({ public_customers_base: 0 }), 0, 'egasi 0 qo\'ysa — faqat bot xaridorlari');
});

test('publicStats: mijozlar = bazaviy son + bot xaridorlari', () => {
  const counts = { buyers: 320, delivered: 450 };
  assert.deepEqual(publicStats(counts, {}), { customers: 1320, delivered: 450 });
  assert.deepEqual(publicStats(counts, { public_customers_base: 2000 }), { customers: 2320, delivered: 450 });
  assert.deepEqual(publicStats(null, null), { customers: 1000, delivered: 0 });
});
