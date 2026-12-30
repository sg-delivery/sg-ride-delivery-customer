// WhatsApp booking — Meta WhatsApp Cloud API webhook.
//
// Customer messages the business number -> bot collects pickup, drop-off,
// vehicle, sender/recipient details -> quotes with the same fare logic as
// the app (server/fare.js) -> on YES creates a cash delivery_orders row
// through actions.createWhatsAppOrder (same row builder as app bookings)
// and replies with the SG-##### reference.
//
// Env only, never hardcode: WHATSAPP_VERIFY_TOKEN (webhook verify),
// WHATSAPP_TOKEN (Graph API access token), WHATSAPP_PHONE_NUMBER_ID.
// Optional: WHATSAPP_APP_SECRET (verify X-Hub-Signature-256),
// WHATSAPP_GRAPH_VERSION (default v21.0).
// Conversation state is in memory keyed by wa_id (30-min expiry); a server
// restart mid-chat just means the customer starts again with "book".
const crypto = require('crypto');
const fare = require('./fare');

const VEHICLE_CHOICES = [
  ['ebike', 'E-bike (small parcel only)'],
  ['courier', 'Courier (small parcel)'],
  ['car', 'Car'],
  ['mpv', 'MPV'],
  ['van_1_7m', 'Van 1.7m'],
  ['van_2_4m', 'Van 2.4m'],
  ['lorry_10ft', 'Lorry 10ft'],
  ['lorry_14ft', 'Lorry 14ft'],
  ['lorry_24ft', 'Lorry 24ft'],
  ['bike_towing', 'Bike Towing'],
  ['car_towing', 'Car Towing'],
];

function money(cents) {
  return `S$${(cents / 100).toFixed(2)}`;
}

// Accept "1".."11", a vehicle label/key, or loose words ("van", "lorry 10").
function parseVehicle(text) {
  const t = String(text || '').trim().toLowerCase();
  if (!t) return null;
  const n = parseInt(t, 10);
  if (/^\d{1,2}$/.test(t) && n >= 1 && n <= VEHICLE_CHOICES.length) return VEHICLE_CHOICES[n - 1][0];
  if (/\bbike\b/.test(t) && /tow/.test(t)) return 'bike_towing';
  if (/\bcar\b/.test(t) && /tow/.test(t)) return 'car_towing';
  if (/lorry|truck/.test(t)) {
    if (/24/.test(t)) return 'lorry_24ft';
    if (/14/.test(t)) return 'lorry_14ft';
    return 'lorry_10ft';
  }
  if (/van/.test(t)) return /2\.?4/.test(t) ? 'van_2_4m' : 'van_1_7m';
  if (/mpv/.test(t)) return 'mpv';
  if (/e-?bike|electric bike|pab/.test(t)) return 'ebike';
  if (/courier|motor|bike/.test(t)) return 'courier';
  if (/\bcar\b/.test(t)) return 'car';
  const key = fare.normalizeVehicle(t);
  return fare.VEHICLES[key] && key !== 'car' ? key : null;
}

// SG phone: 8 digits starting 3/6/8/9, optional +65 / 65 prefix.
function parsePhone(text) {
  const digits = String(text || '').replace(/\D/g, '');
  const local = digits.startsWith('65') && digits.length === 10 ? digits.slice(2) : digits;
  return /^[3689]\d{7}$/.test(local) ? local : null;
}

// Template form, e.g.
//   Pickup: 8 Circular Road
//   Drop-off: 1 Tampines Central 5
//   Vehicle: Car
//   Sender: Jason 85499327
//   Recipient: Mary 91234567
//   Item: Documents
// Also "from <pickup> to <dropoff>".
function parseTemplate(text) {
  const out = {};
  const lines = String(text || '').split(/\r?\n/);
  let matched = 0;
  for (const line of lines) {
    const m = line.match(/^\s*(pick\s?-?up|from|drop\s?-?off|to|vehicle|sender|recipient|receiver|item|goods|promo|promotion|code)\s*[:\-]\s*(.+)$/i);
    if (!m) continue;
    const label = m[1].toLowerCase().replace(/[\s-]/g, '');
    const value = m[2].trim();
    if (!value) continue;
    matched++;
    if (label === 'pickup' || label === 'from') out.pickupText = value;
    else if (label === 'dropoff' || label === 'to') out.dropoffText = value;
    else if (label === 'vehicle') out.vehicle = parseVehicle(value) || undefined;
    else if (label === 'item' || label === 'goods') out.item = value;
    else if (label === 'promo' || label === 'promotion' || label === 'code') out.promoCode = value;
    else {
      const phone = parsePhone(value);
      const name = value.replace(/\+?65[\s-]?\d{4}[\s-]?\d{4}|\b[3689]\d{7}\b/g, '').replace(/[,()]/g, ' ').replace(/\s+/g, ' ').trim();
      if (label === 'sender') { if (name) out.senderName = name; if (phone) out.senderPhone = phone; }
      else { if (name) out.recipientName = name; if (phone) out.recipientPhone = phone; }
    }
  }
  if (!out.pickupText && !out.dropoffText) {
    const m = String(text || '').match(/\bfrom\s+(.+?)\s+to\s+(.+)$/i);
    if (m) { out.pickupText = m[1].trim(); out.dropoffText = m[2].trim(); matched += 2; }
  }
  return matched >= 2 ? out : null;
}

