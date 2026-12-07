import { useCallback, useEffect, useState } from 'react'
import RouteMap from './RouteMap'
import {
  cancelRide,
  getToken,
  listMyRides,
  normRide,
  rateRide,
} from './api'
import { composeAddress, fmtCents, formatDateTime } from './utils'
import {
  RIDE_ACTIVE_STATUSES,
  rideFareCents,
  rideStatusLabel,
  rideTierLabel,
  rideTrackingLineFor,
} from './ride'

// My Rides — trip history for the GoRideSG side.
// Live status: searching → assigned → arrived → started → completed.
// The driver side is NOT merged, so a ride sits in "Finding your
// driver…" until the driver side is connected — no driver is invented.
// Cancelled rides show $0.00, the same rule as delivery orders.

export default function Rides() {
  const [rides, setRides] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [unavailable, setUnavailable] = useState(false)
  const [cancelling, setCancelling] = useState(null)
  const [ratingBusy, setRatingBusy] = useState(null)

  const load = useCallback(async (quiet = false) => {
    if (!quiet) setLoading(true)
    try {
      const data = await listMyRides(getToken(), 50)
      const raw = Array.isArray(data.rides) ? data.rides : Array.isArray(data) ? data : []
      setRides(raw.map(normRide).filter(Boolean))
      setUnavailable(Boolean(data.ridesUnavailable))
      setError('')
    } catch (err) {
      setError(err.message)
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    load()
  }, [load])

  // Poll for updates while any ride is active.
  const hasActive = rides.some((r) => RIDE_ACTIVE_STATUSES.includes(r.status))
  useEffect(() => {
    if (!hasActive) return
    const t = setInterval(() => load(true), 15000)
    return () => clearInterval(t)
  }, [hasActive, load])

  const cancel = async (ride) => {
    if (!ride.rideNumber) return
    if (!window.confirm(`Cancel ride ${ride.rideNumber}?`)) return
    setCancelling(ride.rideNumber)
    try {
      await cancelRide(getToken(), ride.rideNumber)
      setNotice(`Ride ${ride.rideNumber} cancelled.`)
      await load(true)
    } catch (err) {
      setError(err.message)
    } finally {
      setCancelling(null)
    }
  }

  const rate = async (ride, stars) => {
    if (!ride.rideNumber) return
    setRatingBusy(ride.rideNumber)
    try {
      await rateRide(getToken(), ride.rideNumber, stars)
      setNotice(`Thanks — you rated ride ${ride.rideNumber} ${stars} star${stars > 1 ? 's' : ''}.`)
      await load(true)
    } catch (err) {
      setError(err.message)
    } finally {
      setRatingBusy(null)
    }
  }

  return (
    <div className="max-w-2xl mx-auto px-4 py-5 pb-24">
      <h1 className="text-xl font-bold mb-3">My Rides</h1>
      {error && (
        <div className="rounded-lg bg-red-50 border border-red-200 px-3 py-2 text-sm text-red-700 mb-3">
          {error}
        </div>
      )}
      {notice && (
        <div className="rounded-lg bg-green-50 border border-green-200 px-3 py-2 text-sm text-green-700 mb-3">
          {notice}
        </div>
      )}
      {unavailable && (
        <div className="rounded-lg bg-blue-50 border border-blue-200 px-3 py-2 text-sm text-blue-700 mb-3">
          Ride booking is being set up — your rides will show here once the ride table is ready.
        </div>
      )}
      {loading && rides.length === 0 && <div className="text-gray-500 text-sm">Loading your rides…</div>}
      {!loading && !unavailable && rides.length === 0 && (
        <div className="rounded-2xl bg-white border border-gray-200 p-6 text-center text-sm text-gray-500">
          You have no rides yet. Book your first ride from the Book tab.
        </div>
      )}

      <div className="space-y-4">
        {rides.map((r) => {
          const isActive = RIDE_ACTIVE_STATUSES.includes(r.status)
          const trackingLine = rideTrackingLineFor(r.status)
          return (
            <article key={r.id || r.rideNumber} className="rounded-2xl bg-white border border-gray-200 shadow-sm overflow-hidden">
              <div className="p-4">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-bold">{r.rideNumber}</span>
                  <span
                    className={`text-xs font-semibold px-2.5 py-1 rounded-full ${
                      r.status === 'completed'
                        ? 'bg-green-100 text-green-700'
                        : r.status === 'cancelled'
                          ? 'bg-gray-100 text-gray-600'
                          : 'bg-blue-100 text-blue-700'
                    }`}
                  >
                    {rideStatusLabel(r.status)}
                  </span>
                </div>
                <div className="text-xs text-gray-400 mt-0.5">{formatDateTime(r.createdAt)}</div>

                <div className="mt-3 space-y-1.5 text-sm">
                  <div className="flex gap-2">
                    <span className="text-green-600 font-bold">●</span>
                    <span className="min-w-0">
                      {composeAddress(r.pickupAddress, r.pickupLevel, r.pickupUnit)}
                    </span>
                  </div>
                  <div className="flex gap-2">
                    <span className="text-red-600 font-bold">●</span>
                    <span className="min-w-0">
                      {composeAddress(r.dropoffAddress, r.dropoffLevel, r.dropoffUnit)}
                    </span>
                  </div>
                </div>

                <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-sm text-gray-600">
                  <span>{rideTierLabel(r.tier)}</span>
                  <span>{r.paymentMethod || ''}</span>
                  {r.distanceKm !== null && r.distanceKm !== undefined && (
                    <span>{Number(r.distanceKm).toFixed(1)} km</span>
                  )}
                  {r.estimated && <span>Estimated fare</span>}
                </div>

                {r.driverName && (
                  <div className="mt-3 rounded-lg bg-gray-50 px-3 py-2 text-sm">
                    <div className="font-semibold">Driver: {r.driverName}</div>
                    <div className="text-gray-600">
                      {[r.driverVehicle, r.driverPlate].filter(Boolean).join(' · ')}
                    </div>
                    {r.driverPhone && (
                      <a href={`tel:${r.driverPhone}`} className="font-semibold text-blue-700">
                        Call driver · {r.driverPhone}
                      </a>
                    )}
                    {trackingLine && (
                      <div className="mt-1 font-semibold text-blue-700">{trackingLine}</div>
                    )}
                  </div>
                )}
                {!r.driverName && isActive && trackingLine && (
                  <div className="mt-3 rounded-lg bg-blue-50 px-3 py-2 text-sm font-semibold text-blue-700">
                    {trackingLine}
                  </div>
                )}

                {(r.pickupLat !== null || r.dropoffLat !== null) && (
                  <div className="mt-3">
                    <RouteMap
                      points={[
                        r.pickupLat !== null
                          ? { lat: r.pickupLat, lng: r.pickupLng, label: r.pickupAddress, kind: 'pickup' }
                          : null,
                        r.dropoffLat !== null
                          ? { lat: r.dropoffLat, lng: r.dropoffLng, label: r.dropoffAddress, kind: 'dropoff' }
                          : null,
                      ].filter(Boolean)}
                      height={200}
                    />
                  </div>
                )}

                <div className="mt-3 space-y-1 text-sm">
                  <div className="flex justify-between">
                    <span className="text-gray-500">Ride fare</span>
                    <span>{r.pricing === 'metered' ? 'Metered' : fmtCents(rideFareCents(r))}</span>
                  </div>
                  {r.paymentMethod === 'Card' && r.cardFeeCents > 0 && r.status !== 'cancelled' && (
                    <div className="flex justify-between">
                      <span className="text-gray-500">Card payment fee</span>
                      <span>{fmtCents(r.cardFeeCents)}</span>
                    </div>
                  )}
                  <div className="flex justify-between font-semibold">
                    <span>Total</span>
                    <span>
                      {r.status === 'cancelled'
                        ? fmtCents(0)
                        : r.pricing === 'metered'
                          ? 'Metered'
                          : fmtCents((r.totalCents ?? r.fareCents) || 0)}
                    </span>
                  </div>
                </div>

                {r.status === 'completed' && (
                  <div className="mt-3">
                    {r.rating ? (
                      <div className="text-sm text-gray-600">
                        You rated this trip {'★'.repeat(r.rating)}{'☆'.repeat(5 - r.rating)}
                      </div>
                    ) : (
                      <div>
                        <div className="text-sm font-semibold mb-1">Rate this trip</div>
                        <div className="flex gap-1">
                          {[1, 2, 3, 4, 5].map((s) => (
                            <button
                              key={s}
                              type="button"
                              disabled={ratingBusy === r.rideNumber}
                              onClick={() => rate(r, s)}
                              aria-label={`Rate ${s} star${s > 1 ? 's' : ''}`}
                              className="text-2xl text-amber-500 disabled:opacity-50"
                            >
                              ★
                            </button>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                )}

                {isActive && (
                  <div className="mt-3">
                    <button
                      type="button"
                      onClick={() => cancel(r)}
                      disabled={cancelling === r.rideNumber}
                      className="rounded-lg border border-red-300 text-red-600 px-3 py-2 text-sm font-semibold disabled:opacity-50"
                    >
                      {cancelling === r.rideNumber ? 'Cancelling…' : 'Cancel ride'}
                    </button>
                  </div>
                )}
              </div>
            </article>
          )
        })}
      </div>
    </div>
  )
}
