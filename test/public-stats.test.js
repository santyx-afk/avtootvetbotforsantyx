const test = require('node:test');
const assert = require('node:assert/strict');
const { summarizePublicCounts } = require('../shared/public-stats');

test('summarizePublicCounts: mijozlar yetkazilgan xaridlardan sanaladi', () => {
  const orders = [
    { user_telegram_id: 1, status: 'completed', delivery_status: 'delivered' },
    { user_telegram_id: 1, status: 'completed', delivery_status: null },
    { user_telegram_id: 2, status: 'approved', delivery_status: 'delivered' },
    { user_telegram_id: 3, status: 'completed', order_type: 'topup' }, // to'ldirish — obuna emas
    { user_telegram_id: 4, status: 'waiting_payment', delivery_status: null }, // yetkazilmagan
  ];
  assert.deepEqual(summarizePublicCounts(orders), { customers: 2, delivered: 3 });
});

test('summarizePublicCounts: mijoz soni hech qachon obunadan oshmaydi', () => {
  const orders = Array.from({ length: 50 }, (_, i) => ({ user_telegram_id: i % 7, status: 'completed' }));
  const r = summarizePublicCounts(orders);
  assert.ok(r.customers <= r.delivered);
  assert.equal(r.customers, 7);
  assert.deepEqual(summarizePublicCounts([]), { customers: 0, delivered: 0 });
});
