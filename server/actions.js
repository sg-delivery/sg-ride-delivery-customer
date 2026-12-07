// All API actions — delivery (SPEC §5) + GoRideSG rides, plus the HitPay /
// AI settings endpoints (SPEC §5 items 7 and 12). Every action is POST
// /api/<camelCaseName> with a JSON body, returning {ok:true, ...} or
// {ok:false, error:"..."}.
const sb = require('./supabase');
const store = require('./store');
const auth = require('./auth');
const fare = require('./fare');
const rideFare = require('./rideFare');
const search = require('./search');
const hitpay = require('./hitpay');
const ai = require('./ai');

function err(message, status = 400) {
  const e = new Error(message);
  e.status = status;
  throw e;
}

function requireFields(body, fields) {
  for (const f of fields) {
    if (body[f] === undefined || body[f] === null || String(body[f]).trim() === '') {
      err(`Please fill in ${f}.`);
    }
  }
}

function tokenFrom(body) {
  return body.token || body.customerToken || '';
}

async function requireCustomer(body) {
  const session = await auth.verifySession(tokenFrom(body));
  if (!session) err('Your session has expired. Please sign in again.', 401);
  const rows = await sb.get('delivery_customers', {
    select: 'id,name,phone,email',
    id: `eq.${session.account_id}`,
    limit: '1',
  });
  if (!rows || !rows.length) err('Your account could not be found. Please sign in again.', 401);
  return { customer: rows[0], session };
}

// --- SG order numbers: creation rank, 1-based, by created_at asc, id asc ---
async function orderIdRank() {
  const rows = await sb.get('delivery_orders', {
    select: 'id',
    order: 'created_at.asc,id.asc',
    limit: '10000',
  });
  const map = new Map();
  (rows || []).forEach((r, i) => map.set(r.id, i + 1));
  return map;
}

function sgNumber(n) {
  return `SG-${String(n).padStart(5, '0')}`;
}

async function resolveSgId(numericId) {
  const n = parseInt(numericId, 10);
  if (!Number.isFinite(n) || n < 1) err('That order number is not valid.');
  const rows = await sb.get('delivery_orders', {
    select: 'id',
    order: 'created_at.asc,id.asc',
    limit: '10000',
  });
  const row = (rows || [])[n - 1];
  if (!row) err('That order could not be found.');
  return { uuid: row.id, rank: n };
}

async function getOrderByUuid(uuid) {
  const rows = await sb.get('delivery_orders', { select: '*', id: `eq.${uuid}`, limit: '1' });
  if (!rows || !rows.length) err('That order could not be found.');
  return rows[0];
}

