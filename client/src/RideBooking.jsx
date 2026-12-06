import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import AddressField from './AddressField'
import RouteMap from './RouteMap'
import { EMPTY_ADDR, LevelUnitRow, SG_CENTRE, toApiAddress, tryGeocode } from './Booking'
import {
  getRideQuote,
  requestRide,
  getToken,
} from './api'
import { fmtCents } from './utils'
import { RIDE_PLACES, RIDE_TIERS } from './ride'

// GoRideSG ride booking — the ride half of the merged customer app.
// Same address search as delivery (OneMap via the server + Photon direct
// from the phone, same stay-visible behaviour), Level + Unit boxes on
// both ends, rider name/contact prefilled from the account (required —
// the driver needs to reach the rider), 4 vehicle tiers with live
// distance-based fares, Cash / Card, then Request ride.
//
// Card rides are NOT charged at request time: there is no driver and no
// trip yet. Card is recorded as the payment method (the 2.8% + $0.50 fee
// shows in the quote); no card details are collected here.

export default function RideBooking({ customer, onRideRequested }) {
  const [pickup, setPickup] = useState(EMPTY_ADDR())
  const [dropoff, setDropoff] = useState(EMPTY_ADDR())
  const [riderName, setRiderName] = useState('')
  const [riderPhone, setRiderPhone] = useState('')
  const [tier, setTier] = useState('economy')
  const [payment, setPayment] = useState('Cash')
  const [quote, setQuote] = useState(null) // {distanceKm, estimated, tiers:[...]}
  const [quoteLoading, setQuoteLoading] = useState(false)
  const [quoteError, setQuoteError] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [confirmation, setConfirmation] = useState(null)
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

  const selectedQuote = useMemo(() => {
    if (!quote || !Array.isArray(quote.tiers)) return null
    return quote.tiers.find((q) => q.tier === tier) || quote.tiers[0] || null
  }, [quote, tier])

  const cardFeeCents = useMemo(() => {
    if (payment !== 'Card' || !selectedQuote) return 0
    return selectedQuote.cardFeeCents || 0
  }, [payment, selectedQuote])

  const totalCents = useMemo(() => {
    if (!selectedQuote) return 0
    return selectedQuote.totalCents ?? selectedQuote.fareCents
  }, [selectedQuote])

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

  const applyPlace = (place, which) => {
    const addr = { address: place.address, lat: place.lat, lng: place.lng, level: '', unit: '' }
    if (which === 'pickup') setPickup(addr)
    else setDropoff(addr)
  }

  const resetForm = () => {
    setPickup(EMPTY_ADDR())
    setDropoff(EMPTY_ADDR())
    setTier('economy')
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
        tier,
        riderName: riderName.trim(),
        riderPhone: riderPhone.trim(),
        paymentMethod: payment,
        token: getToken(),
      }
      const data = await requestRide(body)
      setConfirmation({
        rideNumber: data.rideNumber || '',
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
            <div className="flex justify-between">
              <span className="text-gray-500 text-sm">Fare</span>
              <span className="font-bold">{fmtCents(confirmation.totalCents)}</span>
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
              <PopularPlaces onPick={(pl) => applyPlace(pl, 'pickup')} />
              <LevelUnitRow value={pickup} onChange={setPickup} />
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
              <PopularPlaces onPick={(pl) => applyPlace(pl, 'dropoff')} />
              <LevelUnitRow value={dropoff} onChange={setDropoff} />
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

        {/* Ride types — live prices per tier */}
        <div className="mt-5">
          <h2 className="text-base font-bold mb-2">Choose your ride</h2>
          <div className="grid grid-cols-2 gap-2">
            {RIDE_TIERS.map((t) => {
              const q = quote?.tiers?.find((x) => x.tier === t.key)
              return (
                <button
                  key={t.key}
                  type="button"
                  onClick={() => setTier(t.key)}
                  className={`rounded-xl border p-3 text-left ${
                    tier === t.key
                      ? 'border-blue-600 bg-blue-50 ring-1 ring-blue-600'
                      : 'border-gray-200 bg-white'
                  }`}
                >
                  <div className="font-semibold text-sm">{t.label}</div>
                  <div className="text-xs text-gray-500">{t.seats} · {t.note}</div>
                  <div className="text-sm font-bold mt-1">
                    {q ? fmtCents(q.totalCents) : quoteLoading ? '…' : '—'}
                  </div>
                </button>
              )
            })}
          </div>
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
            {selectedQuote && (
              <>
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
            {!selectedQuote && !quoteLoading && !quoteError && (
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
            disabled={busy || !selectedQuote}
            className="mt-4 w-full rounded-lg bg-blue-600 py-3.5 text-base font-semibold text-white hover:bg-blue-700 disabled:opacity-50"
          >
            {busy
              ? 'Requesting…'
              : selectedQuote
                ? `Request ride · ${fmtCents(totalCents)}`
                : 'Request ride'}
          </button>
        </div>
      </div>
    </form>
  )
}

// The 12 preset Singapore places from the old RideSG — tap to fill the
// address field (address + exact coordinates, so the fare is exact).
function PopularPlaces({ onPick }) {
  return (
    <div>
      <div className="text-xs font-semibold text-gray-500 mb-1.5">Popular places</div>
      <div className="flex flex-wrap gap-1.5">
        {RIDE_PLACES.map((p) => (
          <button
            key={p.label}
            type="button"
            onClick={() => onPick(p)}
            className="rounded-full bg-blue-50 border border-blue-200 px-2.5 py-1 text-xs font-semibold text-blue-700"
          >
            {p.label}
          </button>
        ))}
      </div>
    </div>
  )
}
