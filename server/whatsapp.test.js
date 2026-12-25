// Simulated WhatsApp webhook tests: mock send/search/booking, no network.
// Run: node server/whatsapp.test.js
const assert = require('assert');
const { createWhatsAppBot, parseVehicle, parsePhone, parseTemplate } = require('./whatsapp');

function payload(from, text, id) {
  return { entry: [{ changes: [{ value: { messages: [{ from, id: id || `m${Math.random()}`, type: 'text', text: { body: text } }] } }] }] };
}

async function main() {
  // parsers
  assert.strictEqual(parseVehicle('3'), 'car');
  assert.strictEqual(parseVehicle('van 2.4m'), 'van_2_4m');
  assert.strictEqual(parseVehicle('lorry'), 'lorry_10ft');
  assert.strictEqual(parsePhone('+65 9123 4567'), '91234567');
  assert.strictEqual(parsePhone('123'), null);
  const tpl = parseTemplate('Pickup: 8 Circular Road\nDrop-off: Tampines\nVehicle: Car\nSender: Jason 85499327\nRecipient: Mary 91234567\nItem: Documents');
  assert.strictEqual(tpl.pickupText, '8 Circular Road');
  assert.strictEqual(tpl.senderPhone, '85499327');
  assert.strictEqual(tpl.recipientName, 'Mary');

  const sent = [];
  const bookings = [];
  const bot = createWhatsAppBot({
    send: async (to, body) => { sent.push({ to, body }); },
    searchAddress: async (q) => [{ address: `${q}, SINGAPORE`, lat: 1.29, lng: 103.85 }],
    createBooking: async (fields) => {
      bookings.push(fields);
      return { sgNumber: 'SG-00099', totalCents: 1648 };
    },
  });
  const wa = '6581234567';
  const say = async (text) => { await bot.handleWebhook(payload(wa, text)); return sent[sent.length - 1].body; };

  assert.match(await say('book'), /pickup address/i);
  assert.match(await say('8 Circular Road'), /drop-off address/i);
  assert.match(await say('1 Tampines Central 5'), /Which vehicle/);
  assert.match(await say('3'), /Sender name/);
  assert.match(await say('Jason'), /Sender phone/);
  assert.match(await say('SAME'), /Recipient name/);
  assert.match(await say('Mary'), /Recipient phone/);
  assert.match(await say('91234567'), /What item/);
  assert.match(await say('Documents'), /Promotion code/);
  const summary = await say('SKIP');
  assert.match(summary, /Please check your booking/);
  assert.match(summary, /Price: S\$\d+\.\d\d cash/);
  assert.match(summary, /Sender: Jason \(81234567\)/);
  const done = await say('YES');
  assert.match(done, /Booking confirmed! Order SG-00099/);
  assert.strictEqual(bookings.length, 1);
  assert.strictEqual(bookings[0].vehicle, 'car');
  assert.strictEqual(bookings[0].recipientPhone, '91234567');

  // Template in one message -> promo prompt, SKIP -> summary, then cancel.
  const wa2 = '6591234567';
  await bot.handleWebhook(payload(wa2,
    'Pickup: 8 Circular Road\nDrop-off: 1 Tampines Central 5\nVehicle: Van 1.7m\nSender: Jason 85499327\nRecipient: Mary 91234567\nItem: Boxes'));
  assert.match(sent[sent.length - 1].body, /Promotion code/);
  await bot.handleWebhook(payload(wa2, 'WRONG'));
  assert.match(sent[sent.length - 1].body, /not valid.*No discount/);
  await bot.handleWebhook(payload(wa2, 'SKIP'));
  assert.match(sent[sent.length - 1].body, /Please check your booking/);
  assert.match(sent[sent.length - 1].body, /Van 1\.7m/);
  await bot.handleWebhook(payload(wa2, 'NO'));
  assert.match(sent[sent.length - 1].body, /cancelled/);
  assert.strictEqual(bookings.length, 1);

  // Duplicate message id handled once.
  const before = sent.length;
  const dup = payload('6580001111', 'book', 'dup-1');
  await bot.handleWebhook(dup);
  await bot.handleWebhook(dup);
  assert.strictEqual(sent.length, before + 1);

  console.log('whatsapp tests passed');
}

main().catch((e) => { console.error(e); process.exit(1); });
