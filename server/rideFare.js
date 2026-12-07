// Ride fare model — GoRideSG services (TADA-style list, GoRide-branded).
//
// 17 services (added 2026-12-07 at Jayson's request — the TADA ride list,
// rebuilt with GoRide names; no TADA brand names or logos anywhere).
// The old 4 v3 tiers are NOT all in the list: Comfort is not one of the
// 17, but it (and XL) stay computable as legacy keys so old ride_orders
// rows and old clients keep working.
//
// Fare rules (per service, from Jayson's brief):
//   AnyRide / Standard Taxi / Go Green / Wheelchair Space — Economy formula
//   GoRide GO — Economy x1.15, min $7
//   Economy Large — XL formula
//   Junior — Economy + $2.00, min $8        Junior Large — XL + $2.00, min $13
//   Pets (Carrier) — Economy + $3.00, min $9
//   Pets (Leashed) — Economy + $4.00, min $10
//   Premium — Premium formula
//   Premium Large — Premium x1.25, min $15  Exec Large — Premium x1.5, min $18
//   4 metered taxis — no fixed fare; price shows "Metered".
//
// The v3 base numbers are RECONSTRUCTED (the v3 source is gone — see the
// note in git history): Economy $5.00+$0.90/km min $6; Comfort
// $7.00+$1.10/km min $8; Premium $10.00+$1.50/km min $12; XL
// $9.00+$1.40/km min $11.
//
// Same distance engine as the delivery fares (fare.js): haversine
// between the two points x 1.3 road factor, distance rounded to 0.1 km
// FIRST, and the per-km charge uses that rounded distance. All money in
// integer cents; display as S$ with 2 decimals.
// RideSG runs at 0% commission — the driver keeps 100% of the fare.
const fare = require('./fare');

// Base fare formulas the services build on.
const BASE_FORMULAS = {
  economy: { baseCents: 500, perKmCents: 90, minCents: 600 },
  comfort: { baseCents: 700, perKmCents: 110, minCents: 800 },
  premium: { baseCents: 1000, perKmCents: 150, minCents: 1200 },
  xl: { baseCents: 900, perKmCents: 140, minCents: 1100 },
};

// The 17 services, in display order. `base` names the formula to start
// from; `multiplier` scales that fare; `surchargeCents` adds a flat
// amount; `minCents` overrides the formula minimum. `pricing` is
// 'fixed' or 'metered'; `category` drives the filter chips
// ('standard' | 'family' | 'pets' | 'wheelchair').
const RIDE_SERVICES = {
  anyride: { label: 'AnyRide', seats: 4, note: 'Find the nearest car or taxi', category: 'standard', pricing: 'fixed', base: 'economy' },
  goride_go: { label: 'GoRide GO', seats: 4, note: 'Smoother pickup with a nearby car', category: 'standard', pricing: 'fixed', base: 'economy', multiplier: 1.15, minCents: 700 },
  economy_large: { label: 'Economy Large', seats: 6, note: 'Find the nearest 6-Seater Economy car', category: 'standard', pricing: 'fixed', base: 'xl' },
  junior: { label: 'Junior', seats: 4, note: '4-Seater car with a Booster Seat', category: 'family', pricing: 'fixed', base: 'economy', surchargeCents: 200, minCents: 800 },
  junior_large: { label: 'Junior Large', seats: 6, note: '6-Seater Car with a Booster Seat', category: 'family', pricing: 'fixed', base: 'xl', surchargeCents: 200, minCents: 1300 },
  pets_carrier: { label: 'Pets (Carrier)', seats: 2, note: 'Find the nearest car for your pet in a carrier', category: 'pets', pricing: 'fixed', base: 'economy', surchargeCents: 300, minCents: 900 },
  pets_leashed: { label: 'Pets (Leashed)', seats: 2, note: 'Find the nearest car for your leashed pet', category: 'pets', pricing: 'fixed', base: 'economy', surchargeCents: 400, minCents: 1000 },
  premium: { label: 'Premium', seats: 4, note: 'Find the nearest 4-Seater Premium car', category: 'standard', pricing: 'fixed', base: 'premium' },
  premium_large: { label: 'Premium Large', seats: 6, note: 'Find the nearest 6-Seater Premium car', category: 'standard', pricing: 'fixed', base: 'premium', multiplier: 1.25, minCents: 1500 },
  standard_taxi: { label: 'Standard Taxi', seats: 4, note: 'Find the nearest 4-Seater Taxi', category: 'standard', pricing: 'fixed', base: 'economy' },
  exec_large: { label: 'Exec Large', seats: 6, note: 'Tailored for comfort and spacious rides', category: 'standard', pricing: 'fixed', base: 'premium', multiplier: 1.5, minCents: 1800 },
  go_green: { label: 'Go Green', seats: 4, note: 'Go Green. Book an eco-friendly ride', category: 'standard', pricing: 'fixed', base: 'economy' },
  wheelchair_space: { label: 'Wheelchair Space', seats: 4, note: 'Boot space for a folded wheelchair', category: 'wheelchair', pricing: 'fixed', base: 'economy' },
  taxi_metered_standard: { label: 'Standard Taxi – Metered', seats: 4, note: '*Additional taxi surcharge(s) may apply', category: 'standard', pricing: 'metered' },
  taxi_metered_large: { label: 'Large Taxi – Metered', seats: 6, note: '*Additional taxi surcharge(s) may apply', category: 'standard', pricing: 'metered' },
  taxi_metered_premium: { label: 'Premium Taxi – Metered', seats: 4, note: '*Additional taxi surcharge(s) may apply', category: 'standard', pricing: 'metered' },
  taxi_metered_premium_large: { label: 'Premium Large Taxi – Metered', seats: 6, note: '*Additional taxi surcharge(s) may apply', category: 'standard', pricing: 'metered' },
};

