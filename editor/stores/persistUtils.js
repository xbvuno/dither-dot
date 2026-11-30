/**
 * Shared helpers for zustand `persist` stores.
 *
 * Every persisted store declares a schema of field validators. Whatever comes
 * out of localStorage (old versions, hand-edited or corrupted entries) is run
 * through that schema: valid fields are kept, anything malformed is dropped so
 * the store keeps its default for that field. Nothing here throws.
 *
 * A validator takes the raw persisted value and returns the sanitized value,
 * or `undefined` when the value is not acceptable.
 */

export const STORAGE_PREFIX = 'dither-dot:';

/* ---------------------------------- */
/* PERSISTENCE SWITCH                 */
/* ---------------------------------- */

let persistenceSuspended = false;

/** Stops every store from writing to storage (used before a reset + reload). */
export function suspendPersistence() {
  persistenceSuspended = true;
}

export function isPersistenceSuspended() {
  return persistenceSuspended;
}

/* ---------------------------------- */
/* VALIDATORS                         */
/* ---------------------------------- */

export function isPlainObject(value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

export function asBoolean(value) {
  return typeof value === 'boolean' ? value : undefined;
}

/** Finite number inside [min, max] (and an integer when `integer` is set). */
export function asNumber(value, { min = -Infinity, max = Infinity, integer = false } = {}) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return undefined;
  if (integer && !Number.isInteger(value)) return undefined;
  if (value < min || value > max) return undefined;
  return value;
}

export function asEnum(value, allowed) {
  const list = Array.isArray(allowed) ? allowed : Object.values(allowed || {});
  return list.includes(value) ? value : undefined;
}

export function asString(value, { maxLength = Infinity, allowEmpty = true } = {}) {
  if (typeof value !== 'string') return undefined;
  if (!allowEmpty && value.trim().length === 0) return undefined;
  return value.length > maxLength ? value.slice(0, maxLength) : value;
}

/** '#rgb' / '#rrggbb' (with or without '#') → '#rrggbb' lowercase. */
export function asHexColor(value) {
  if (typeof value !== 'string') return undefined;
  const raw = value.trim().replace(/^#/, '');
  if (/^[0-9a-fA-F]{6}$/.test(raw)) return `#${raw.toLowerCase()}`;
  if (/^[0-9a-fA-F]{3}$/.test(raw)) {
    return `#${raw.split('').map((c) => c + c).join('').toLowerCase()}`;
  }
  return undefined;
}

/** Accepts `null` as-is, otherwise delegates to `validator`. */
export function nullable(validator) {
  return (value) => (value === null ? null : validator(value));
}

/**
 * Array whose invalid items are dropped. Returns undefined when the value is
 * not an array or fewer than `minLength` items survive.
 */
export function arrayOf(itemValidator, { minLength = 0, maxLength = Infinity, uniqueBy = null } = {}) {
  return (value) => {
    if (!Array.isArray(value)) return undefined;
    const out = [];
    const seen = new Set();
    for (const item of value) {
      if (out.length >= maxLength) break;
      const valid = safeCall(itemValidator, item);
      if (valid === undefined) continue;
      if (uniqueBy) {
        const key = uniqueBy(valid);
        if (seen.has(key)) continue;
        seen.add(key);
      }
      out.push(valid);
    }
    return out.length >= minLength ? out : undefined;
  };
}

/**
 * Object whose every field in `schema` must be valid; extra keys are dropped.
 * Fields listed in `optional` may be missing/invalid and are then omitted.
 */
export function shape(schema, { optional = [] } = {}) {
  return (value) => {
    if (!isPlainObject(value)) return undefined;
    const out = {};
    for (const [key, validator] of Object.entries(schema)) {
      const valid = safeCall(validator, value[key]);
      if (valid === undefined) {
        if (optional.includes(key)) continue;
        return undefined;
      }
      out[key] = valid;
    }
    return out;
  };
}

function safeCall(validator, value) {
  try {
    return validator(value);
  } catch {
    return undefined;
  }
}

/**
 * Runs each schema validator on the matching persisted field and returns only
 * the fields that are valid. Missing or malformed fields are omitted so the
 * caller's defaults stay in place.
 */
export function sanitizeFields(persisted, schema) {
  if (!isPlainObject(persisted)) return {};
  const out = {};
  for (const [key, validator] of Object.entries(schema)) {
    if (!(key in persisted)) continue;
    const valid = safeCall(validator, persisted[key]);
    if (valid !== undefined) out[key] = valid;
  }
  return out;
}

/** Picks the schema keys from a live state object (for `partialize`). */
export function pickFields(state, schema) {
  const out = {};
  for (const key of Object.keys(schema)) {
    if (state[key] !== undefined && typeof state[key] !== 'function') out[key] = state[key];
  }
  return out;
}

/* ---------------------------------- */
/* STORAGE + OPTIONS                  */
/* ---------------------------------- */

function getLocalStorage() {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null;
  } catch {
    return null;
  }
}

/**
 * zustand PersistStorage over localStorage that never throws: unreadable or
 * corrupted JSON reads as "nothing stored", quota errors are ignored, and
 * writes stop once persistence is suspended.
 */
export function createSafeStorage(getStorage = getLocalStorage) {
  return {
    getItem: (name) => {
      try {
        const raw = getStorage()?.getItem(name);
        if (raw == null) return null;
        const parsed = JSON.parse(raw);
        return isPlainObject(parsed) ? parsed : null;
      } catch {
        return null;
      }
    },
    setItem: (name, value) => {
      if (persistenceSuspended) return;
      try {
        getStorage()?.setItem(name, JSON.stringify(value));
      } catch {
        // Quota exceeded or storage unavailable: keep running in memory.
      }
    },
    removeItem: (name) => {
      try {
        getStorage()?.removeItem(name);
      } catch {
        // ignore
      }
    },
  };
}

/**
 * Builds versioned persist options for a store.
 *
 * - `schema`: field validators; also used as the default `partialize`.
 * - `sanitize(persisted, current)`: optional extra pass over the already
 *   field-validated object, for cross-field rules.
 * - `migrate(persisted, fromVersion)`: optional version-specific reshaping that
 *   runs before validation (defaults to identity).
 *
 * Validation runs in `merge`, so it applies to every load, not only to
 * entries written by an older version.
 */
export function createPersistOptions({
  name,
  version = 1,
  schema,
  sanitize = null,
  migrate = null,
  partialize = null,
  ...rest
}) {
  return {
    name,
    version,
    storage: createSafeStorage(),
    partialize: partialize || ((state) => pickFields(state, schema)),
    migrate: (persisted, fromVersion) => {
      if (!migrate) return persisted;
      try {
        return migrate(persisted, fromVersion);
      } catch {
        return {};
      }
    },
    merge: (persisted, current) => {
      let fields = sanitizeFields(persisted, schema);
      if (sanitize) {
        try {
          fields = sanitize(fields, current) || {};
        } catch {
          fields = {};
        }
      }
      return { ...current, ...fields };
    },
    ...rest,
  };
}
