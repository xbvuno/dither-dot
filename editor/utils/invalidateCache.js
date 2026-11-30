// Startup housekeeping that must run before any store module loads.
//
// Persisted user data (preferences, imported palettes, LAST USED template...)
// is no longer wiped on a version change: every persisted store is versioned
// and validates what it loads (see stores/persistUtils.js), so data written by
// an older release is migrated or falls back to defaults field by field.

const CURRENT_VERSION = typeof __APP_VERSION__ !== 'undefined' ? __APP_VERSION__ : '1.0.0';
const VERSION_KEY = 'dither-dot:app-version';

try {
  const storedVersion = localStorage.getItem(VERSION_KEY);
  if (storedVersion !== CURRENT_VERSION) {
    localStorage.setItem(VERSION_KEY, CURRENT_VERSION);
  }
} catch {
  // localStorage can be unavailable in hardened browser contexts.
}

// Older releases registered a service worker whose cache could pin a stale
// build; the app no longer registers one, so remove any leftover.
try {
  if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
    navigator.serviceWorker.getRegistrations().then((registrations) => {
      for (const registration of registrations) {
        registration.unregister();
      }
    }).catch(() => {});
  }
} catch (error) {
  console.warn('[cache] service worker cleanup failed', error);
}
