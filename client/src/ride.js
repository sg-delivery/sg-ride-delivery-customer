// GoRideSG ride side — client catalogue, places and labels.
// The 4 tiers and their fare rules live server-side (server/rideFare.js);
// this file is only the display catalogue + the 12 preset places.
//
// The 12 places are the old RideSG tap-to-pick suggestions. The v3 source
// is gone, so the exact v3 list was not recoverable — only "Jurong East"
// is confirmed from the old build. These 12 are the major Singapore hubs
// a rider would tap (each with real coordinates, so the fare is exact
// when one is picked). Typed addresses still work through the same
// OneMap + Photon search as delivery, and a typed address with no match
// stays bookable as entered (fare estimated from central Singapore).

export const RIDE_TIERS = [
  { key: 'economy', label: 'Economy', seats: '4 seats', note: 'Affordable everyday rides' },
  { key: 'comfort', label: 'Comfort', seats: '4 seats', note: 'Newer cars, more legroom' },
  { key: 'premium', label: 'Premium', seats: '4 seats', note: 'Premium cars' },
  { key: 'xl', label: 'XL', seats: '6 seats', note: 'Room for 6 passengers' },
]

export const RIDE_PLACES = [
  { label: 'Jurong East', address: 'Jurong East MRT Station, Singapore', lat: 1.3331, lng: 103.7422 },
  { label: 'Orchard Road', address: 'Orchard Road, Singapore', lat: 1.3048, lng: 103.8318 },
  { label: 'Marina Bay Sands', address: 'Marina Bay Sands, Singapore', lat: 1.2836, lng: 103.8607 },
  { label: 'Changi Airport', address: 'Changi Airport, Singapore', lat: 1.3644, lng: 103.9915 },
  { label: 'Tampines', address: 'Tampines MRT Station, Singapore', lat: 1.3531, lng: 103.9451 },
  { label: 'Woodlands', address: 'Woodlands MRT Station, Singapore', lat: 1.4381, lng: 103.7891 },
  { label: 'Ang Mo Kio', address: 'Ang Mo Kio MRT Station, Singapore', lat: 1.37, lng: 103.8495 },
  { label: 'Toa Payoh', address: 'Toa Payoh MRT Station, Singapore', lat: 1.3321, lng: 103.8472 },
  { label: 'Serangoon', address: 'Serangoon MRT Station, Singapore', lat: 1.3497, lng: 103.873 },
  { label: 'Clementi', address: 'Clementi MRT Station, Singapore', lat: 1.3151, lng: 103.7653 },
  { label: 'Bukit Timah', address: 'Bukit Timah, Singapore', lat: 1.3298, lng: 103.8026 },
  { label: 'Sentosa', address: 'Sentosa, Singapore', lat: 1.2494, lng: 103.8303 },
]

export const RIDE_STATUS_LABELS = {
  searching: 'Finding your driver…',
  assigned: 'Driver assigned',
  arrived: 'Driver arrived',
  started: 'Trip started — on the way',
  completed: 'Completed',
  cancelled: 'Cancelled',
}

export function rideStatusLabel(status) {
  return RIDE_STATUS_LABELS[status] || status || '—'
}

export const RIDE_ACTIVE_STATUSES = ['searching', 'assigned', 'arrived', 'started']

// Stage-aware tracking line for a ride card. Completed / cancelled rides
// are done, so they get no tracking line.
export function rideTrackingLineFor(status) {
  if (status === 'searching') return 'Finding your driver…'
  if (status === 'assigned') return 'Your driver is assigned and on the way to you'
  if (status === 'arrived') return 'Your driver has arrived at pickup'
  if (status === 'started') return 'Trip started — on the way to your drop-off'
  return null
}

// Same rule as delivery orders: a cancelled ride shows $0.00 — the fare
// is only charged for a trip that happened. Display only; the stored
// fare is untouched.
export function rideFareCents(ride) {
  if (!ride) return 0
  return ride.status === 'cancelled' ? 0 : ride.fareCents || 0
}

export function rideTierLabel(key) {
  return RIDE_TIERS.find((t) => t.key === key)?.label || key || '—'
}