// Display order for the service list.
const SERVICE_ORDER = Object.keys(RIDE_SERVICES);

// Old v3 tiers not in the 17, kept computable for old ride_orders rows
// and old clients. They never appear in the service list.
const LEGACY_TIERS = {
  comfort: { label: 'Comfort', seats: 4, note: 'Newer cars, more legroom', category: 'standard', pricing: 'fixed', base: 'comfort' },
  xl: { label: 'XL', seats: 6, note: 'Room for 6 passengers', category: 'standard', pricing: 'fixed', base: 'xl' },
};

// Every key the server accepts: the 17 services + the legacy tiers.
// actions.js uses this as the validity check.
const RIDE_TIERS = {};
for (const [key, svc] of Object.entries(RIDE_SERVICES)) {
  RIDE_TIERS[key] = { label: svc.label, seats: svc.seats, note: svc.note, category: svc.category, pricing: svc.pricing };
}
for (const [key, svc] of Object.entries(LEGACY_TIERS)) {
  RIDE_TIERS[key] = { label: svc.label, seats: svc.seats, note: svc.note, category: svc.category, pricing: svc.pricing };
}

// Forgiving spellings that map onto a canonical key (the client always
// sends canonical keys; this is only a safety net).
const KEY_ALIASES = {
  go: 'goride_go',
  any: 'anyride',
  standard_taxi_metered: 'taxi_metered_standard',
  large_taxi_metered: 'taxi_metered_large',
  premium_taxi_metered: 'taxi_metered_premium',
  premium_large_taxi_metered: 'taxi_metered_premium_large',
};

function canonicalKey(t) {
  if (!t) return null;
  const key = String(t).toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');
  if (RIDE_TIERS[key]) return key;
  if (KEY_ALIASES[key]) return KEY_ALIASES[key];
  return null;
}

function normalizeTier(t) {
  return canonicalKey(t) || 'anyride';
}

function lookupService(key) {
  return RIDE_SERVICES[key] || LEGACY_TIERS[key] || null;
}

// Central Singapore — the live server replaces a point without
// coordinates with this and flags the quote estimated (same rule as
// delivery fares, and the same rule the old RideSG used for a typed
// address with no matched suggestion).
const CENTRAL_SG = { lat: 1.3521, lng: 103.8198 };

function hasCoords(p) {
  return p && Number.isFinite(Number(p.lat)) && Number.isFinite(Number(p.lng));
}

// Fixed fare for one service at a rounded distance: base formula fare,
// then multiplier, then flat surcharge, then the service minimum.
function serviceFareCents(svc, distanceKm) {
  const f = BASE_FORMULAS[svc.base];
  let fareCents = Math.max(f.minCents, f.baseCents + Math.round(distanceKm * f.perKmCents));
  if (svc.multiplier) fareCents = Math.round(fareCents * svc.multiplier);
  if (svc.surchargeCents) fareCents += svc.surchargeCents;
  if (svc.minCents) fareCents = Math.max(svc.minCents, fareCents);
  return fareCents;
}

