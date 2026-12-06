// ---------------------------------------------------------------------------
// Guest home — Grab-style pre-login home screen for GO RIDE & DELIVERY.
// Shown ONLY while signed out (App.jsx routes signed-out users here first).
// Layout follows the Grab home reference (header + search bar, service
// tiles, welcome banner, service cards, big Sign Up / Log In buttons) but
// in OUR colours (navy #071426, gold #e6b93d, orange #ff6b35) and with only
// the services we actually offer: Ride and Delivery. No promos, discounts
// or codes anywhere — we have none, so none are shown or invented.
// Every tap that needs an account opens the EXISTING sign-up or login
// screen; nothing here books, searches or signs anyone in.
// ---------------------------------------------------------------------------

const RIDE_TIERS = ['Economy', 'Comfort', 'Premium', 'XL']

const DELIVERY_VEHICLES = [
  'Courier',
  'Car',
  'MPV',
  'Van 1.7m',
  'Van 2.4m',
  'Lorry 10ft',
  'Lorry 14ft',
  'Lorry 24ft',
  'Bike Towing',
  'Car Towing',
]

function CarIcon() {
  return (
    <svg viewBox="0 0 64 40" className="w-14 h-9" aria-hidden="true">
      <path
        d="M8 28 L14 14 Q15 11 19 11 L42 11 Q46 11 48 14 L54 24 Q58 25 58 29 L58 31 Q58 33 56 33 L53 33 A6 6 0 0 0 41 33 L25 33 A6 6 0 0 0 13 33 L10 33 Q6 33 6 30 L6 29 Q6 28 8 28 Z"
        fill="#ff6b35"
      />
      <path d="M18 14 L22 22 L40 22 L44 14 Z" fill="#bfe3f5" />
      <circle cx="19" cy="33" r="6" fill="#071426" />
      <circle cx="19" cy="33" r="2.5" fill="#e6b93d" />
      <circle cx="47" cy="33" r="6" fill="#071426" />
      <circle cx="47" cy="33" r="2.5" fill="#e6b93d" />
    </svg>
  )
}

function ParcelIcon() {
  return (
    <svg viewBox="0 0 64 64" className="w-12 h-12" aria-hidden="true">
      <rect x="10" y="18" width="44" height="36" rx="3" fill="#ff6b35" />
      <rect x="10" y="18" width="44" height="10" fill="#e6b93d" />
      <rect x="28" y="18" width="8" height="36" fill="#e6b93d" />
      <path d="M32 18 L26 10 Q32 4 38 10 L32 18 Z" fill="#071426" />
    </svg>
  )
}

function SearchIcon() {
  return (
    <svg viewBox="0 0 24 24" className="w-5 h-5 shrink-0" fill="none" stroke="#6b7280" strokeWidth="2" aria-hidden="true">
      <circle cx="11" cy="11" r="7" />
      <path d="M21 21 L16.5 16.5" />
    </svg>
  )
}

function PersonIcon() {
  return (
    <svg viewBox="0 0 24 24" className="w-7 h-7" fill="#e6b93d" aria-hidden="true">
      <circle cx="12" cy="8" r="4" />
      <path d="M4 21 Q4 15 12 15 Q20 15 20 21 Z" />
    </svg>
  )
}

