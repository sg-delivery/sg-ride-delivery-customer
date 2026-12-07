import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import AddressField from './AddressField'
import RouteMap from './RouteMap'
import { EMPTY_ADDR, SG_CENTRE, toApiAddress, tryGeocode } from './Booking'
import {
  getRideQuote,
  requestRide,
  cancelRide,
  getToken,
} from './api'
import { fmtCents } from './utils'
import {
  RIDE_SERVICES,
  RIDE_FILTERS,
  serviceMatchesFilter,
  dropoffWindowText,
} from './ride'

// GoRideSG ride booking — the ride half of the merged customer app.
// Same address search as delivery (OneMap via the server + Photon direct
// from the phone, same stay-visible behaviour), rider name/contact
// prefilled from the account (required — the driver needs to reach the
// rider), 17 GoRide services with live distance-based fares, Cash / Card,
// then Request ride. No Level / Unit boxes (removed 2026-12-07 at
// Jayson's request) and no Popular places chips.
//
// The service list is the TADA-style list Jayson asked for, rebuilt
// with GoRide names: filter chips (All / Fixed / Metered / Family /
// Pets / Wheelchair), a Child-Friendly checkbox (booster-seat cars
// only), and a Multi-Service toggle (pick several services, the fare
// shown and charged is the lowest). Metered taxis show "Metered — fare
// by meter" and cannot be booked yet (ride_orders has no nullable fare
// or pricing column — see server/actions.js).
//
// Card rides are NOT charged at request time: there is no driver and no
// trip yet. Card is recorded as the payment method (the 2.8% + $0.50 fee
// shows in the quote); no card details are collected here.

