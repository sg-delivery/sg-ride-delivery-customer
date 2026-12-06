// Ride / Delivery switch on the booking home (Grab-style: the customer
// picks a service first, then books). Lives above the booking form so
// both forms share the one switch.

export default function ServiceSwitch({ service, onChange }) {
  return (
    <div className="max-w-2xl mx-auto px-4 pt-4">
      <div className="grid grid-cols-2 gap-1 rounded-full bg-white border border-gray-200 p-1 shadow-sm">
        {[
          { key: 'ride', label: '🚗 Ride', sub: 'GoRideSG' },
          { key: 'delivery', label: '📦 Delivery', sub: 'SG Delivery' },
        ].map((s) => (
          <button
            key={s.key}
            type="button"
            onClick={() => onChange(s.key)}
            className={`rounded-full py-2 text-sm font-bold ${
              service === s.key
                ? s.key === 'ride'
                  ? 'bg-blue-600 text-white'
                  : 'bg-brand-600 text-white'
                : 'text-gray-600'
            }`}
          >
            {s.label} <span className="font-normal opacity-80">· {s.sub}</span>
          </button>
        ))}
      </div>
    </div>
  )
}