export default function GuestHome({ onGoSignup, onGoLogin, notice }) {
  return (
    <div className="min-h-[100dvh] bg-gray-100 flex flex-col items-center">
      <div className="w-full max-w-md bg-white flex flex-col min-h-[100dvh]">
        {/* Navy header: wordmark, search bar, profile icon */}
        <header className="shrink-0 px-4 pt-4 pb-5" style={{ backgroundColor: '#071426' }}>
          <div className="flex items-center justify-between gap-3">
            <div className="text-xl font-extrabold tracking-wide" style={{ color: '#e6b93d' }}>
              GO RIDE &amp; DELIVERY
            </div>
            <button
              type="button"
              onClick={onGoLogin}
              aria-label="Log in"
              className="shrink-0 w-10 h-10 rounded-full border-2 flex items-center justify-center"
              style={{ borderColor: '#e6b93d' }}
            >
              <PersonIcon />
            </button>
          </div>
          <button
            type="button"
            onClick={onGoSignup}
            className="mt-4 w-full flex items-center gap-2 rounded-full bg-white px-4 py-3 text-left"
          >
            <SearchIcon />
            <span className="text-base text-gray-500">Search places</span>
          </button>
        </header>

        <main className="flex-1 px-4 py-4 space-y-5 pb-6">
          {notice && (
            <div className="rounded-lg bg-green-50 border border-green-200 px-3 py-2 text-sm text-green-700">
              {notice}
            </div>
          )}

          {/* Service tiles — only the two services we offer */}
          <div className="grid grid-cols-2 gap-3">
            <button
              type="button"
              onClick={onGoSignup}
              className="rounded-2xl bg-[#eef4fb] px-3 py-4 flex flex-col items-center gap-1"
            >
              <CarIcon />
              <span className="text-base font-bold text-gray-900">Ride</span>
              <span className="text-xs text-gray-500">GoRideSG</span>
            </button>
            <button
              type="button"
              onClick={onGoSignup}
              className="rounded-2xl bg-[#eef4fb] px-3 py-4 flex flex-col items-center gap-1"
            >
              <ParcelIcon />
              <span className="text-base font-bold text-gray-900">Delivery</span>
              <span className="text-xs text-gray-500">SG Delivery</span>
            </button>
          </div>

          {/* Welcome banner */}
          <div className="rounded-2xl overflow-hidden border border-gray-200">
            <img
              src="/guest-home-art.png"
              alt="Delivery driver with van and scooter"
              className="w-full h-44 object-cover"
              style={{ objectPosition: '50% 42%' }}
            />
            <div className="px-4 py-4" style={{ backgroundColor: '#071426' }}>
              <div className="text-2xl font-extrabold" style={{ color: '#e6b93d' }}>
                Welcome!
              </div>
              <p className="text-sm text-white mt-1">Ride and delivery in one app.</p>
            </div>
          </div>

          {/* What you can do — honest descriptions of the two services */}
          <div>
            <h2 className="text-lg font-bold text-gray-900 mb-2">What you can do</h2>
            <div className="space-y-3">
              <button
                type="button"
                onClick={onGoSignup}
                className="w-full text-left rounded-2xl border border-gray-200 bg-white p-4"
              >
                <div className="flex items-center gap-3">
                  <CarIcon />
                  <div>
                    <div className="text-base font-bold text-gray-900">Ride</div>
                    <p className="text-sm text-gray-600">
                      Book a car across Singapore, any time.
                    </p>
                  </div>
                </div>
                <div className="flex flex-wrap gap-1.5 mt-3">
                  {RIDE_TIERS.map((t) => (
                    <span
                      key={t}
                      className="rounded-full bg-[#eef4fb] px-2.5 py-1 text-xs font-semibold text-gray-700"
                    >
                      {t}
                    </span>
                  ))}
                </div>
              </button>
              <button
                type="button"
                onClick={onGoSignup}
                className="w-full text-left rounded-2xl border border-gray-200 bg-white p-4"
              >
                <div className="flex items-center gap-3">
                  <ParcelIcon />
                  <div>
                    <div className="text-base font-bold text-gray-900">Delivery</div>
                    <p className="text-sm text-gray-600">
                      Send a parcel, big or small — courier to lorry.
                    </p>
                  </div>
                </div>
                <div className="flex flex-wrap gap-1.5 mt-3">
                  {DELIVERY_VEHICLES.map((v) => (
                    <span
                      key={v}
                      className="rounded-full bg-[#eef4fb] px-2.5 py-1 text-xs font-semibold text-gray-700"
                    >
                      {v}
                    </span>
                  ))}
                </div>
              </button>
            </div>
          </div>
        </main>

        {/* Bottom: Sign Up / Log In, then help line (plain text — no help page exists) */}
        <footer className="shrink-0 px-4 pb-5 pt-1 bg-white border-t border-gray-100">
          <div className="flex gap-3">
            <button
              type="button"
              onClick={onGoSignup}
              className="flex-1 rounded-full py-3.5 text-base font-semibold text-gray-900"
              style={{ backgroundColor: '#e8f1f8' }}
            >
              Sign Up
            </button>
            <button
              type="button"
              onClick={onGoLogin}
              className="flex-1 rounded-full py-3.5 text-base font-semibold text-white"
              style={{ backgroundColor: '#ff6b35' }}
            >
              Log In
            </button>
          </div>
          <p className="text-center text-sm text-gray-600 mt-3">Need help?</p>
        </footer>
      </div>
    </div>
  )
}
