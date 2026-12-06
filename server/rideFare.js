// Ride fare model — GoRideSG (RideSG) tiers.
//
// PORTED FROM THE OLD RIDESG RIDER APP (v3) — with one honest caveat:
// the v3 source is gone from this workspace. The artifact was removed
// from the catalog on 2026-12-02, the ts-spaces copy is a re-scaffolded
// placeholder (Dec 2, empty database), and a full-workspace search finds
// no file still containing the tier table. So the numbers below are
// RECONSTRUCTED to the documented v3 design, recovered from memory:
// 4 tiers, distance-based fares, 12 preset Singapore places as
// tap-to-pick suggestions, and a typed address quoted as an estimate
// from central Singapore. The shape of the rules is the documented one;
// the exact v3 cents were not recoverable. If Jayson has the old fares
// (e.g. a screenshot), these four numbers are the only thing to retune.
//
// Same distance engine as the delivery fares (fare.js): haversine
// between the two points x 1.3 road factor, distance rounded to 0.1 km
// FIRST, and the per-km charge uses that rounded distance. All money in
// integer cents; display as S$ with 2 decimals.
// RideSG runs at 0% commission — the driver keeps 100% of the fare.
const fare = require('./fare');

const RIDE_TIERS = {
  economy: { label: 'Economy', baseCents: 500, perKmCents: 90, minCents: 600, seats: '4 seats', note: 'Affordable everyday rides' },
  comfort: { label: 'Comfort', baseCents: 700, perKmCents: 110, minCents: 800, seats: '4 seats', note: 'Newer cars, more legroom' },
  premium: { label: 'Premium', baseCents: 1000, perKmCents: 150, minCents: 1200, seats: '4 seats', note: 'Premium cars' },
  xl: { label: 'XL', baseCents: 900, perKmCents: 140, minCents: 1100, seats: '6 seats', note: 'Room for 6 passengers' },
};

function normalizeTier(t) {
  if (!t) return 'economy';
  const key = String(t).toLowerCase().replace(/[\s-]/g, '_');
  return RIDE_TIERS[key] ? key : 'economy';
}

// Central Singapore — the live server replaces a point without
// coordinates with this and flags the quote estimated (same rule as
// delivery fares, and the same rule the old RideSG used for a typed
// address with no matched suggestion).
const CENTRAL_SG = { lat: 1.3521, lng: 103.8198 };

function hasCoords(p) {
  return p && Number.isFinite(Number(p.lat)) && Number.isFinite(Number(p.lng));
}

// Quote one tier. fareCents excludes the card fee;
// totalCents = fare + fee (card) or fare.
function computeRideQuote({ pickup, dropoff, tier, paymentMethod = 'Cash' }) {
  const tKey = normalizeTier(tier);
  const t = RIDE_TIERS[tKey];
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
  const baseFeeCents = t.baseCents;
  const distanceFeeCents = Math.round(distanceKm * t.perKmCents);
  const fareCents = Math.max(t.minCents, baseFeeCents + distanceFeeCents);
  const isCard = String(paymentMethod || '').toLowerCase() === 'card';
  const fee = isCard ? fare.cardFeeCents(fareCents) : 0;
  return {
    fareCents,
    cardFeeCents: fee,
    totalCents: fareCents + fee,
    totalCashCents: fareCents,
    distanceKm,
    baseFeeCents,
    distanceFeeCents,
    minCents: t.minCents,
    estimated,
    tier: tKey,
    tierLabel: t.label,
    estimatedMinutes: Math.max(5, Math.round((distanceKmRaw / 25) * 60)),
  };
}

// Quote all four tiers at once (one call for the tier grid on the
// booking screen): the distance is the same for every tier.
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
  const tiers = Object.keys(RIDE_TIERS).map((tKey) => {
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
  RIDE_STATUSES,
  RIDE_ACTIVE_STATUSES,
  normalizeTier,
  computeRideQuote,
  computeRideQuotes,
  CENTRAL_SG,
};