// Split a unit like "#09-453", "#453", "Level 09" or "09-453" (or separate
// level/unit fields) into level/unit. The client sends the composed form
// inside address objects AND flat pickupLevel/pickupUnit fields — both are
// accepted; buildOrderRow prefers the flat fields when present.
function splitLevelUnit(addr) {
  if (!addr) return { level: null, unit: null };
  if (addr.level || addr.unit) {
    let level = addr.level || null;
    let unit = addr.unit || null;
    if (unit && !level) {
      const u = String(unit).trim().replace(/^#/, '');
      if (/^\d+\s*-\s*\d+$/.test(u)) {
        const [l, uu] = u.split('-');
        level = l.trim(); unit = uu.trim();
      } else {
        unit = u;
      }
    }
    if (level && /^level\s+/i.test(String(level))) level = String(level).replace(/^level\s+/i, '').trim();
    if (unit && /^level\s+/i.test(String(unit))) {
      level = String(unit).replace(/^level\s+/i, '').trim();
      unit = null;
    }
    return { level: level ? String(level) : null, unit: unit ? String(unit) : null };
  }
  return { level: null, unit: null };
}

function photoUrl(row, urlCol, pathCol, proofCol) {
  if (row[urlCol]) return row[urlCol];
  if (row[pathCol]) return sb.publicPhotoUrl(row[pathCol]);
  if (row[proofCol]) return sb.publicPhotoUrl(row[proofCol]);
  return null;
}

function shapeOrder(row, rank, driverLoc) {
  const priceCents = row.price != null ? Math.round(Number(row.price) * 100) : null;
  const fareCents = row.fare_cents != null ? row.fare_cents : priceCents;
  const isCard = String(row.payment_method || '').toLowerCase() === 'card';
  const cardFeeCents = isCard && priceCents != null && fareCents != null ? Math.max(0, priceCents - fareCents) : 0;
  return {
    id: row.id,
    sgId: rank,
    sgNumber: sgNumber(rank),
    status: row.status,
    pickupAddress: row.pickup_address,
    dropoffAddress: row.dropoff_address,
    pickupLevel: row.pickup_level,
    pickupUnit: row.pickup_unit,
    dropoffLevel: row.dropoff_level,
    dropoffUnit: row.dropoff_unit,
    pickupLat: row.pickup_lat,
    pickupLng: row.pickup_lng,
    dropoffLat: row.dropoff_lat,
    dropoffLng: row.dropoff_lng,
    stops: row.stops || [],
    vehicle: row.vehicle,
    deliverySpeed: row.delivery_speed || 'regular',
    fareCents,
    cardFeeCents,
    totalCents: priceCents,
    price: row.price,
    paymentMethod: row.payment_method,
    paymentGateway: row.payment_gateway,
    paymentReference: row.payment_reference,
    paymentStatus: row.payment_status,
    cardBrand: row.card_brand,
    cardLast4: row.card_last4,
    senderName: row.sender_name,
    senderPhone: row.sender_phone,
    recipientName: row.recipient_name || row.receiver_name,
    recipientPhone: row.recipient_phone || row.receiver_phone,
    driverName: row.driver_name,
    driverPhone: row.driver_phone,
    driverVehicle: row.driver_vehicle,
    driverPlate: row.driver_plate,
    driverLat: driverLoc ? driverLoc.lat : null,
    driverLng: driverLoc ? driverLoc.lng : null,
    // When the driver's last shared location was recorded (ISO string).
    // The client shows this as "Driver location updated … ago" and dims
    // the map pin once it is stale; null when no location is on file.
    driverLocUpdatedAt: driverLoc && driverLoc.updated_at ? String(driverLoc.updated_at) : null,
    pickupPhotoUrl: photoUrl(row, 'pickup_photo_url', 'pickup_photo_path', 'proof_pickup_photo'),
    dropoffPhotoUrl: photoUrl(row, 'dropoff_photo_url', 'dropoff_photo_path', 'proof_dropoff_photo'),
    distanceKm: row.distance_km,
    estimatedTime: row.estimated_time,
    scheduledAt: row.scheduled_at,
    acceptedAt: row.accepted_at,
    pickedUpAt: row.picked_up_at,
    deliveredAt: row.delivered_at,
    cancelledBy: row.cancelled_by,
    cancelReason: row.cancel_reason,
    createdAt: row.created_at,
  };
}

// Build the delivery_orders row for a booking. `payment` carries the
// gateway/reference/brand/last4/status for the chosen payment method.
function buildOrderRow({ customer, fields, quote, payment }) {
  const pickup = fields.pickup || {};
  const dropoff = fields.dropoff || {};
  const stops = Array.isArray(fields.stops) ? fields.stops.slice(0, 3) : [];
  // Flat level/unit fields (sent by the client alongside the address
  // objects) win; otherwise parse the composed unit in the address object.
  const pLU = (fields.pickupLevel !== undefined || fields.pickupUnit !== undefined)
    ? splitLevelUnit({ level: fields.pickupLevel, unit: fields.pickupUnit })
    : splitLevelUnit(pickup);
  const dLU = (fields.dropoffLevel !== undefined || fields.dropoffUnit !== undefined)
    ? splitLevelUnit({ level: fields.dropoffLevel, unit: fields.dropoffUnit })
    : splitLevelUnit(dropoff);
  const scheduledAt = fields.scheduleType === 'later' && fields.scheduledAt ? fields.scheduledAt : null;
  return {
    customer_id: customer.id,
    customer_name: customer.name,
    customer_phone: customer.phone,
    pickup_address: pickup.address,
    dropoff_address: dropoff.address,
    pickup_lat: pickup.lat != null ? Number(pickup.lat) : null,
    pickup_lng: pickup.lng != null ? Number(pickup.lng) : null,
    dropoff_lat: dropoff.lat != null ? Number(dropoff.lat) : null,
    dropoff_lng: dropoff.lng != null ? Number(dropoff.lng) : null,
    pickup_level: pLU.level,
    pickup_unit: pLU.unit,
    dropoff_level: dLU.level,
    dropoff_unit: dLU.unit,
    sender_name: fields.senderName,
    sender_phone: auth.normalizePhone(fields.senderPhone),
    recipient_name: fields.recipientName,
    recipient_phone: auth.normalizePhone(fields.recipientPhone),
    receiver_name: fields.recipientName,
    receiver_phone: auth.normalizePhone(fields.recipientPhone),
    vehicle: quote.vehicle,
    vehicle_type: null,
    status: 'searching',
    payment_method: fields.paymentMethod,
    price: Number((quote.totalCents / 100).toFixed(2)),
    fare_cents: quote.fareCents,
    delivery_speed: quote.speed,
    distance_km: quote.distanceKm,
    stops: stops.map((s) => ({ address: s.address, lat: s.lat, lng: s.lng, unit: s.unit || null })),
    item_description: fields.itemType || 'Parcel',
    scheduled_at: scheduledAt,
    pickup_at: scheduledAt,
    payment_gateway: payment.gateway || null,
    payment_reference: payment.reference || null,
    payment_status: payment.status || null,
    card_brand: payment.brand || null,
    card_last4: payment.last4 || null,
    // NOTE: booking notes are accepted but deliberately NOT stored (SPEC §3).
  };
}

async function insertOrderAndRank(row) {
  const inserted = await sb.post('delivery_orders', row);
  const created = inserted && inserted[0] ? inserted[0] : await getOrderByUuid(row.id);
  const rankMap = await orderIdRank();
  const rank = rankMap.get(created.id);
  return { order: created, rank };
}

// HitPay credentials — EFFECTIVE pair, env vars first, store as fallback.
// Render env vars HITPAY_API_KEY / HITPAY_SALT win over the in-app store
// values (server/data/store.json lives on the server disk and is wiped on
// every redeploy, so a key saved only in the store does not survive an
// update). If either env var is set, the env pair is authoritative and
// must be complete — a half-set env pair does NOT fall back to the store.
// With both env vars absent, the store pair is used (both halves must be
// present). Whitespace is trimmed. Never returns the salt to callers that
// only need the key; the full pair is server-side only.
function hitpayCredentials() {
  const envKey = (process.env.HITPAY_API_KEY || '').trim();
  const envSalt = (process.env.HITPAY_SALT || '').trim();
  if (envKey || envSalt) {
    return envKey && envSalt
      ? { apiKey: envKey, salt: envSalt, source: 'env' }
      : { apiKey: '', salt: '', source: 'none' };
  }
  const storeKey = String(store.get('hitpay_api_key') || '').trim();
  const storeSalt = String(store.get('hitpay_salt') || '').trim();
  if (storeKey && storeSalt) return { apiKey: storeKey, salt: storeSalt, source: 'store' };
  return { apiKey: '', salt: '', source: 'none' };
}

function hitpayConnected() {
  const c = hitpayCredentials();
  return Boolean(c.apiKey && c.salt);
}

// ============================ Auth / account ============================

async function loginCustomer(body) {
  requireFields(body, ['loginId', 'password']);
  const row = await auth.findCustomerByLoginId(body.loginId);
  if (!row) err('No account was found for that phone number or email.');
  const hash = auth.hashPassword(row.phone, body.password);
  if (hash !== row.password_hash) err('The password is incorrect. Please try again.', 401);
  const { token } = await auth.createSession(row.id);
  return { customer: auth.publicCustomer(row), token };
}

async function registerCustomer(body) {
  requireFields(body, ['name', 'phone', 'email', 'password']);
  if (String(body.password).length < 6) err('Your password must be at least 6 characters.');
  const phone = auth.normalizePhone(body.phone);
  const email = auth.normalizeEmail(body.email);
  if (!phone) err('Please enter a phone number.');
  if (!/^\S+@\S+\.\S+$/.test(email)) err('Please enter a valid email address.');
  const existing = await sb.get('delivery_customers', {
    select: 'id,phone,email',
    or: `(phone.eq.${phone},email.eq.${email})`,
    limit: '2',
  });
  if (existing && existing.length) {
    const dup = existing[0];
    err(dup.phone === phone ? 'An account with that phone number already exists. Try signing in instead.' : 'An account with that email already exists. Try signing in instead.');
  }
  const inserted = await sb.post('delivery_customers', {
    name: String(body.name).trim(),
    phone,
    email,
    password_hash: auth.hashPassword(phone, body.password),
  });
  const row = inserted && inserted[0] ? inserted[0] : await auth.findCustomerByLoginId(phone);
  const { token } = await auth.createSession(row.id);
  return { customer: auth.publicCustomer(row), token };
}

async function resetCustomerPassword(body) {
  requireFields(body, ['loginId', 'newPassword']);
  if (String(body.newPassword).length < 6) err('Your new password must be at least 6 characters.');
  const row = await auth.findCustomerByLoginId(body.loginId);
  if (!row) err('No account was found for that phone number or email.');
  await sb.patch('delivery_customers', {
    password_hash: auth.hashPassword(row.phone, body.newPassword),
  }, { id: `eq.${row.id}` });
  // Log straight in with the new password, like the live app.
  const { token } = await auth.createSession(row.id);
  return { customer: auth.publicCustomer(row), token };
}

async function logoutCustomer(body) {
  const token = tokenFrom(body);
  if (token) await auth.deleteSession(token);
  return { loggedOut: true };
}

async function deleteCustomerAccount(body) {
  const { customer } = await requireCustomer(body);
  requireFields(body, ['password']);
  const rows = await sb.get('delivery_customers', {
    select: 'id,phone,password_hash',
    id: `eq.${customer.id}`,
    limit: '1',
  });
  const row = rows && rows[0];
  if (!row) err('Your account could not be found.', 401);
  if (auth.hashPassword(row.phone, body.password) !== row.password_hash) {
    err('The password is incorrect. Your account was not deleted.', 401);
  }
  // Anonymise past orders (orders, fares, addresses, payment ref/brand/last4
  // and recipient details stay); clear only the customer's own fields.
  await sb.patch('delivery_orders', {
    customer_id: null, customer_name: null, sender_name: null, sender_phone: null,
  }, { customer_id: `eq.${customer.id}` });
  // Delete the Message Admin conversation + its messages.
  const convs = await sb.get('delivery_admin_conversations', {
    select: 'id',
    participant_role: 'eq.customer',
    participant_id: `eq.${customer.id}`,
  });
  for (const c of convs || []) {
    await sb.del('delivery_admin_messages', { conversation_id: `eq.${c.id}` });
    await sb.del('delivery_admin_conversations', { id: `eq.${c.id}` });
  }
  await auth.deleteSessionsForAccount(customer.id);
  await sb.del('delivery_customers', { id: `eq.${customer.id}` });
  return { deleted: true };
}

// ============================ Supabase setup ============================

async function getSupabaseSettings() {
  const key = sb.getKey();
  const configured = Boolean(key);
  let connected = false;
  if (configured) {
    try { connected = await sb.probe(); } catch (e) { connected = false; }
  }
  return { configured, connected, projectUrl: sb.SUPABASE_URL, keyHint: sb.keyHint(key) };
}

async function saveSupabaseKey(body) {
  requireFields(body, ['key']);
  const key = String(body.key).trim();
  const verdict = sb.classifyKey(key);
  if (!verdict.ok) err(verdict.message);
  // A saved key can only be replaced from setup mode (no key configured)
  // or by the SUPABASE_PUBLISHABLE_KEY env var taking precedence. This is
  // deliberate: the setup screen is the one place a key is entered, and a
  // signed-in customer must not be able to re-point the app at another
  // project. To change a saved key, delete server/data/store.json (or set
  // the env var) and save again on the setup screen.
  if (sb.getKey() && !process.env.SUPABASE_PUBLISHABLE_KEY) {
    err('A Supabase key is already saved. To change it, remove the saved key (delete server/data/store.json on the server, or set the SUPABASE_PUBLISHABLE_KEY environment variable) and save the new key on the setup screen.');
  }
  let accepted = false;
  try {
    accepted = await sb.probe(key);
  } catch (e) {
    err(`Supabase could not be reached to test the key: ${e.message}`);
  }
  if (!accepted) err('Supabase did not accept that key. Please check it is the Publishable key for this project and try again.');
  store.save({ supabase_publishable_key: key });
  return { configured: true, connected: true, projectUrl: sb.SUPABASE_URL, keyHint: sb.keyHint(key) };
}

// ============================ Booking ============================

async function getQuote(body) {
  if (!body.pickup || !body.pickup.address || !body.dropoff || !body.dropoff.address) {
    err('Please enter a pickup and a drop-off address.');
  }
  const stops = Array.isArray(body.stops) ? body.stops : [];
  if (stops.length > 3) err('You can add at most 3 stops.');
  // getQuote carries no paymentMethod (the client asks for the quote for
  // the selected speed, then applies the card fee itself for Card). Return
  // the fee-inclusive figures: cardFeeCents is the card fee, totalCents is
  // fare + fee, totalCashCents is the fare alone.
  return fare.computeQuote({
    pickup: body.pickup,
    stops,
    dropoff: body.dropoff,
    vehicle: body.vehicle,
    addons: body.addons || [],
    speed: body.speed || 'regular',
    paymentMethod: 'Card',
  });
}

function validateBookingFields(body) {
  requireFields(body, ['pickup', 'dropoff', 'vehicle', 'senderName', 'senderPhone', 'recipientName', 'recipientPhone', 'paymentMethod']);
  if (!body.pickup.address || !body.dropoff.address) err('Please enter a pickup and a drop-off address.');
  const stops = Array.isArray(body.stops) ? body.stops : [];
  if (stops.length > 3) err('You can add at most 3 stops.');
  if (!['Cash', 'Card', 'Wallet'].includes(body.paymentMethod)) err('Please choose Cash, Card or Wallet.');
  if (body.scheduleType && !['now', 'later'].includes(body.scheduleType)) err('Please choose Pick-up now or Schedule for later.');
  if (body.scheduleType === 'later' && !body.scheduledAt) err('Please choose a scheduled pickup time.');
  return stops;
}

async function createOrder(body) {
  const { customer } = await requireCustomer(body);
  validateBookingFields(body);
  const quote = fare.computeQuote({
    pickup: body.pickup,
    stops: body.stops || [],
    dropoff: body.dropoff,
    vehicle: body.vehicle,
    addons: body.addons || [],
    speed: body.speed || 'regular',
    paymentMethod: body.paymentMethod,
  });
  let payment = { gateway: null, reference: null, status: null, brand: null, last4: null };
  if (body.paymentMethod === 'Card') {
    if (hitpayConnected()) {
      err('Card payments go through HitPay checkout. Please use the HitPay payment flow instead of placing the order directly.');
    }
    // In-app card recording only: validate, keep brand + last 4 only.
    const number = String(body.cardNumber || '').replace(/\D/g, '');
    if (!auth.luhnOk(number)) err('That card number does not look valid. Please check it and try again.');
    if (!auth.expiryValid(body.cardExpiry)) err('That card expiry date is not valid or has passed. Use MM/YY.');
    if (!/^\d{3,4}$/.test(String(body.cardCvc || ''))) err('Please enter the 3–4 digit CVC from the back of the card.');
    payment = {
      gateway: 'HitPay',
      reference: hitpay.newReference(),
      status: 'paid',
      brand: auth.cardBrand(number),
      last4: number.slice(-4),
    };
  }
  const row = buildOrderRow({ customer, fields: body, quote, payment });
  const { order, rank } = await insertOrderAndRank(row);
  return {
    orderId: order.id,
    sgId: rank,
    sgNumber: sgNumber(rank),
    fareCents: quote.fareCents,
    cardFeeCents: quote.cardFeeCents,
    totalCents: quote.totalCents,
    distanceKm: quote.distanceKm,
    status: 'searching',
  };
}

// ============================ HitPay ============================

async function getPaymentGatewayStatus() {
  return { hitpayConnected: hitpayConnected() };
}

async function saveHitPayCredentials(body) {
  requireFields(body, ['apiKey', 'salt']);
  const apiKey = String(body.apiKey).trim();
  const salt = String(body.salt).trim();
  try {
    await hitpay.testCredentials(apiKey);
  } catch (e) {
    err(`HitPay did not accept that API key (${e.message}). Please check the key and try again.`);
  }
  store.save({ hitpay_api_key: apiKey, hitpay_salt: salt });
  return { hitpayConnected: true, hitpayConfigured: true, keyHint: apiKey.slice(-4) };
}

async function getHitPaySettings() {
  const creds = hitpayCredentials();
  return {
    hitpayConfigured: hitpayConnected(),
    hitpayConnected: hitpayConnected(),
    keyHint: creds.apiKey ? creds.apiKey.slice(-4) : '',
    saltSet: Boolean(creds.salt),
  };
}

async function removeHitPayCredentials() {
  store.save({ hitpay_api_key: '', hitpay_salt: '' });
  // Env vars, if set, still connect HitPay — report the effective state.
  return { hitpayConnected: hitpayConnected() };
}

async function startHitPayPayment(body) {
  const { customer } = await requireCustomer(body);
  validateBookingFields(body);
  if (body.paymentMethod !== 'Card') err('HitPay checkout is only for card payments.');
  if (!hitpayConnected()) err('HitPay is not connected yet. Save the HitPay API key and salt in settings first, or pay by cash or wallet.');
  if (!body.redirectUrl) err('A return URL is required for HitPay checkout.');
  const quote = fare.computeQuote({
    pickup: body.pickup,
    stops: body.stops || [],
    dropoff: body.dropoff,
    vehicle: body.vehicle,
    addons: body.addons || [],
    speed: body.speed || 'regular',
    paymentMethod: 'Card',
  });
  const reference = hitpay.newReference();
  let req;
  try {
    req = await hitpay.createPaymentRequest(hitpayCredentials().apiKey, {
      amountCents: quote.totalCents,
      reference,
      redirectUrl: body.redirectUrl,
      name: customer.name,
      email: customer.email,
    });
  } catch (e) {
    err(`HitPay could not start the payment (${e.message}). Please try again or pay by cash.`);
  }
  if (!req || !req.id || !req.url) err('HitPay did not return a checkout link. Please try again.');
  const pending = store.get('hitpay_pending') || {};
  pending[req.id] = {
    booking: body,
    customerId: customer.id,
    amountCents: quote.totalCents,
    fareCents: quote.fareCents,
    cardFeeCents: quote.cardFeeCents,
    reference,
    createdAt: new Date().toISOString(),
  };
  store.save({ hitpay_pending: pending });
  return { checkoutUrl: req.url, paymentRequestId: req.id };
}

async function completeHitPayPayment(body) {
  requireFields(body, ['paymentRequestId']);
  const { customer } = await requireCustomer(body);
  const requestId = String(body.paymentRequestId);
  // Idempotent: if the order already exists for this payment request, return it.
  const existing = await sb.get('delivery_orders', {
    select: '*',
    payment_reference: `eq.${requestId}`,
    limit: '1',
  });
  if (existing && existing.length) {
    const rankMap = await orderIdRank();
    const rank = rankMap.get(existing[0].id);
    return { orderId: existing[0].id, sgId: rank, sgNumber: sgNumber(rank), status: existing[0].status, alreadyCompleted: true };
  }
  const pending = (store.get('hitpay_pending') || {})[requestId];
  if (!pending) err('That payment could not be found. It may have already been completed, or the booking was not parked.');
  if (pending.customerId !== customer.id) err('That payment belongs to a different account.', 401);
  let req;
  try {
    req = await hitpay.getPaymentRequest(hitpayCredentials().apiKey, requestId);
  } catch (e) {
    err(`HitPay could not be reached to confirm the payment (${e.message}). Please try again.`);
  }
  const status = String((req && req.status) || '').toLowerCase();
  const paidAmountCents = req && req.amount != null ? Math.round(parseFloat(req.amount) * 100) : null;
  if (status !== 'completed') err('HitPay has not confirmed this payment as completed yet. Please finish the checkout first.');
  if (paidAmountCents !== null && paidAmountCents !== pending.amountCents) {
    err('The amount HitPay confirmed does not match this booking. Please contact the admin.');
  }
  if (req.reference_number && req.reference_number !== pending.reference) {
    err('The reference HitPay confirmed does not match this booking. Please contact the admin.');
  }
  const quote = fare.computeQuote({
    pickup: pending.booking.pickup,
    stops: pending.booking.stops || [],
    dropoff: pending.booking.dropoff,
    vehicle: pending.booking.vehicle,
    addons: pending.booking.addons || [],
    speed: pending.booking.speed || 'regular',
    paymentMethod: 'Card',
  });
  const row = buildOrderRow({
    customer,
    fields: pending.booking,
    quote,
    payment: { gateway: 'HitPay', reference: requestId, status: 'paid', brand: null, last4: null },
  });
  const { order, rank } = await insertOrderAndRank(row);
  const nextPending = { ...(store.get('hitpay_pending') || {}) };
  delete nextPending[requestId];
  store.save({ hitpay_pending: nextPending });
  return {
    orderId: order.id,
    sgId: rank,
    sgNumber: sgNumber(rank),
    fareCents: quote.fareCents,
    cardFeeCents: quote.cardFeeCents,
    totalCents: quote.totalCents,
    status: 'searching',
  };
}

// ============================ Orders / chat ============================

// delivery_driver_locations.driver_id is a uuid-typed column; the live
// rows carry the driver's bigint id zero-padded into uuid form, e.g.
// driver 2 -> "00000000-0000-0000-0000-000000000002" (verified live).
function driverLocationUuid(driverId) {
  return `00000000-0000-0000-0000-${String(driverId).padStart(12, '0')}`;
}

async function listCustomerOrders(body) {
  const { customer } = await requireCustomer(body);
  const limit = Math.min(Math.max(parseInt(body.limit, 10) || 50, 1), 100);
  const rows = await sb.get('delivery_orders', {
    select: '*',
    customer_id: `eq.${customer.id}`,
    order: 'created_at.desc',
    limit: String(limit),
  });
  const rankMap = await orderIdRank();
  const phones = [...new Set((rows || []).map((r) => r.driver_phone).filter(Boolean))];
  let locByPhone = {};
  if (phones.length) {
    // delivery_driver_locations has NO driver_phone column — the live rows
    // are keyed by driver_id, the driver's numeric id zero-padded into uuid
    // form (driver 2 -> "00000000-0000-0000-0000-000000000002"). Resolve
    // each order's driver phone to that uuid via delivery_drivers.
    const drivers = await sb.get('delivery_drivers', {
      select: 'id,phone',
      phone: `in.(${phones.join(',')})`,
    });
    const uuidByPhone = {};
    for (const d of drivers || []) uuidByPhone[d.phone] = driverLocationUuid(d.id);
    const uuids = [...new Set(Object.values(uuidByPhone))];
    if (uuids.length) {
      const locs = await sb.get('delivery_driver_locations', {
        select: 'driver_id,lat,lng,updated_at',
        driver_id: `in.(${uuids.join(',')})`,
        order: 'updated_at.desc',
      });
      const locByUuid = {};
      for (const l of locs || []) {
        if (!locByUuid[l.driver_id]) locByUuid[l.driver_id] = l;
      }
      for (const [phone, uuid] of Object.entries(uuidByPhone)) {
        if (locByUuid[uuid]) locByPhone[phone] = locByUuid[uuid];
      }
    }
  }
  return { orders: (rows || []).map((r) => shapeOrder(r, rankMap.get(r.id), locByPhone[r.driver_phone] || null)) };
}

// ============================ Drivers near you ============================
// Positions only — no names, phones, plates, NRIC or bank details ever
// leave the server here. A driver counts as nearby only while on duty
// and their last shared position is under 5 minutes old.
const NEARBY_FRESH_MS = 5 * 60 * 1000;

// Pure freshness check (unit-tested): 4 minutes old counts, 6 minutes
// does not. A position a few seconds in the future (clock skew) counts.
function isFreshLocation(updatedAt, nowMs) {
  const t = new Date(updatedAt).getTime();
  if (!Number.isFinite(t)) return false;
  const ageMs = nowMs - t;
  return ageMs <= NEARBY_FRESH_MS && ageMs >= -60000;
}

// Driver rows store mode_of_transport as a vehicle key ('car', 'van17')
// or a raw label ('Car', 'MPV') — normalise both to a short label.
// Unknown values return null and the vehicle field is omitted.
const NEARBY_VEHICLE_LABELS = {
  courier: 'Courier',
  car: 'Car',
  mpv: 'MPV',
  van17: 'Van 1.7m',
  van17m: 'Van 1.7m',
  van24: 'Van 2.4m',
  van24m: 'Van 2.4m',
  lorry10: 'Lorry 10ft',
  lorry10ft: 'Lorry 10ft',
  lorry14: 'Lorry 14ft',
  lorry14ft: 'Lorry 14ft',
  lorry24: 'Lorry 24ft',
  lorry24ft: 'Lorry 24ft',
  biketowing: 'Bike Towing',
  cartowing: 'Car Towing',
};

function nearbyVehicleLabel(raw) {
  if (!raw) return null;
  const key = String(raw).toLowerCase().replace(/[^a-z0-9]/g, '');
  return NEARBY_VEHICLE_LABELS[key] || null;
}

async function listNearbyDrivers(body) {
  await requireCustomer(body);
  // On duty and eligible to take jobs — suspended and unapproved drivers
  // can never be on duty, so they never appear here either.
  const drivers = await sb.get('delivery_drivers', {
    select: 'id,mode_of_transport',
    on_duty: 'eq.true',
    suspended: 'eq.false',
    approved: 'eq.true',
  });
  if (!drivers || !drivers.length) return { drivers: [] };
  const uuids = [...new Set(drivers.map((d) => driverLocationUuid(d.id)))];
  const locs = await sb.get('delivery_driver_locations', {
    select: 'driver_id,lat,lng,updated_at',
    driver_id: `in.(${uuids.join(',')})`,
    order: 'updated_at.desc',
  });
  const locByUuid = {};
  for (const l of locs || []) {
    if (!locByUuid[l.driver_id]) locByUuid[l.driver_id] = l;
  }
  const now = Date.now();
  const out = [];
  for (const d of drivers) {
    const loc = locByUuid[driverLocationUuid(d.id)];
    if (!loc) continue;
    if (!Number.isFinite(loc.lat) || !Number.isFinite(loc.lng)) continue;
    if (!isFreshLocation(loc.updated_at, now)) continue;
    const entry = {
      id: driverLocationUuid(d.id),
      lat: loc.lat,
      lng: loc.lng,
      updatedAt: loc.updated_at,
    };
    const vehicle = nearbyVehicleLabel(d.mode_of_transport);
    if (vehicle) entry.vehicle = vehicle;
    out.push(entry);
  }
  return { drivers: out };
}

async function cancelOrder(body) {
  const { uuid, rank } = await resolveSgId(body.id);
  const order = await getOrderByUuid(uuid);
  if (order.status === 'picked_up' || order.status === 'delivered') {
    err('This order can no longer be cancelled — the driver has already picked it up or delivered it.');
  }
  if (order.status === 'cancelled') return { sgId: rank, sgNumber: sgNumber(rank), status: 'cancelled' };
  const reason = body.cancelReason || body.cancel_reason || null;
  await sb.patch('delivery_orders', {
    status: 'cancelled',
    cancelled_by: 'customer',
    ...(reason ? { cancel_reason: reason } : {}),
    updated_at: new Date().toISOString(),
  }, { id: `eq.${uuid}` });
  return { sgId: rank, sgNumber: sgNumber(rank), status: 'cancelled' };
}

// ============================ Rides (GoRideSG) ============================
// Customer-side ride-hailing, merged into the delivery customer app.
// Rides live in their own table (ride_orders) so delivery orders are
// untouched. Every ride action needs the signed-in customer's session
// and is filtered by customer_id, so one customer can never see or
// change another's rides.
//
// HONEST LIMIT: the driver side is NOT merged, so a requested ride has
// no driver app to accept it yet. A ride stays in 'searching' ("Finding
// your driver…") until the driver side is connected. No fake driver,
// fake assignment or fake trip is ever invented — driver_name/phone/
// vehicle/plate stay null until a real driver accepts the ride.
//
// The ride table does not exist until the SQL file is run in Supabase
// (supabase-schema-ride-orders.sql). Until then the ride actions fail
// with a plain message instead of crashing: listMyRides returns
// ridesUnavailable (the Ride tab shows a "being set up" note), and
// requestRide/getRide/cancelRide/rateRide refuse with that same message.

function rideNumber(n) {
  return `RD-${String(n).padStart(5, '0')}`;
}

// PostgREST "table not found" — the ride_orders table has not been
// created yet (the SQL has not been run). Any other Supabase error is a
// real failure and must surface as-is.
function isMissingTableError(e) {
  if (!e) return false;
  if (e.code === 'PGRST205') return true;
  const msg = String(e.message || '');
  return /Could not find the table/i.test(msg) || /relation .* does not exist/i.test(msg);
}

const RIDE_SETUP_MESSAGE = 'Ride booking is still being set up — the ride table has not been created yet. Please try again later.';

// --- Ride numbers: creation rank, 1-based, by created_at asc, id asc ---
async function rideIdRank() {
  const rows = await sb.get('ride_orders', {
    select: 'id',
    order: 'created_at.asc,id.asc',
    limit: '10000',
  });
  const map = new Map();
  (rows || []).forEach((r, i) => map.set(r.id, i + 1));
  return map;
}

async function resolveRideId(body) {
  if (body.id) {
    const rows = await sb.get('ride_orders', { select: 'id', id: `eq.${body.id}`, limit: '1' });
    if (!rows || !rows.length) err('That ride could not be found.');
    const rankMap = await rideIdRank();
    return { uuid: rows[0].id, rank: rankMap.get(rows[0].id) };
  }
  const raw = String(body.rideNumber || body.rideId || body.number || '').replace(/^RD-/i, '');
  const n = parseInt(raw, 10);
  if (!Number.isFinite(n) || n < 1) err('That ride number is not valid.');
  const rows = await sb.get('ride_orders', {
    select: 'id',
    order: 'created_at.asc,id.asc',
    limit: '10000',
  });
  const row = (rows || [])[n - 1];
  if (!row) err('That ride could not be found.');
  return { uuid: row.id, rank: n };
}

async function getRideByUuid(uuid) {
  const rows = await sb.get('ride_orders', { select: '*', id: `eq.${uuid}`, limit: '1' });
  if (!rows || !rows.length) err('That ride could not be found.');
  return rows[0];
}

function shapeRide(row, rank) {
  return {
    id: row.id,
    rideNumber: rideNumber(rank),
    rideId: rank,
    status: row.status,
    pickupAddress: row.pickup_address,
    dropoffAddress: row.dropoff_address,
    pickupLevel: row.pickup_level,
    pickupUnit: row.pickup_unit,
    dropoffLevel: row.dropoff_level,
    dropoffUnit: row.dropoff_unit,
    pickupLat: row.pickup_lat,
    pickupLng: row.pickup_lng,
    dropoffLat: row.dropoff_lat,
    dropoffLng: row.dropoff_lng,
    tier: row.vehicle_tier,
    pricing: row.pricing || (row.fare_cents == null ? 'metered' : 'fixed'),
    fareCents: row.fare_cents,
    cardFeeCents: row.card_fee_cents || 0,
    totalCents: row.total_cents,
    distanceKm: row.distance_km,
    estimated: Boolean(row.estimated),
    paymentMethod: row.payment_method,
    riderName: row.rider_name,
    riderPhone: row.rider_phone,
    driverName: row.driver_name,
    driverPhone: row.driver_phone,
    driverVehicle: row.driver_vehicle,
    driverPlate: row.driver_plate,
    rating: row.rating,
    createdAt: row.created_at,
  };
}

async function getRideQuote(body) {
  if (!body.pickup || !body.pickup.address || !body.dropoff || !body.dropoff.address) {
    err('Please enter a pickup and a drop-off address.');
  }
  // No tier given: quote all 17 services at once for the service list.
  if (!body.tier) {
    return rideFare.computeRideQuotes({
      pickup: body.pickup,
      dropoff: body.dropoff,
      paymentMethod: body.paymentMethod || 'Cash',
    });
  }
  return rideFare.computeRideQuote({
    pickup: body.pickup,
    dropoff: body.dropoff,
    tier: body.tier,
    paymentMethod: body.paymentMethod || 'Cash',
  });
}

async function requestRide(body) {
  const { customer } = await requireCustomer(body);
  requireFields(body, ['pickup', 'dropoff', 'riderName', 'riderPhone', 'paymentMethod']);
  if (!body.pickup.address || !body.dropoff.address) err('Please enter a pickup and a drop-off address.');
  // One service (body.tier) or several (body.tiers, Multi-Service).
  // Every key is validated and every fare is recomputed server-side —
  // the client total is never trusted. A request naming no service at
  // all is refused (no silent default).
  const hasTier = typeof body.tier === 'string' && body.tier.trim().length > 0;
  const hasTiers = Array.isArray(body.tiers) && body.tiers.length > 0;
  if (!hasTier && !hasTiers) err('Please choose a ride service.');
  const rawKeys = hasTiers ? body.tiers : [body.tier];
  const keys = [...new Set(rawKeys.map((k) => rideFare.canonicalKey(k)))];
  if (!keys.length || keys.some((k) => !k || !rideFare.RIDE_TIERS[k])) {
    err('Please choose a ride service.');
  }
  // Metered taxis have no fixed fare: if any selected service is
  // metered, the ride is metered (fare by the taxi meter). The fare
  // columns are nullable and pricing='metered' (SQL run 2026-12-07,
  // approved by Jayson). Card is not charged at request time anyway,
  // so the card fee is 0 until the trip ends.
  const isMetered = keys.some((k) => rideFare.RIDE_TIERS[k].pricing === 'metered');
  if (!['Cash', 'Card'].includes(body.paymentMethod)) err('Please choose Cash or Card.');
  // Multi-Service: the fare is the LOWEST among the selected services.
  // Metered quotes have fareCents null and sort last, so they never
  // become the effective fixed quote.
  const quotes = keys.map((k) => rideFare.computeRideQuote({
    pickup: body.pickup,
    dropoff: body.dropoff,
    tier: k,
    paymentMethod: body.paymentMethod,
  }));
  quotes.sort((a, b) => (a.fareCents ?? Infinity) - (b.fareCents ?? Infinity));
  const quote = isMetered ? quotes.find((q) => q.metered) || quotes[0] : quotes[0];
  // Card rides are NOT charged at request time: there is no driver and no
  // trip yet. Card is recorded as the payment method (with the same
  // 2.8% + $0.50 fee shown in the quote); no card details are collected
  // and nothing is charged until the driver side exists.
  const pLU = (body.pickupLevel !== undefined || body.pickupUnit !== undefined)
    ? splitLevelUnit({ level: body.pickupLevel, unit: body.pickupUnit })
    : splitLevelUnit(body.pickup);
  const dLU = (body.dropoffLevel !== undefined || body.dropoffUnit !== undefined)
    ? splitLevelUnit({ level: body.dropoffLevel, unit: body.dropoffUnit })
    : splitLevelUnit(body.dropoff);
  const row = {
    customer_id: customer.id,
    customer_name: customer.name,
    customer_phone: customer.phone,
    rider_name: String(body.riderName).trim(),
    rider_phone: auth.normalizePhone(body.riderPhone),
    pickup_address: body.pickup.address,
    pickup_lat: body.pickup.lat != null ? Number(body.pickup.lat) : null,
    pickup_lng: body.pickup.lng != null ? Number(body.pickup.lng) : null,
    pickup_level: pLU.level,
    pickup_unit: pLU.unit,
    dropoff_address: body.dropoff.address,
    dropoff_lat: body.dropoff.lat != null ? Number(body.dropoff.lat) : null,
    dropoff_lng: body.dropoff.lng != null ? Number(body.dropoff.lng) : null,
    dropoff_level: dLU.level,
    dropoff_unit: dLU.unit,
    // Multi-Service: the selected service list is stored in vehicle_tier
    // as comma-joined keys (no separate services column exists yet) —
    // the fare is the lowest of the selected services, so a driver
    // accepting the ride sees the list and the lowest fare.
    vehicle_tier: keys.join(','),
    fare_cents: isMetered ? null : quote.fareCents,
    card_fee_cents: isMetered ? 0 : quote.cardFeeCents,
    total_cents: isMetered ? null : quote.totalCents,
    pricing: isMetered ? 'metered' : 'fixed',
    distance_km: quote.distanceKm,
    estimated: quote.estimated,
    payment_method: body.paymentMethod,
    status: 'searching',
  };
  let inserted;
  try {
    inserted = await sb.post('ride_orders', row);
  } catch (e) {
    if (isMissingTableError(e)) err(RIDE_SETUP_MESSAGE);
    throw e;
  }
  const created = inserted && inserted[0] ? inserted[0] : null;
  if (!created) err('Your ride could not be saved. Please try again.');
  const rankMap = await rideIdRank();
  const rank = rankMap.get(created.id);
  return {
    rideId: created.id,
    rideNumber: rideNumber(rank),
    services: keys,
    serviceLabel: keys.map((k) => rideFare.RIDE_TIERS[k].label).join(' + '),
    pricing: isMetered ? 'metered' : 'fixed',
    fareCents: quote.fareCents,
    cardFeeCents: quote.cardFeeCents,
    totalCents: quote.totalCents,
    distanceKm: quote.distanceKm,
    estimated: quote.estimated,
    status: 'searching',
  };
}

async function listMyRides(body) {
  const { customer } = await requireCustomer(body);
  const limit = Math.min(Math.max(parseInt(body.limit, 10) || 50, 1), 100);
  let rows;
  try {
    rows = await sb.get('ride_orders', {
      select: '*',
      customer_id: `eq.${customer.id}`,
      order: 'created_at.desc',
      limit: String(limit),
    });
  } catch (e) {
    if (isMissingTableError(e)) return { rides: [], ridesUnavailable: true };
    throw e;
  }
  const rankMap = await rideIdRank();
  return { rides: (rows || []).map((r) => shapeRide(r, rankMap.get(r.id))) };
}

async function getRide(body) {
  const { customer } = await requireCustomer(body);
  let uuid;
  let rank;
  try {
    ({ uuid, rank } = await resolveRideId(body));
  } catch (e) {
    if (isMissingTableError(e)) err(RIDE_SETUP_MESSAGE);
    throw e;
  }
  const ride = await getRideByUuid(uuid);
  if (Number(ride.customer_id) !== Number(customer.id)) err('That ride is not on your account.', 401);
  return { ride: shapeRide(ride, rank) };
}

async function cancelRide(body) {
  const { customer } = await requireCustomer(body);
  let uuid;
  let rank;
  try {
    ({ uuid, rank } = await resolveRideId(body));
  } catch (e) {
    if (isMissingTableError(e)) err(RIDE_SETUP_MESSAGE);
    throw e;
  }
  const ride = await getRideByUuid(uuid);
  if (Number(ride.customer_id) !== Number(customer.id)) err('That ride is not on your account.', 401);
  if (ride.status === 'cancelled') return { rideNumber: rideNumber(rank), status: 'cancelled' };
  if (ride.status === 'started' || ride.status === 'completed') {
    err('This trip can no longer be cancelled — it has already started or finished.');
  }
  await sb.patch('ride_orders', {
    status: 'cancelled',
    updated_at: new Date().toISOString(),
  }, { id: `eq.${uuid}` });
  return { rideNumber: rideNumber(rank), status: 'cancelled' };
}

async function rateRide(body) {
  const { customer } = await requireCustomer(body);
  const rating = Number(body.rating);
  if (!Number.isInteger(rating) || rating < 1 || rating > 5) {
    err('Rating must be between 1 and 5 stars.');
  }
  let uuid;
  let rank;
  try {
    ({ uuid, rank } = await resolveRideId(body));
  } catch (e) {
    if (isMissingTableError(e)) err(RIDE_SETUP_MESSAGE);
    throw e;
  }
  const ride = await getRideByUuid(uuid);
  if (Number(ride.customer_id) !== Number(customer.id)) err('That ride is not on your account.', 401);
  if (ride.status !== 'completed') err('You can rate a trip once it is completed.');
  await sb.patch('ride_orders', {
    rating,
    updated_at: new Date().toISOString(),
  }, { id: `eq.${uuid}` });
  return { rideNumber: rideNumber(rank), rated: true, rating };
}

// ============================ Saved addresses ============================
// The customer's own saved pickup / drop-off addresses (Home, Office,
// regular drop-offs). Ownership is checked server-side: every call needs
// the signed-in customer's session, and delete is filtered by customer_id
// so one customer can never delete another's address.

function shapeSavedAddress(r) {
  return {
    id: r.id,
    label: r.label,
    address: r.address,
    level: r.level || '',
    unit: r.unit || '',
    lat: r.lat ?? null,
    lng: r.lng ?? null,
    createdAt: r.created_at,
  };
}

async function listSavedAddresses(body) {
  const { customer } = await requireCustomer(body);
  const rows = await sb.get('delivery_saved_addresses', {
    select: '*',
    customer_id: `eq.${customer.id}`,
    order: 'created_at.asc',
    limit: '100',
  });
  return { addresses: (rows || []).map(shapeSavedAddress) };
}

async function saveSavedAddress(body) {
  const { customer } = await requireCustomer(body);
  const label = String(body.label || '').trim();
  const address = String(body.address || '').trim();
  if (!label) err('Give the address a label, e.g. Home or Office.');
  if (!address) err('Enter an address to save.');
  const inserted = await sb.post('delivery_saved_addresses', {
    customer_id: customer.id,
    label: label.slice(0, 40),
    address,
    level: body.level ? String(body.level).trim() : null,
    unit: body.unit ? String(body.unit).trim() : null,
    lat: body.lat != null && body.lat !== '' ? Number(body.lat) : null,
    lng: body.lng != null && body.lng !== '' ? Number(body.lng) : null,
  });
  const row = inserted && inserted[0] ? inserted[0] : null;
  return { address: row ? shapeSavedAddress(row) : null };
}

async function deleteSavedAddress(body) {
  const { customer } = await requireCustomer(body);
  if (!body.id) err('Choose an address to delete.');
  await sb.del('delivery_saved_addresses', {
    id: `eq.${body.id}`,
    customer_id: `eq.${customer.id}`,
  });
  return { deleted: true };
}

// ============================ Customer feedback ============================
// Feedback from the signed-in customer, stored in delivery_feedback
// (from_type 'customer'). The table does not exist until it is created in
// Supabase — until then this action fails with a plain Supabase error and
// the client keeps the message so the customer can retry.

async function submitCustomerFeedback(body) {
  const { customer } = await requireCustomer(body);
  const message = String(body.message || '').trim();
  if (!message) err('Please write your feedback first.');
  if (message.length > 1000) err('Feedback is limited to 1000 characters.');
  let rating = null;
  if (body.rating !== undefined && body.rating !== null && body.rating !== '') {
    rating = Number(body.rating);
    if (!Number.isInteger(rating) || rating < 1 || rating > 5) {
      err('Rating must be between 1 and 5 stars.');
    }
  }
  let orderId = null;
  if (body.orderId) {
    const rows = await sb.get('delivery_orders', {
      select: 'id',
      id: `eq.${body.orderId}`,
      customer_id: `eq.${customer.id}`,
      limit: '1',
    });
    if (!rows || !rows.length) err('That order could not be found on your account.');
    orderId = rows[0].id;
  }
  const inserted = await sb.post('delivery_feedback', {
    from_type: 'customer',
    from_id: customer.id,
    from_name: customer.name,
    from_phone: customer.phone,
    order_id: orderId,
    rating,
    message: message.slice(0, 1000),
  });
  return { submitted: true, feedbackId: inserted && inserted[0] ? inserted[0].id : null };
}

async function listMessages(body) {
  const { uuid, rank } = await resolveSgId(body.orderId);
  const rows = await sb.get('delivery_order_messages', {
    select: 'id,sender_role,body,created_at',
    order_id: `eq.${uuid}`,
    order: 'created_at.asc',
    limit: '200',
  });
  return {
    sgId: rank,
    messages: (rows || []).map((m) => ({ id: m.id, sender: m.sender_role, senderRole: m.sender_role, body: m.body, createdAt: m.created_at })),
  };
}

async function sendMessage(body) {
  const { uuid, rank } = await resolveSgId(body.orderId);
  if (!['customer', 'driver'].includes(body.sender)) err('Sender must be "customer" or "driver".');
  if (!body.body || !String(body.body).trim()) err('Please write a message first.');
  if (String(body.body).length > 500) err('Messages are limited to 500 characters.');
  const order = await getOrderByUuid(uuid);
  if (order.status === 'cancelled') err('This order was cancelled, so no more messages can be sent on it.');
  const inserted = await sb.post('delivery_order_messages', {
    order_id: uuid,
    sender_role: body.sender,
    body: String(body.body).slice(0, 500),
  });
  const msg = inserted && inserted[0] ? inserted[0] : null;
  return {
    sgId: rank,
    message: msg ? { id: msg.id, sender: msg.sender_role, body: msg.body, createdAt: msg.created_at } : null,
  };
}

// ============================ Message Admin ============================

async function findAdminConversation(customerId) {
  const rows = await sb.get('delivery_admin_conversations', {
    select: '*',
    participant_role: 'eq.customer',
    participant_id: `eq.${customerId}`,
    limit: '1',
  });
  return rows && rows[0] ? rows[0] : null;
}

function shapeAdminMessage(m) {
  const sender = m.sender === 'assistant' ? 'ai' : m.sender === 'admin' ? 'admin' : 'customer';
  return { id: m.id, sender, body: m.body, createdAt: m.created_at };
}

async function getCustomerAdminChat(body) {
  const { customer } = await requireCustomer(body);
  const conv = await findAdminConversation(customer.id);
  if (!conv) return { conversationId: null, messages: [], needsAdmin: false, adminPresent: false, aiEnabled: store.get('ai_admin_replies_enabled') !== 'off' };
  const rows = await sb.get('delivery_admin_messages', {
    select: 'id,sender,body,created_at',
    conversation_id: `eq.${conv.id}`,
    order: 'created_at.asc',
    limit: '500',
  });
  return {
    conversationId: conv.id,
    messages: (rows || []).map(shapeAdminMessage),
    needsAdmin: conv.needs_admin,
    adminPresent: conv.admin_present,
    aiEnabled: store.get('ai_admin_replies_enabled') !== 'off',
  };
}

async function sendCustomerAdminMessage(body) {
  const { customer } = await requireCustomer(body);
  if (!body.body || !String(body.body).trim()) err('Please write a message first.');
  if (String(body.body).length > 1000) err('Messages are limited to 1000 characters.');
  const text = String(body.body).slice(0, 1000);
  let conv = await findAdminConversation(customer.id);
  if (!conv) {
    const inserted = await sb.post('delivery_admin_conversations', {
      participant_role: 'customer',
      participant_id: customer.id,
      participant_name: customer.name,
      needs_admin: false,
      admin_present: false,
    });
    conv = inserted && inserted[0] ? inserted[0] : await findAdminConversation(customer.id);
  }
  await sb.post('delivery_admin_messages', {
    conversation_id: conv.id,
    sender: 'participant',
    body: text,
  });
  await sb.patch('delivery_admin_conversations', { updated_at: new Date().toISOString() }, { id: `eq.${conv.id}` });

  let reply = null;
  let needsAdmin = Boolean(conv.needs_admin);
  // Auto-reply only when enabled and no admin has stepped into the chat.
  if (!conv.admin_present && store.get('ai_admin_replies_enabled') !== 'off') {
    if (ai.needsAdminFlag(text)) {
      reply = 'Thanks — I have flagged this for the admin, who will follow up with you shortly.';
      needsAdmin = true;
      await sb.post('delivery_admin_messages', { conversation_id: conv.id, sender: 'assistant', body: reply });
    } else if (!ai.llmConfig().apiKey) {
      // No LLM key: auto-reply is off. Store, flag, invent nothing.
      needsAdmin = true;
    } else {
      try {
        const orders = await sb.get('delivery_orders', {
          select: 'id,status,vehicle,delivery_speed,pickup_address,dropoff_address,fare_cents,price,driver_name,payment_method,created_at',
          customer_id: `eq.${customer.id}`,
          order: 'created_at.desc',
          limit: '15',
        });
        const rankMap = await orderIdRank();
        const enriched = (orders || []).map((o) => ({ ...o, sgNumber: sgNumber(rankMap.get(o.id)) }));
        const aiText = await ai.getAiReply({ customer, orders: enriched, userMessage: text });
        if (aiText) {
          reply = aiText;
          await sb.post('delivery_admin_messages', { conversation_id: conv.id, sender: 'assistant', body: reply });
          if (/admin will follow up/i.test(aiText)) needsAdmin = true;
        } else {
          needsAdmin = true;
        }
      } catch (e) {
        // LLM failure: flag for the admin, never invent a reply.
        needsAdmin = true;
      }
    }
    if (needsAdmin !== Boolean(conv.needs_admin)) {
      await sb.patch('delivery_admin_conversations', { needs_admin: needsAdmin }, { id: `eq.${conv.id}` });
    }
  }
  return { conversationId: conv.id, reply, needsAdmin };
}

// ============================ AI settings ============================

async function getAiAdminReplies() {
  return { enabled: store.get('ai_admin_replies_enabled') !== 'off' ? 'on' : 'off' };
}

async function setAiAdminReplies(body) {
  const v = String(body.enabled || '').toLowerCase();
  if (!['on', 'off'].includes(v)) err('enabled must be "on" or "off".');
  store.save({ ai_admin_replies_enabled: v });
  return { enabled: v };
}

// ============================ Address search ============================

async function searchAddress(body) {
  if (!body.query || String(body.query).trim().length < 2) err('Please type at least 2 characters to search.');
  const results = await search.searchAddress(String(body.query).trim());
  return { results };
}

async function reverseGeocode(body) {
  const lat = Number(body.lat);
  const lng = Number(body.lng);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) err('A valid latitude and longitude are required.');
  try {
    return await search.reverseGeocode(lat, lng);
  } catch (e) {
    // GPS failure still saves the coordinates so the fare stays exact.
    return { address: '', detail: '', lat, lng, geocodeFailed: true };
  }
}