function vehicleMenu() {
  return VEHICLE_CHOICES.map(([key, label], i) => `${i + 1}. ${label}`).join('\n');
}

function createWhatsAppBot(deps = {}) {
  const send = deps.send || sendWhatsAppText;
  const searchAddress = deps.searchAddress || require('./search').searchAddress;
  const createBooking = deps.createBooking || ((fields) => require('./actions').createWhatsAppOrder(fields));
  const sessions = new Map(); // wa_id -> {step, data, updatedAt}
  const seenIds = new Set();
  const TTL_MS = 30 * 60 * 1000;

  async function resolveAddress(text) {
    try {
      const results = await searchAddress(text);
      if (results && results.length) {
        const r = results[0];
        return { address: r.address || text, lat: r.lat, lng: r.lng, matched: true };
      }
    } catch (e) { /* fall through to raw text */ }
    return { address: text, lat: null, lng: null, matched: false };
  }

  function quoteFor(data) {
    return fare.computeQuote({
      pickup: data.pickup, dropoff: data.dropoff,
      vehicle: data.vehicle, speed: 'regular', paymentMethod: 'Cash', promoCode: data.promoCode || '',
    });
  }

  function summary(data, quote) {
    return [
      'Please check your booking:',
      `Pickup: ${data.pickup.address}`,
      `Drop-off: ${data.dropoff.address}`,
      `Vehicle: ${quote.vehicleLabel}`,
      `Sender: ${data.senderName} (${data.senderPhone})`,
      `Recipient: ${data.recipientName} (${data.recipientPhone})`,
      `Item: ${data.item || 'Parcel'}`,
      `Distance: ${quote.distanceKm} km${quote.estimated ? ' (estimated)' : ''}`,
      ...(quote.discountCents > 0 ? [
        `Delivery fare: ${money(quote.fareCents)}`,
        `${quote.promoCode || 'SG15'} -15%: -${money(quote.discountCents)}`,
      ] : []),
      `Price: ${money(quote.totalCents)} cash on delivery`,
      '',
      'Reply YES to confirm booking, or NO to cancel.',
    ].join('\n');
  }

  // Next missing step, or 'confirm' when everything is collected.
  function nextStep(data) {
    if (!data.pickup) return 'pickup';
    if (!data.dropoff) return 'dropoff';
    if (!data.vehicle) return 'vehicle';
    if (!data.senderName) return 'senderName';
    if (!data.senderPhone) return 'senderPhone';
    if (!data.recipientName) return 'recipientName';
    if (!data.recipientPhone) return 'recipientPhone';
    if (!data.item) return 'item';
    if (data.promoCode === undefined) return 'promoCode';
    return 'confirm';
  }

  function prompt(step, data, waId) {
    switch (step) {
      case 'pickup': return 'SG Delivery booking 🚚\nWhat is the pickup address? (or send your location pin)';
      case 'dropoff': return `Pickup: ${data.pickup.address}\nWhat is the drop-off address? (or send a location pin)`;
      case 'vehicle': return `Which vehicle? Reply with the number:\n${vehicleMenu()}`;
      case 'senderName': return 'Sender name?';
      case 'senderPhone': return `Sender phone number? Reply SAME to use this WhatsApp number (${parsePhone(waId) || waId}).`;
      case 'recipientName': return 'Recipient name?';
      case 'recipientPhone': return 'Recipient phone number?';
      case 'item': return 'What item are we delivering? (e.g. documents, parcel, furniture)';
      case 'promoCode': return 'Promotion code? Reply SG15 for 15% off (1-31 Jan), NEWYEAR15 (28 Dec-1 Jan), or SKIP.';
      default: return '';
    }
  }

  async function advance(waId, session) {
    session.step = nextStep(session.data);
    if (session.step === 'confirm') {
      const quote = quoteFor(session.data);
      session.data.quote = quote;
      await send(waId, summary(session.data, quote));
    } else {
      await send(waId, prompt(session.step, session.data, waId));
    }
  }

  async function handleMessage(waId, text, location) {
    const now = Date.now();
    let session = sessions.get(waId);
    if (session && now - session.updatedAt > TTL_MS) { sessions.delete(waId); session = null; }
    const t = String(text || '').trim();
    const lower = t.toLowerCase();

    if (/^(cancel|stop|no)$/.test(lower) && session) {
      sessions.delete(waId);
      await send(waId, 'Booking cancelled. Reply BOOK anytime to start again.');
      return;
    }
    if (!session || /^(book|booking|hi|hello|hey|start)$/.test(lower)) {
      session = { step: 'pickup', data: {}, updatedAt: now };
      sessions.set(waId, session);
      // A template in the first message fills what it can.
      const tpl = parseTemplate(t);
      if (tpl) await applyTemplate(session, tpl);
      await advance(waId, session);
      return;
    }
    session.updatedAt = now;
    const data = session.data;

    // Template pasted mid-chat fills remaining fields.
    const tpl = parseTemplate(t);
    if (tpl && session.step !== 'confirm') {
      await applyTemplate(session, tpl);
      await advance(waId, session);
      return;
    }

    switch (session.step) {
      case 'pickup':
      case 'dropoff': {
        const key = session.step;
        if (location && Number.isFinite(location.lat)) {
          data[key] = { address: location.address || `${location.lat}, ${location.lng}`, lat: location.lat, lng: location.lng };
        } else if (t.length >= 3) {
          data[key] = await resolveAddress(t);
        } else {
          await send(waId, 'Please send the full address.');
          return;
        }
        break;
      }
      case 'vehicle': {
        const v = parseVehicle(t);
        if (!v) { await send(waId, `Please reply with a number:\n${vehicleMenu()}`); return; }
        data.vehicle = v;
        break;
      }
      case 'senderName':
        if (t.length < 2) { await send(waId, 'Please send the sender name.'); return; }
        data.senderName = t;
        break;
      case 'senderPhone': {
        const phone = /^same$/i.test(t) ? parsePhone(waId) : parsePhone(t);
        if (!phone) { await send(waId, 'Please send a valid Singapore phone number, or SAME.'); return; }
        data.senderPhone = phone;
        break;
      }
      case 'recipientName':
        if (t.length < 2) { await send(waId, 'Please send the recipient name.'); return; }
        data.recipientName = t;
        break;
      case 'recipientPhone': {
        const phone = parsePhone(t);
        if (!phone) { await send(waId, 'Please send a valid Singapore phone number for the recipient.'); return; }
        data.recipientPhone = phone;
        break;
      }
      case 'item':
        data.item = t || 'Parcel';
        break;
      case 'promoCode': {
        if (/^skip|none$/i.test(t)) { data.promoCode = ''; break; }
        const info = fare.promoInfo(t);
        if (!info.valid) {
          await send(waId, `${info.message}\nReply the correct code, or SKIP to book without discount.`);
          return;
        }
        data.promoCode = info.code;
        break;
      }
      case 'confirm': {
        if (/^(yes|y|confirm|ok)$/.test(lower)) {
          try {
            const result = await createBooking({
              pickup: data.pickup, dropoff: data.dropoff, vehicle: data.vehicle,
              senderName: data.senderName, senderPhone: data.senderPhone,
              recipientName: data.recipientName, recipientPhone: data.recipientPhone,
              itemType: data.item || 'Parcel', promoCode: data.promoCode || '', waId,
            });
            sessions.delete(waId);
            await send(waId, `✅ Booking confirmed! Order ${result.sgNumber}\n${data.pickup.address} → ${data.dropoff.address}\nPrice: ${money(result.totalCents)} cash on delivery.\nA driver will be assigned soon. Thank you!`);
          } catch (e) {
            console.error('[whatsapp] booking failed:', e.message);
            await send(waId, 'Sorry, booking failed. Please reply YES to try again, or NO to cancel.');
          }
          return;
        }
        await send(waId, 'Reply YES to confirm booking, or NO to cancel.');
        return;
      }
      default:
        break;
    }
    await advance(waId, session);
  }

  async function applyTemplate(session, tpl) {
    const data = session.data;
    if (tpl.pickupText && !data.pickup) data.pickup = await resolveAddress(tpl.pickupText);
    if (tpl.dropoffText && !data.dropoff) data.dropoff = await resolveAddress(tpl.dropoffText);
    if (tpl.vehicle) data.vehicle = tpl.vehicle;
    if (tpl.senderName) data.senderName = tpl.senderName;
    if (tpl.senderPhone) data.senderPhone = tpl.senderPhone;
    if (tpl.recipientName) data.recipientName = tpl.recipientName;
    if (tpl.recipientPhone) data.recipientPhone = tpl.recipientPhone;
    if (tpl.item) data.item = tpl.item;
    if (tpl.promoCode !== undefined) data.promoCode = tpl.promoCode;
  }

  // Meta webhook payload -> handle each inbound message once.
  async function handleWebhook(body) {
    const entries = (body && body.entry) || [];
    for (const entry of entries) {
      for (const change of entry.changes || []) {
        const value = change.value || {};
        for (const msg of value.messages || []) {
          if (msg.id) {
            if (seenIds.has(msg.id)) continue;
            seenIds.add(msg.id);
            if (seenIds.size > 1000) seenIds.clear();
          }
          const waId = msg.from;
          if (!waId) continue;
          let text = '';
          let location = null;
          if (msg.type === 'text') text = (msg.text && msg.text.body) || '';
          else if (msg.type === 'interactive') {
            const i = msg.interactive || {};
            text = (i.button_reply && (i.button_reply.title || i.button_reply.id))
              || (i.list_reply && (i.list_reply.title || i.list_reply.id)) || '';
          } else if (msg.type === 'button') text = (msg.button && msg.button.text) || '';
          else if (msg.type === 'location' && msg.location) {
            location = {
              lat: Number(msg.location.latitude), lng: Number(msg.location.longitude),
              address: msg.location.address || msg.location.name || '',
            };
          } else {
            await send(waId, 'Reply BOOK to book a delivery with SG Delivery 🚚');
            continue;
          }
          await handleMessage(waId, text, location);
        }
      }
    }
  }

  return { handleMessage, handleWebhook, sessions };
}