export default function RideBooking({ customer, onRideRequested }) {
  const [pickup, setPickup] = useState(EMPTY_ADDR())
  const [dropoff, setDropoff] = useState(EMPTY_ADDR())
  const [riderName, setRiderName] = useState('')
  const [riderPhone, setRiderPhone] = useState('')
  const [service, setService] = useState('anyride')
  const [multiService, setMultiService] = useState(false)
  const [multiSelected, setMultiSelected] = useState(['anyride'])
  const [childFriendly, setChildFriendly] = useState(false)
  const [filter, setFilter] = useState('all')
  const [payment, setPayment] = useState('Cash')
  const [quote, setQuote] = useState(null) // {distanceKm, estimated, tiers:[...]}
  const [quoteLoading, setQuoteLoading] = useState(false)
  const [quoteError, setQuoteError] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [confirmation, setConfirmation] = useState(null)
  const [cancelling, setCancelling] = useState(false)
  const geocodedRef = useRef({})

  // Prefill rider from the signed-in account (editable).
  useEffect(() => {
    if (customer) {
      setRiderName((v) => v || customer.name || '')
      setRiderPhone((v) => v || customer.phone || '')
    }
  }, [customer])

  const resolveCoords = useCallback(async (addr, key) => {
    if (!addr.address?.trim() || (addr.lat !== null && addr.lng !== null)) return addr
    const cacheKey = `${key}:${addr.address.trim().toLowerCase()}`
    if (geocodedRef.current[cacheKey] !== undefined) {
      const hit = geocodedRef.current[cacheKey]
      return hit ? { ...addr, ...hit } : addr
    }
    const found = await tryGeocode(addr.address.trim())
    geocodedRef.current[cacheKey] = found
    return found ? { ...addr, ...found } : addr
  }, [])

  const routeReady = useMemo(
    () => pickup.address.trim().length > 0 && dropoff.address.trim().length > 0,
    [pickup.address, dropoff.address],
  )

  // Live quote for all four tiers whenever the route changes (one call).
  useEffect(() => {
    if (!routeReady) {
      setQuote(null)
      setQuoteError('')
      return
    }
    let alive = true
    const t = setTimeout(async () => {
      setQuoteLoading(true)
      setQuoteError('')
      try {
        const [p, d] = await Promise.all([
          resolveCoords(pickup, 'pickup'),
          resolveCoords(dropoff, 'dropoff'),
        ])
        const withFallback = (a) =>
          a.lat !== null && a.lng !== null ? a : { ...a, ...SG_CENTRE }
        const data = await getRideQuote({
          pickup: toApiAddress(withFallback(p)),
          dropoff: toApiAddress(withFallback(d)),
          paymentMethod: payment,
        })
        if (alive) setQuote(data)
      } catch (err) {
        if (alive) {
          setQuote(null)
          setQuoteError(err.message)
        }
      } finally {
        if (alive) setQuoteLoading(false)
      }
    }, 400)
    return () => {
      alive = false
      clearTimeout(t)
    }
  }, [routeReady, pickup, dropoff, payment, resolveCoords])

  // Services shown after the filter chips + Child-Friendly checkbox.
  const visibleServices = useMemo(
    () => RIDE_SERVICES.filter((s) => serviceMatchesFilter(s, filter, childFriendly)),
    [filter, childFriendly],
  )

  // Keys the rider has picked: one in single mode, several in multi.
  const selectedKeys = useMemo(
    () => (multiService ? multiSelected : [service]),
    [multiService, multiSelected, service],
  )

  // If a filter / the Child-Friendly box hides every selected service,
  // fall back to the first visible one so the form never points at a
  // service the rider can no longer see.
  useEffect(() => {
    if (visibleServices.length === 0) return
    const visible = new Set(visibleServices.map((s) => s.key))
    if (multiService) {
      if (!multiSelected.some((k) => visible.has(k))) {
        setMultiSelected([visibleServices[0].key])
      }
    } else if (!visible.has(service)) {
      setService(visibleServices[0].key)
    }
  }, [visibleServices, multiService, multiSelected, service])

  // The fare shown and charged is the LOWEST fixed fare among the
  // selected services. Metered services have no fixed fare (fareCents
  // null) and are never the effective quote.
  const selectedQuote = useMemo(() => {
    if (!quote || !Array.isArray(quote.tiers)) return null
    const fixed = quote.tiers.filter(
      (q) => selectedKeys.includes(q.tier) && !q.metered && q.fareCents != null,
    )
    if (!fixed.length) return null
    return fixed.reduce((a, b) => (b.fareCents < a.fareCents ? b : a))
  }, [quote, selectedKeys])

  const anyMeteredSelected = useMemo(() => {
    const byKey = new Map(RIDE_SERVICES.map((s) => [s.key, s]))
    return selectedKeys.some((k) => byKey.get(k)?.pricing === 'metered')
  }, [selectedKeys])

  const dropWindow = useMemo(
    () => (quote?.distanceKm ? dropoffWindowText(quote.distanceKm) : null),
    [quote],
  )

  const cardFeeCents = useMemo(() => {
    if (payment !== 'Card' || !selectedQuote) return 0
    return selectedQuote.cardFeeCents || 0
  }, [payment, selectedQuote])

  const totalCents = useMemo(() => {
    if (!selectedQuote) return 0
    return selectedQuote.totalCents ?? selectedQuote.fareCents
  }, [selectedQuote])

  const toggleService = (key) => {
    if (multiService) {
      setMultiSelected((prev) =>
        prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key],
      )
    } else {
      setService(key)
    }
  }

  const toggleMultiService = () => {
    if (!multiService) {
      // Turning multi on: start from the service already picked.
      setMultiSelected([service])
      setMultiService(true)
    } else {
      // Turning multi off: keep the cheapest picked service.
      const byKey = new Map(RIDE_SERVICES.map((s) => [s.key, s]))
      const fixed = multiSelected.filter((k) => byKey.get(k)?.pricing === 'fixed')
      if (fixed.length) setService(fixed[0])
      setMultiService(false)
    }
  }

  const toggleChildFriendly = () => {
    if (!childFriendly) {
      // Booster-seat cars only: Junior + Junior Large.
      if (multiService) setMultiSelected(['junior'])
      else setService('junior')
    }
    setChildFriendly(!childFriendly)
  }

  const mapPoints = useMemo(() => {
    const pts = []
    if (pickup.lat !== null && pickup.lng !== null)
      pts.push({ lat: pickup.lat, lng: pickup.lng, label: pickup.address, kind: 'pickup' })
    if (dropoff.lat !== null && dropoff.lng !== null)
      pts.push({ lat: dropoff.lat, lng: dropoff.lng, label: dropoff.address, kind: 'dropoff' })
    return pts
  }, [pickup, dropoff])

  const swap = () => {
    setPickup(dropoff)
    setDropoff(pickup)
  }

  const resetForm = () => {
    setPickup(EMPTY_ADDR())
    setDropoff(EMPTY_ADDR())
    setService('anyride')
    setMultiService(false)
    setMultiSelected(['anyride'])
    setChildFriendly(false)
    setFilter('all')
    setPayment('Cash')
    setQuote(null)
    setConfirmation(null)
  }

  const submit = async (e) => {
    e.preventDefault()
    setError('')
    if (!pickup.address.trim()) return setError('Enter a pickup address.')
    if (!dropoff.address.trim()) return setError('Enter a drop-off address.')
    if (!riderName.trim() || !riderPhone.trim())
      return setError('Rider name and contact number are required — the driver needs to reach you.')
    setBusy(true)
    try {
      const [p, d] = await Promise.all([
        resolveCoords(pickup, 'pickup'),
        resolveCoords(dropoff, 'dropoff'),
      ])
      const withFallback = (a) =>
        a.lat !== null && a.lng !== null ? a : { ...a, ...SG_CENTRE }
      const body = {
        pickup: toApiAddress(withFallback(p)),
        dropoff: toApiAddress(withFallback(d)),
        pickupLevel: p.level || '',
        pickupUnit: p.unit || '',
        dropoffLevel: d.level || '',
        dropoffUnit: d.unit || '',
        ...(multiService ? { tiers: multiSelected } : { tier: service }),
        riderName: riderName.trim(),
        riderPhone: riderPhone.trim(),
        paymentMethod: payment,
        token: getToken(),
      }
      const data = await requestRide(body)
      setConfirmation({
        rideNumber: data.rideNumber || '',
        serviceLabel: data.serviceLabel || '',
        pricing: data.pricing || (anyMeteredSelected ? 'metered' : 'fixed'),
        fareCents: data.fareCents ?? totalCents,
        totalCents: data.totalCents ?? totalCents,
      })
      onRideRequested?.()
    } catch (err) {
      setError(err.message)
    } finally {
      setBusy(false)
    }
  }

  if (confirmation) {
    return (
      <div className="max-w-md mx-auto px-4 py-10">
        <div className="rounded-2xl bg-white border border-gray-200 p-6 text-center shadow-sm">
          <div className="mx-auto w-14 h-14 rounded-full bg-blue-100 flex items-center justify-center text-2xl text-blue-600 font-bold">
            ✓
          </div>
          <h2 className="text-xl font-bold mt-4">Ride requested</h2>
          <p className="text-gray-600 mt-1">
            Finding your driver… Your ride stays here until a driver accepts it.
          </p>
          <div className="mt-5 rounded-lg bg-gray-50 px-4 py-3 text-left space-y-1">
            <div className="flex justify-between">
              <span className="text-gray-500 text-sm">Ride</span>
              <span className="font-bold">{confirmation.rideNumber || '—'}</span>
            </div>
            {confirmation.serviceLabel && (
              <div className="flex justify-between gap-3">
                <span className="text-gray-500 text-sm shrink-0">Service</span>
                <span className="font-semibold text-right">{confirmation.serviceLabel}</span>
              </div>
            )}
            <div className="flex justify-between">
              <span className="text-gray-500 text-sm">Fare</span>
              <span className="font-bold">
                {confirmation.pricing === 'metered' ? 'Metered' : fmtCents(confirmation.totalCents)}
              </span>
            </div>
            <div className="flex justify-between">
              <span className="text-gray-500 text-sm">Payment</span>
              <span className="font-semibold">{payment}</span>
            </div>
          </div>
          <p className="text-xs text-gray-500 mt-3">
            The driver side is not connected yet, so no driver can accept this ride right now.
            Nothing is charged until a trip happens.
          </p>
          {error && <p className="text-sm text-red-600 mt-3">{error}</p>}
          <div className="mt-6 space-y-2">
            <button
              type="button"
              onClick={() => {
                resetForm()
                onRideRequested?.('rides')
              }}
              className="w-full rounded-lg bg-blue-600 py-3 font-semibold text-white"
            >
              View My Rides
            </button>
            <button
              type="button"
              onClick={resetForm}
              className="w-full rounded-lg border border-gray-300 bg-white py-3 font-semibold text-gray-700"
            >
              Book another ride
            </button>
            {confirmation.rideNumber && (
              <button
                type="button"
                disabled={cancelling}
                onClick={async () => {
                  if (!window.confirm(`Cancel ride ${confirmation.rideNumber}?`)) return
                  setCancelling(true)
                  setError('')
                  try {
                    await cancelRide(getToken(), confirmation.rideNumber)
                    resetForm()
                  } catch (err) {
                    setError(err.message)
                  } finally {
                    setCancelling(false)
                  }
                }}
                className="w-full rounded-lg border border-red-200 bg-white py-3 font-semibold text-red-600"
              >
                {cancelling ? 'Cancelling…' : 'Cancel ride'}
              </button>
            )}
          </div>
        </div>
      </div>
    )
  }

  return (
    <form onSubmit={submit} className="pb-24">
      {/* Blue band with white route card overlapping */}
      <div className="bg-blue-700 px-4 pt-5 pb-16">
        <h1 className="text-white text-lg font-bold">Book a ride</h1>
        <p className="text-blue-100 text-sm">GoRideSG — rides across Singapore, 0% commission.</p>
      </div>

      <div className="px-4 -mt-12 max-w-2xl mx-auto">
        <div className="rounded-2xl bg-white shadow-md border border-gray-100 p-4">
          {/* Route: pickup ring / dashed connector / drop-off pin */}
          <div className="flex gap-3">
            <div className="flex flex-col items-center pt-2">
              <div className="w-4 h-4 rounded-full border-[3px] border-green-600 bg-white" />
              <div className="w-px flex-1 border-l-2 border-dashed border-gray-300 my-1 min-h-[24px]" />
              <div className="w-4 h-4 rounded-full bg-red-600 border-2 border-white shadow" />
            </div>
            <div className="flex-1 space-y-3 min-w-0">
              <AddressField
                label="Pickup"
                value={pickup}
                onChange={setPickup}
                placeholder="Where to pick you up"
              />
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={swap}
                  className="text-xs font-semibold text-blue-700 border border-blue-600 rounded-full px-3 py-1.5"
                >
                  Swap
                </button>
              </div>
              <AddressField
                label="Drop-off"
                value={dropoff}
                onChange={setDropoff}
                placeholder="Where to drop you off"
                alwaysOfferTyped
              />
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block text-xs font-semibold text-gray-500 mb-1">Rider name</label>
                  <input
                    type="text"
                    value={riderName}
                    onChange={(e) => setRiderName(e.target.value)}
                    placeholder="Rider name"
                    className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm outline-none focus:border-blue-500"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-gray-500 mb-1">Rider contact</label>
                  <input
                    type="tel"
                    value={riderPhone}
                    onChange={(e) => setRiderPhone(e.target.value)}
                    placeholder="Contact number"
                    className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm outline-none focus:border-blue-500"
                  />
                </div>
              </div>
            </div>
          </div>

          {/* Route map */}
          {mapPoints.length > 0 && (
            <div className="mt-4">
              <RouteMap points={mapPoints} height={220} />
            </div>
          )}
          {quote?.estimated && (
            <p className="text-xs text-gray-500 mt-2">
              Fare is an estimate from central Singapore — pick a suggested address for an exact fare.
            </p>
          )}
        </div>

        {/* Ride services — TADA-style list: filters, Child-Friendly,
            Multi-Service, one card per service with live price */}
        <div className="mt-5">
          <h2 className="text-base font-bold mb-2">Choose your ride</h2>

          {/* Top row: Child-Friendly + Multi-Service */}
          <div className="flex items-center justify-between gap-3 mb-2">
            <label className="flex items-center gap-2 text-sm font-semibold text-gray-800 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={childFriendly}
                onChange={toggleChildFriendly}
                className="w-5 h-5 accent-blue-600"
              />
              Child-Friendly (&lt; 1.35m)
            </label>
            <button
              type="button"
              onClick={toggleMultiService}
              className="flex items-center gap-2 text-sm font-semibold text-gray-800"
              aria-pressed={multiService}
            >
              Multi-Service
              <span
                className={`w-11 h-6 rounded-full p-0.5 transition-colors ${
                  multiService ? 'bg-blue-600' : 'bg-gray-300'
                }`}
              >
                <span
                  className={`block w-5 h-5 rounded-full bg-white shadow transition-transform ${
                    multiService ? 'translate-x-5' : ''
                  }`}
                />
              </span>
            </button>
          </div>

          {/* Filter chips */}
          <div className="flex gap-1.5 overflow-x-auto pb-1 -mx-1 px-1">
            {RIDE_FILTERS.map((f) => (
              <button
                key={f.key}
                type="button"
                onClick={() => setFilter(f.key)}
                className={`shrink-0 rounded-full px-3 py-1.5 text-xs font-semibold ${
                  filter === f.key
                    ? 'bg-gray-800 text-white'
                    : 'bg-white border border-gray-200 text-gray-700'
                }`}
              >
                {f.label}
              </button>
            ))}
          </div>

          {/* Service cards */}
          <div className="space-y-2 mt-2">
            {visibleServices.map((svc) => {
              const q = quote?.tiers?.find((x) => x.tier === svc.key)
              const isSelected = selectedKeys.includes(svc.key)
              const price = svc.pricing === 'metered'
                ? 'Metered'
                : q
                  ? fmtCents(q.totalCents)
                  : quoteLoading
                    ? '…'
                    : '—'
              return (
                <button
                  key={svc.key}
                  type="button"
                  onClick={() => toggleService(svc.key)}
                  className={`w-full rounded-xl border p-3 text-left ${
                    isSelected
                      ? 'border-blue-600 bg-blue-50 ring-1 ring-blue-600'
                      : 'border-gray-200 bg-white'
                  }`}
                >
                  <div className="flex gap-3 items-center">
                    <div className="relative shrink-0 w-28 h-14 rounded-xl bg-white border border-gray-100 overflow-hidden flex items-center justify-center">
                      <img src={svc.photo} alt={svc.label} className="w-full h-full object-contain" />
                      {svc.badge && (
                        <span className="absolute top-0.5 right-0.5 w-5 h-5 rounded-full bg-white border border-gray-200 shadow-sm flex items-center justify-center">
                          <ServiceBadge badge={svc.badge} />
                        </span>
                      )}
                    </div>
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-1.5">
                        <span className="font-bold text-sm">{svc.label}</span>
                        <span className="inline-flex items-center gap-0.5 text-xs text-gray-500">
                          <PersonIcon />
                          {svc.seats}
                        </span>
                      </div>
                      {dropWindow && (
                        <div className="text-xs text-gray-500">{dropWindow}</div>
                      )}
                      <div className="text-xs text-gray-500 truncate">{svc.note}</div>
                    </div>
                    <div className="shrink-0 text-right">
                      <div className="font-bold text-base">{price}</div>
                      {multiService && isSelected && (
                        <div className="text-blue-600 font-bold">✓</div>
                      )}
                    </div>
                  </div>
                </button>
              )
            })}
            {visibleServices.length === 0 && (
              <div className="rounded-xl bg-white border border-gray-200 p-4 text-sm text-gray-500">
                No services match this filter.
              </div>
            )}
          </div>
          {multiService && (
            <p className="text-xs text-gray-500 mt-2">
              Multi-Service is on — tick more than one ride. The fare shown and charged is the
              lowest of the services you pick.
            </p>
          )}
        </div>

        {/* Payment */}
        <div className="mt-5 rounded-2xl bg-white border border-gray-200 p-4">
          <h2 className="text-base font-bold mb-2">Payment</h2>
          <div className="grid grid-cols-2 gap-2">
            {['Cash', 'Card'].map((m) => (
              <button
                key={m}
                type="button"
                onClick={() => setPayment(m)}
                className={`rounded-lg border py-2.5 text-sm font-semibold ${
                  payment === m
                    ? 'border-blue-600 bg-blue-50 text-blue-700'
                    : 'border-gray-200 text-gray-700'
                }`}
              >
                {m}
              </button>
            ))}
          </div>
          {payment === 'Card' && (
            <p className="text-xs text-gray-500 mt-3">
              Card is recorded as your payment method. Nothing is charged until a trip happens —
              the driver side is not connected yet.
            </p>
          )}

          {/* Fare breakdown */}
          <div className="mt-4 space-y-1 text-sm">
            {quoteLoading && <div className="text-gray-500">Calculating fare…</div>}
            {quoteError && <div className="text-red-600">{quoteError}</div>}
            {selectedQuote && !anyMeteredSelected && (
              <>
                {multiService && selectedKeys.length > 1 && (
                  <div className="text-gray-500">
                    Lowest of {selectedKeys.length} services —{' '}
                    {selectedKeys
                      .map((k) => RIDE_SERVICES.find((s) => s.key === k)?.label || k)
                      .join(', ')}
                  </div>
                )}
                <div className="flex justify-between">
                  <span className="text-gray-500">Ride fare</span>
                  <span className="font-semibold">{fmtCents(selectedQuote.fareCents)}</span>
                </div>
                {payment === 'Card' && (
                  <div className="flex justify-between">
                    <span className="text-gray-500">Card payment fee (2.8% + $0.50)</span>
                    <span className="font-semibold">{fmtCents(cardFeeCents)}</span>
                  </div>
                )}
                {quote.distanceKm > 0 && (
                  <div className="flex justify-between">
                    <span className="text-gray-500">Distance</span>
                    <span className="font-semibold">{quote.distanceKm.toFixed(1)} km</span>
                  </div>
                )}
                <div className="flex justify-between border-t border-gray-100 pt-1">
                  <span className="font-semibold">Total</span>
                  <span className="font-bold text-base">{fmtCents(totalCents)}</span>
                </div>
              </>
            )}
            {!quoteLoading && !quoteError && anyMeteredSelected && (
              <div className="space-y-1">
                {quote?.distanceKm > 0 && (
                  <div className="flex justify-between">
                    <span className="text-gray-500">Distance</span>
                    <span className="font-semibold">{quote.distanceKm.toFixed(1)} km</span>
                  </div>
                )}
                <div className="flex justify-between">
                  <span className="text-gray-500">Fare</span>
                  <span className="font-semibold">Metered</span>
                </div>
                <div className="text-gray-500">
                  Metered — fare by meter. The taxi meter decides the final fare; nothing is
                  charged until the trip ends.
                </div>
              </div>
            )}
            {!selectedQuote && !quoteLoading && !quoteError && !anyMeteredSelected && (
              <div className="text-gray-500">Enter pickup and drop-off addresses to see the fare.</div>
            )}
          </div>

          {error && (
            <div className="mt-3 rounded-lg bg-red-50 border border-red-200 px-3 py-2 text-sm text-red-700">
              {error}
            </div>
          )}
          <button
            type="submit"
            disabled={busy || (!selectedQuote && !anyMeteredSelected)}
            className="mt-4 w-full rounded-lg bg-blue-600 py-3.5 text-base font-semibold text-white hover:bg-blue-700 disabled:opacity-50"
          >
            {busy
              ? 'Requesting…'
              : anyMeteredSelected
                ? 'Request ride · Metered'
                : selectedQuote
                  ? `Request ride · ${fmtCents(totalCents)}`
                  : 'Request ride'}
          </button>
        </div>
      </div>
    </form>
  )
}

