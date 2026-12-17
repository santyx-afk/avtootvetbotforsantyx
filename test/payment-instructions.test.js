const test = require('node:test');
const assert = require('node:assert/strict');
const { autoPaymentInstructionsText } = require('../shared/messages.js');

const base = { settings: { seller_card_number: '4067 0700 0000 0000', seller_display_name: 'Test' } };

test('to\'lov xabari: avval karta, keyin summa; oxirgi 3 raqam ajratilgan', () => {
  const text = autoPaymentInstructionsText({ ...base, order: { order_number: 'A1', unique_price: 100523 } });
  assert.ok(text.indexOf('Kartani nusxalang') < text.indexOf('Summani nusxalang'));
  assert.match(text, /<b>100 <u>523<\/u> UZS<\/b>/);
  assert.match(text, /100\s000 UZS emas, aynan 100\s523 UZS/);
  assert.match(text, /Click, Payme/);
});

test('to\'lov xabari: oxiri 000 bo\'lsa "emas" misoli chiqmaydi', () => {
  const text = autoPaymentInstructionsText({ ...base, order: { unique_price: 46000 } });
  assert.match(text, /<b>46 <u>000<\/u> UZS<\/b>/);
  assert.doesNotMatch(text, /emas, aynan/);
});

test('to\'lov xabari: Click/Payme izohi karta ostida, summadan oldin', () => {
  const text = autoPaymentInstructionsText({ ...base, order: { unique_price: 100523 } });
  const hint = text.indexOf('Click, Payme');
  assert.ok(hint > text.indexOf('Karta egasi') && hint < text.indexOf('Summani nusxalang'));
});