// Graph API send. Env only; if not configured, log and skip (webhook still
// answers 200 so Meta does not retry-storm before setup is finished).
async function sendWhatsAppText(to, body) {
  const token = (process.env.WHATSAPP_TOKEN || '').trim();
  const phoneNumberId = (process.env.WHATSAPP_PHONE_NUMBER_ID || '').trim();
  if (!token || !phoneNumberId) {
    console.log('[whatsapp] WHATSAPP_TOKEN / WHATSAPP_PHONE_NUMBER_ID not set — reply not sent.');
    return null;
  }
  const version = (process.env.WHATSAPP_GRAPH_VERSION || 'v21.0').trim();
  const res = await fetch(`https://graph.facebook.com/${version}/${phoneNumberId}/messages`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      messaging_product: 'whatsapp', recipient_type: 'individual',
      to: String(to).replace(/\D/g, ''), type: 'text', text: { body },
    }),
    signal: AbortSignal.timeout(10000),
  });
  if (!res.ok) {
    const detail = await res.text().catch(() => '');
    console.error(`[whatsapp] send failed ${res.status}: ${detail.slice(0, 300)}`);
    return null;
  }
  return res.json().catch(() => null);
}

function verifySignature(req) {
  const secret = (process.env.WHATSAPP_APP_SECRET || '').trim();
  if (!secret) return true; // optional until configured
  const header = req.get('x-hub-signature-256') || '';
  if (!req.rawBody || !header.startsWith('sha256=')) return false;
  const expected = crypto.createHmac('sha256', secret).update(req.rawBody).digest('hex');
  const given = header.slice('sha256='.length);
  return given.length === expected.length
    && crypto.timingSafeEqual(Buffer.from(given), Buffer.from(expected));
}

const defaultBot = createWhatsAppBot();

function registerWhatsAppRoutes(app) {
  app.get('/api/whatsapp/webhook', (req, res) => {
    const mode = req.query['hub.mode'];
    const token = req.query['hub.verify_token'];
    const challenge = req.query['hub.challenge'];
    const expected = (process.env.WHATSAPP_VERIFY_TOKEN || '').trim();
    if (mode === 'subscribe' && expected && token === expected) {
      return res.status(200).send(String(challenge || ''));
    }
    return res.status(403).send('Forbidden');
  });

  app.post('/api/whatsapp/webhook', (req, res) => {
    if (!verifySignature(req)) return res.status(403).json({ ok: false });
    // Ack fast; Meta retries on slow/non-200. Handle in background.
    res.status(200).json({ ok: true });
    defaultBot.handleWebhook(req.body || {}).catch((e) => {
      console.error('[whatsapp] webhook error:', e.message);
    });
  });
}

module.exports = {
  registerWhatsAppRoutes,
  createWhatsAppBot,
  sendWhatsAppText,
  parseVehicle,
  parsePhone,
  parseTemplate,
  VEHICLE_CHOICES,
};
