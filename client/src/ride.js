// GoRideSG ride side — client catalogue, places and labels.
// The 17 services and their fare rules live server-side
// (server/rideFare.js); this file is only the display catalogue +
// the 12 preset places.
//
// The 17 services are the TADA-style list Jayson asked for on
// 2026-12-07, rebuilt with GoRide names — no TADA brand names or logos.
// `category` drives the filter chips (standard | family | pets |
// wheelchair); `pricing` is 'fixed' or 'metered'. `photo` is the
// vehicle photo on the card (original photos made for GoRide, in
// client/public/ — no TADA artwork); `badge` is the small overlay
// badge on the photo ('bolt' | 'paw' | 'child' | 'leaf' |
// 'wheelchair'), like TADA's cards.
export const RIDE_SERVICES = [
  { key: 'anyride', label: 'AnyRide', seats: 4, note: 'Find the nearest car or taxi', category: 'standard', pricing: 'fixed', photo: '/taxi-yellow.jpg', badge: null },
  { key: 'goride_go', label: 'GoRide GO', seats: 4, note: 'Smoother pickup with a nearby car', category: 'standard', pricing: 'fixed', photo: '/taxi-yellow.jpg', badge: 'bolt' },
  { key: 'economy_large', label: 'Economy Large', seats: 6, note: 'Find the nearest 6-Seater Economy car', category: 'standard', pricing: 'fixed', photo: '/mpv-silver.jpg', badge: null },
  { key: 'junior', label: 'Junior', seats: 4, note: '4-Seater car with a Booster Seat', category: 'family', pricing: 'fixed', photo: '/sedan-silver.jpg', badge: 'child' },
  { key: 'junior_large', label: 'Junior Large', seats: 6, note: '6-Seater Car with a Booster Seat', category: 'family', pricing: 'fixed', photo: '/mpv-silver.jpg', badge: 'child' },
  { key: 'pets_carrier', label: 'Pets (Carrier)', seats: 2, note: 'Find the nearest car for your pet in a carrier', category: 'pets', pricing: 'fixed', photo: '/taxi-yellow.jpg', badge: 'paw' },
  { key: 'pets_leashed', label: 'Pets (Leashed)', seats: 2, note: 'Find the nearest car for your leashed pet', category: 'pets', pricing: 'fixed', photo: '/taxi-yellow.jpg', badge: 'paw' },
  { key: 'premium', label: 'Premium', seats: 4, note: 'Find the nearest 4-Seater Premium car', category: 'standard', pricing: 'fixed', photo: '/sedan-black.jpg', badge: null },
  { key: 'premium_large', label: 'Premium Large', seats: 6, note: 'Find the nearest 6-Seater Premium car', category: 'standard', pricing: 'fixed', photo: '/sedan-black.jpg', badge: null },
  { key: 'standard_taxi', label: 'Standard Taxi', seats: 4, note: 'Find the nearest 4-Seater Taxi', category: 'standard', pricing: 'fixed', photo: '/taxi-yellow.jpg', badge: null },
  { key: 'exec_large', label: 'Exec Large', seats: 6, note: 'Tailored for comfort and spacious rides', category: 'standard', pricing: 'fixed', photo: '/sedan-black.jpg', badge: null },
  { key: 'go_green', label: 'Go Green', seats: 4, note: 'Go Green. Book an eco-friendly ride', category: 'standard', pricing: 'fixed', photo: '/sedan-silver.jpg', badge: 'leaf' },
  { key: 'wheelchair_space', label: 'Wheelchair Space', seats: 4, note: 'Boot space for a folded wheelchair', category: 'wheelchair', pricing: 'fixed', photo: '/mpv-silver.jpg', badge: 'wheelchair' },
  { key: 'taxi_metered_standard', label: 'Standard Taxi – Metered', seats: 4, note: '*Additional taxi surcharge(s) may apply', category: 'standard', pricing: 'metered', photo: '/taxi-yellow.jpg', badge: null },
  { key: 'taxi_metered_large', label: 'Large Taxi – Metered', seats: 6, note: '*Additional taxi surcharge(s) may apply', category: 'standard', pricing: 'metered', photo: '/mpv-silver.jpg', badge: null },
  { key: 'taxi_metered_premium', label: 'Premium Taxi – Metered', seats: 4, note: '*Additional taxi surcharge(s) may apply', category: 'standard', pricing: 'metered', photo: '/sedan-black.jpg', badge: null },
  { key: 'taxi_metered_premium_large', label: 'Premium Large Taxi – Metered', seats: 6, note: '*Additional taxi surcharge(s) may apply', category: 'standard', pricing: 'metered', photo: '/sedan-black.jpg', badge: null },
]

// The old 4 v3 tiers, kept so old ride_orders rows (vehicle_tier =
// 'comfort' or 'xl') still get a proper label in My Rides. They are
// not in the service list.
export const RIDE_TIERS = [
  { key: 'economy', label: 'Economy', seats: '4 seats', note: 'Affordable everyday rides' },
  { key: 'comfort', label: 'Comfort', seats: '4 seats', note: 'Newer cars, more legroom' },
  { key: 'premium', label: 'Premium', seats: '4 seats', note: 'Premium cars' },
  { key: 'xl', label: 'XL', seats: '6 seats', note: 'Room for 6 passengers' },
]

// Filter chips for the service list. Family shows Junior + Junior
// Large; Pets shows the two Pets services; Wheelchair shows Wheelchair
// Space; Metered shows the 4 metered taxis; Fixed shows all fixed-fare
// services.
export const RIDE_FILTERS = [
  { key: 'all', label: 'All' },
  { key: 'fixed', label: 'Fixed' },
  { key: 'metered', label: 'Metered' },
  { key: 'family', label: 'Family' },
  { key: 'pets', label: 'Pets' },
  { key: 'wheelchair', label: 'Wheelchair' },
]

export function serviceMatchesFilter(svc, filter, childFriendly) {
  if (!svc) return false
  if (childFriendly && svc.category !== 'family') return false
  if (filter === 'all') return true
  if (filter === 'fixed') return svc.pricing === 'fixed'
  if (filter === 'metered') return svc.pricing === 'metered'
  return svc.category === filter
}

// Drop-off window, estimated from distance only:
// minutes = ceil(distanceKm / 0.5) + 5, window [now+min, now+min+5].
// No live-traffic claim — the time comes only from the distance.
export function dropoffWindowText(distanceKm, now = new Date()) {
  const mins = Math.ceil(Number(distanceKm || 0) / 0.5) + 5
  const fmt = (d) => `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
  const start = new Date(now.getTime() + mins * 60000)
  const end = new Date(now.getTime() + (mins + 5) * 60000)
  return `Drop off ${fmt(start)}~${fmt(end)}`
}

// The 12 preset Singapore places from the old RideSG — kept for the
// record (the Popular places chips were removed from booking on
// 2026-12-07, so this list is currently unused by the form).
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
  if (!key) return '—'
  // Multi-Service rides store the selected keys comma-joined in
  // vehicle_tier — label each part and join with ' + '.
  return String(key)
    .split(',')
    .map((k) => {
      const k2 = k.trim()
      return (
        RIDE_SERVICES.find((t) => t.key === k2)?.label ||
        RIDE_TIERS.find((t) => t.key === k2)?.label ||
        k2 ||
        '—'
      )
    })
    .join(' + ')
}