// (Popular places chips removed 2026-12-07 at Jayson's request — GoRide
// booking now uses address search only.)

// Service cards now show vehicle photos (client/public/*.jpg) with a
// small badge overlay — the old generic CarIcon was removed 2026-12-07.

// Small overlay badges on the service photos, like TADA's cards
// (bolt on GO, paw on Pets, child on Junior, leaf on Go Green,
// wheelchair on Wheelchair Space). Plain SVG shapes, no brand marks.
function ServiceBadge({ badge }) {
  if (badge === 'bolt') {
    return (
      <svg viewBox="0 0 24 24" className="w-3.5 h-3.5" aria-hidden="true">
        <path d="M13 2 L3 14 h7 l-1 8 10-12 h-7 l1-8 z" fill="#f59e0b" />
      </svg>
    )
  }
  if (badge === 'paw') {
    return (
      <svg viewBox="0 0 24 24" className="w-3.5 h-3.5" aria-hidden="true">
        <g fill="#374151">
          <ellipse cx="12" cy="15.5" rx="5" ry="4.2" />
          <circle cx="6.5" cy="10.5" r="1.9" />
          <circle cx="10" cy="7.5" r="1.9" />
          <circle cx="14.5" cy="7.5" r="1.9" />
          <circle cx="18" cy="10.5" r="1.9" />
        </g>
      </svg>
    )
  }
  if (badge === 'child') {
    return (
      <svg viewBox="0 0 24 24" className="w-3.5 h-3.5" aria-hidden="true">
        <g fill="#2563eb">
          <circle cx="12" cy="6.5" r="3.2" />
          <path d="M4 21 Q4 12.5 12 12.5 Q20 12.5 20 21 Z" />
        </g>
      </svg>
    )
  }
  if (badge === 'leaf') {
    return (
      <svg viewBox="0 0 24 24" className="w-3.5 h-3.5" aria-hidden="true">
        <path d="M12 3 C6.5 7 5 12.5 12 21 C19 12.5 17.5 7 12 3 Z" fill="#16a34a" />
      </svg>
    )
  }
  if (badge === 'wheelchair') {
    return (
      <svg viewBox="0 0 24 24" className="w-3.5 h-3.5" aria-hidden="true">
        <g fill="none" stroke="#2563eb" strokeWidth="1.8" strokeLinecap="round">
          <circle cx="10.5" cy="17" r="5" />
          <path d="M13.5 8 v5.5 h5.5 l2.5 5" strokeWidth="2.2" />
        </g>
        <circle cx="13.5" cy="4.8" r="2.3" fill="#2563eb" />
      </svg>
    )
  }
  return null
}

function PersonIcon() {
  return (
    <svg viewBox="0 0 12 12" className="w-3 h-3" aria-hidden="true">
      <circle cx="6" cy="3.2" r="2" fill="currentColor" />
      <path d="M1.8 11 Q1.8 6.8 6 6.8 Q10.2 6.8 10.2 11 Z" fill="currentColor" />
    </svg>
  )
}