// Quote one service. fareCents excludes the card fee;
// totalCents = fare + fee (card) or fare. Metered services have no
// fixed fare: fareCents/totalCents are null and metered is true.
function computeRideQuote({ pickup, dropoff, tier, paymentMethod = 'Cash' }) {
  const tKey = normalizeTier(tier);
  const svc = lookupService(tKey);
  let estimated = false;
  const withCoords = (p) => {
    if (hasCoords(p)) return p;
    estimated = true;
    return { ...(p || {}), lat: CENTRAL_SG.lat, lng: CENTRAL_SG.lng };
  };
  const pickupC = withCoords(pickup);
  const dropoffC = withCoords(dropoff);
  const distanceKmRaw = fare.routeDistanceKm(pickupC, [], dropoffC);
  const distanceKm = Math.round(distanceKmRaw * 10) / 10;
  const isCard = String(paymentMethod || '').toLowerCase() === 'card';
  const estimatedMinutes = Math.max(5, Math.round((distanceKmRaw / 25) * 60));
  if (svc.pricing === 'metered') {
    return {
      fareCents: null,
      cardFeeCents: 0,
      totalCents: null,
      totalCashCents: null,
      distanceKm,
      baseFeeCents: null,
      distanceFeeCents: null,
      minCents: null,
      estimated,
      tier: tKey,
      tierLabel: svc.label,
      seats: svc.seats,
      note: svc.note,
      category: svc.category,
      pricing: 'metered',
      metered: true,
      estimatedMinutes,
    };
  }
  const fareCents = serviceFareCents(svc, distanceKm);
  const fee = isCard ? fare.cardFeeCents(fareCents) : 0;
  return {
    fareCents,
    cardFeeCents: fee,
    totalCents: fareCents + fee,
    totalCashCents: fareCents,
    distanceKm,
    baseFeeCents: BASE_FORMULAS[svc.base].baseCents,
    distanceFeeCents: Math.round(distanceKm * BASE_FORMULAS[svc.base].perKmCents),
    minCents: svc.minCents || BASE_FORMULAS[svc.base].minCents,
    estimated,
    tier: tKey,
    tierLabel: svc.label,
    seats: svc.seats,
    note: svc.note,
    category: svc.category,
    pricing: 'fixed',
    metered: false,
    estimatedMinutes,
  };
}

// Quote all 17 services at once (one call for the service list on the
// booking screen): the distance is the same for every service.
function computeRideQuotes({ pickup, dropoff, paymentMethod = 'Cash' }) {
  let estimated = false;
  const withCoords = (p) => {
    if (hasCoords(p)) return p;
    estimated = true;
    return { ...(p || {}), lat: CENTRAL_SG.lat, lng: CENTRAL_SG.lng };
  };
  const pickupC = withCoords(pickup);
  const dropoffC = withCoords(dropoff);
  const distanceKmRaw = fare.routeDistanceKm(pickupC, [], dropoffC);
  const distanceKm = Math.round(distanceKmRaw * 10) / 10;
  const tiers = SERVICE_ORDER.map((tKey) => {
    const q = computeRideQuote({ pickup: pickupC, dropoff: dropoffC, tier: tKey, paymentMethod });
    return { ...q, estimated };
  });
  return { distanceKm, estimated, estimatedMinutes: Math.max(5, Math.round((distanceKmRaw / 25) * 60)), tiers };
}

// Ride statuses (rider-facing). The driver side is not merged, so a ride
// sits in 'searching' until the driver side is connected — no driver is
// ever invented. Driver flow when it exists: assigned -> arrived ->
// started -> completed.
const RIDE_STATUSES = ['searching', 'assigned', 'arrived', 'started', 'completed', 'cancelled'];
const RIDE_ACTIVE_STATUSES = ['searching', 'assigned', 'arrived', 'started'];

module.exports = {
  RIDE_TIERS,
  RIDE_SERVICES,
  SERVICE_ORDER,
  RIDE_STATUSES,
  RIDE_ACTIVE_STATUSES,
  canonicalKey,
  normalizeTier,
  computeRideQuote,
  computeRideQuotes,
  CENTRAL_SG,
};