// ============================ Dispatch ============================

const ACTIONS = {
  loginCustomer,
  registerCustomer,
  resetCustomerPassword,
  logoutCustomer,
  deleteCustomerAccount,
  getSupabaseSettings,
  saveSupabaseKey,
  getQuote,
  createOrder,
  getPaymentGatewayStatus,
  startHitPayPayment,
  completeHitPayPayment,
  listCustomerOrders,
  listNearbyDrivers,
  cancelOrder,
  // GoRideSG rides
  getRideQuote,
  requestRide,
  listMyRides,
  getRide,
  cancelRide,
  rateRide,
  listSavedAddresses,
  saveSavedAddress,
  deleteSavedAddress,
  submitCustomerFeedback,
  listMessages,
  sendMessage,
  getCustomerAdminChat,
  sendCustomerAdminMessage,
  searchAddress,
  reverseGeocode,
  // Settings endpoints (HitPay credential save path + AI toggle, SPEC §5 items 7/12, §8)
  saveHitPayCredentials,
  getHitPaySettings,
  removeHitPayCredentials,
  getAiAdminReplies,
  setAiAdminReplies,
};

module.exports = { ACTIONS };

// Test-only exports (pure helpers, no I/O): freshness + vehicle labels,
// ride helpers (table-missing detection, ride numbers), HitPay credential
// precedence (env vars over the store).
module.exports._test = { isFreshLocation, nearbyVehicleLabel, NEARBY_FRESH_MS, isMissingTableError, rideNumber, RIDE_SETUP_MESSAGE, hitpayCredentials, hitpayConnected };
