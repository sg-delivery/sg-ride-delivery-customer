import { useEffect, useRef } from 'react'
import L from 'leaflet'

// Leaflet route map (OpenStreetMap tiles) with numbered pins.
// Points: [{lat, lng, label, kind: 'pickup'|'stop'|'dropoff'}]
// driverPos: {lat, lng} | null — live driver position while in progress.
// driverStale: true when the driver position is older than 2 minutes —
// the dot renders dimmed/grey and the popup says when it was last seen.
// driverUpdatedLabel: short freshness label, e.g. 'just now' / '3 min ago'.
// nextTarget: {lat, lng} | null — the stop the driver is heading to next
// (pickup while accepted/arrived, drop-off while picked_up); a dashed
// blue line is drawn from the driver dot to it.
//
// Fit behaviour: the parent rebuilds the points array on every render, so
// fitting on every effect run yanks zoom/centre back on each poll. The
// view is fitted only when the stop set actually changes (compared by
// value, not by array identity — first mount included). On driver
// updates the marker just moves; the map pans only if the driver leaves
// the visible viewport, and never resets the zoom.

const KIND_COLORS = {
  pickup: '#16a34a',
  stop: '#f97316',
  dropoff: '#dc2626',
}

function pinIcon(number, kind) {
  const color = KIND_COLORS[kind] || '#f97316'
  return L.divIcon({
    className: '',
    html: `<div style="width:28px;height:28px;border-radius:50%;background:${color};color:#fff;display:flex;align-items:center;justify-content:center;font-weight:700;font-size:13px;border:2px solid #fff;box-shadow:0 1px 4px rgba(0,0,0,.4)">${number}</div>`,
    iconSize: [28, 28],
    iconAnchor: [14, 14],
  })
}

function driverIcon(stale) {
  if (stale) {
    return L.divIcon({
      className: '',
      html: `<div style="width:20px;height:20px;border-radius:50%;background:#6b7280;border:3px solid #fff;box-shadow:0 0 0 4px rgba(107,114,128,.3),0 1px 4px rgba(0,0,0,.4);opacity:.75"></div>`,
      iconSize: [20, 20],
      iconAnchor: [10, 10],
    })
  }
  return L.divIcon({
    className: '',
    html: `<div style="width:20px;height:20px;border-radius:50%;background:#2563eb;border:3px solid #fff;box-shadow:0 0 0 4px rgba(37,99,235,.3),0 1px 4px rgba(0,0,0,.4)"></div>`,
    iconSize: [20, 20],
    iconAnchor: [10, 10],
  })
}

export default function RouteMap({ points = [], driverPos = null, driverStale = false, driverUpdatedLabel = null, nextTarget = null, height = 220 }) {
  const containerRef = useRef(null)
  const mapRef = useRef(null)
  const layerRef = useRef(null)
  // Value key of the last stop set the view was fitted to. Null = never fitted.
  const fittedKeyRef = useRef(null)

  useEffect(() => {
    if (!containerRef.current || mapRef.current) return
    const map = L.map(containerRef.current, {
      zoomControl: true,
      attributionControl: true,
      scrollWheelZoom: true,
    })
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
    }).addTo(map)
    map.setView([1.3521, 103.8198], 11) // Singapore
    mapRef.current = map
    layerRef.current = L.layerGroup().addTo(map)
    // The map can mount inside a hidden tab; re-check size once laid out.
    const t = setTimeout(() => map.invalidateSize(), 150)
    return () => {
      clearTimeout(t)
      map.remove()
      mapRef.current = null
      layerRef.current = null
    }
  }, [])

  useEffect(() => {
    const map = mapRef.current
    const layer = layerRef.current
    if (!map || !layer) return
    layer.clearLayers()
    const valid = points.filter((p) => p && Number.isFinite(p.lat) && Number.isFinite(p.lng))
    const latlngs = valid.map((p) => [p.lat, p.lng])
    valid.forEach((p, i) => {
      L.marker([p.lat, p.lng], { icon: pinIcon(i + 1, p.kind || 'stop') })
        .bindPopup(p.label || `Stop ${i + 1}`)
        .addTo(layer)
    })
    if (latlngs.length > 1) {
      L.polyline(latlngs, { color: '#f97316', weight: 4, opacity: 0.85 }).addTo(layer)
    }
    const driverValid = driverPos && Number.isFinite(driverPos.lat) && Number.isFinite(driverPos.lng)
    const targetValid = nextTarget && Number.isFinite(nextTarget.lat) && Number.isFinite(nextTarget.lng)
    if (driverValid) {
      L.marker([driverPos.lat, driverPos.lng], { icon: driverIcon(driverStale) })
        .bindPopup(
          driverStale && driverUpdatedLabel
            ? `Your driver — last seen ${driverUpdatedLabel}`
            : 'Your driver',
        )
        .addTo(layer)
      if (targetValid) {
        // Dashed line from the driver dot to the stop they are heading to.
        L.polyline(
          [
            [driverPos.lat, driverPos.lng],
            [nextTarget.lat, nextTarget.lng],
          ],
          { color: '#2563eb', weight: 3, opacity: 0.8, dashArray: '6 6' },
        ).addTo(layer)
      }
    }
    // Fit only when the stop set changed (value-compared, not by array
    // identity). Driver-only updates move the marker; pan only if the
    // driver has left the viewport, and never touch the zoom.
    const stopsKey = valid.map((p) => `${p.lat},${p.lng},${p.kind || ''}`).join('|')
    const boundsPoints = [...latlngs]
    if (driverValid) boundsPoints.push([driverPos.lat, driverPos.lng])
    if (targetValid) boundsPoints.push([nextTarget.lat, nextTarget.lng])
    if (fittedKeyRef.current !== stopsKey) {
      fittedKeyRef.current = stopsKey
      if (boundsPoints.length > 0) {
        map.fitBounds(L.latLngBounds(boundsPoints), { padding: [24, 24] })
      } else {
        map.setView([1.3521, 103.8198], 11)
      }
    } else if (driverValid) {
      const driverLatLng = L.latLng(driverPos.lat, driverPos.lng)
      if (!map.getBounds().contains(driverLatLng)) map.panTo(driverLatLng)
    }
  }, [points, driverPos, driverStale, driverUpdatedLabel, nextTarget])

  return (
    <div
      ref={containerRef}
      style={{ height, width: '100%', borderRadius: 12, overflow: 'hidden' }}
      className="border border-gray-200 bg-gray-100"
    />
  )
}
