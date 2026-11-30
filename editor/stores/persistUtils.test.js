import { describe, it, expect } from 'vitest';
import {
  asBoolean,
  asNumber,
  asEnum,
  asString,
  asHexColor,
  nullable,
  arrayOf,
  shape,
  sanitizeFields,
  pickFields,
  createSafeStorage,
  createPersistOptions,
} from './persistUtils';

function memoryStorage(initial = {}) {
  const map = new Map(Object.entries(initial));
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
    map,
  };
}

describe('validators', () => {
  it('asBoolean only accepts booleans', () => {
    expect(asBoolean(true)).toBe(true);
    expect(asBoolean(false)).toBe(false);
    expect(asBoolean('true')).toBeUndefined();
    expect(asBoolean(1)).toBeUndefined();
    expect(asBoolean(null)).toBeUndefined();
  });

  it('asNumber rejects non-finite, out-of-range and non-integer values', () => {
    expect(asNumber(1.5, { min: 0, max: 2 })).toBe(1.5);
    expect(asNumber(3, { min: 0, max: 2 })).toBeUndefined();
    expect(asNumber(-1, { min: 0 })).toBeUndefined();
    expect(asNumber(NaN)).toBeUndefined();
    expect(asNumber(Infinity)).toBeUndefined();
    expect(asNumber('1')).toBeUndefined();
    expect(asNumber(null)).toBeUndefined();
    expect(asNumber(2.5, { integer: true })).toBeUndefined();
    expect(asNumber(2, { integer: true })).toBe(2);
  });

  it('asEnum accepts arrays and enum objects', () => {
    expect(asEnum('a', ['a', 'b'])).toBe('a');
    expect(asEnum('c', ['a', 'b'])).toBeUndefined();
    expect(asEnum('x', { X: 'x' })).toBe('x');
    expect(asEnum('X', { X: 'x' })).toBeUndefined();
  });

  it('asString truncates and can reject blank strings', () => {
    expect(asString('abc', { maxLength: 2 })).toBe('ab');
    expect(asString('  ', { allowEmpty: false })).toBeUndefined();
    expect(asString(5)).toBeUndefined();
  });

  it('asHexColor normalizes valid hex colors and rejects everything else', () => {
    expect(asHexColor('#ABCDEF')).toBe('#abcdef');
    expect(asHexColor('fff')).toBe('#ffffff');
    expect(asHexColor('#12345')).toBeUndefined();
    expect(asHexColor(null)).toBeUndefined();
    expect(asHexColor({ hex: '#fff' })).toBeUndefined();
  });

  it('nullable lets null through', () => {
    const v = nullable((x) => asNumber(x, { min: 1 }));
    expect(v(null)).toBeNull();
    expect(v(5)).toBe(5);
    expect(v(0)).toBeUndefined();
    expect(v(undefined)).toBeUndefined();
  });

  it('arrayOf drops invalid items, dedupes and enforces min length', () => {
    const v = arrayOf(asHexColor, { minLength: 2, uniqueBy: (x) => x });
    expect(v(['#fff', 'nope', null, '#000', '#FFFFFF'])).toEqual(['#ffffff', '#000000']);
    expect(v(['#fff'])).toBeUndefined();
    expect(v('not an array')).toBeUndefined();
    expect(v({ 0: '#fff', length: 1 })).toBeUndefined();
    expect(arrayOf(asHexColor, { maxLength: 1 })(['#fff', '#000'])).toEqual(['#ffffff']);
  });

  it('shape requires all non-optional fields and drops extra keys', () => {
    const v = shape({ a: asBoolean, b: nullable(asNumber) }, { optional: ['b'] });
    expect(v({ a: true, b: 1, extra: 1 })).toEqual({ a: true, b: 1 });
    expect(v({ a: true, b: 'x' })).toEqual({ a: true });
    expect(v({ b: 1 })).toBeUndefined();
    expect(v(null)).toBeUndefined();
    expect(v([])).toBeUndefined();
  });

  it('a throwing validator counts as invalid', () => {
    const boom = () => { throw new Error('boom'); };
    expect(sanitizeFields({ a: 1 }, { a: boom })).toEqual({});
    expect(arrayOf(boom)([1, 2])).toEqual([]);
  });
});

describe('sanitizeFields / pickFields', () => {
  const schema = { enabled: asBoolean, count: (v) => asNumber(v, { min: 1, max: 4, integer: true }) };

  it('keeps valid fields and omits malformed or missing ones', () => {
    expect(sanitizeFields({ enabled: 'yes', count: 3, other: 1 }, schema)).toEqual({ count: 3 });
    expect(sanitizeFields({}, schema)).toEqual({});
  });

  it('returns an empty object for non-object input', () => {
    expect(sanitizeFields(null, schema)).toEqual({});
    expect(sanitizeFields(undefined, schema)).toEqual({});
    expect(sanitizeFields('oops', schema)).toEqual({});
    expect(sanitizeFields([1, 2], schema)).toEqual({});
  });

  it('pickFields only copies schema keys and never functions', () => {
    expect(pickFields({ enabled: true, count: 2, setCount: () => {}, junk: 1 }, schema))
      .toEqual({ enabled: true, count: 2 });
    expect(pickFields({ enabled: () => {} }, schema)).toEqual({});
  });
});

describe('createSafeStorage', () => {
  it('reads corrupted or non-object JSON as empty', () => {
    const mem = memoryStorage({ bad: '{not json', arr: '[1,2]', num: '5', ok: '{"state":{"a":1},"version":1}' });
    const storage = createSafeStorage(() => mem);
    expect(storage.getItem('bad')).toBeNull();
    expect(storage.getItem('arr')).toBeNull();
    expect(storage.getItem('num')).toBeNull();
    expect(storage.getItem('missing')).toBeNull();
    expect(storage.getItem('ok')).toEqual({ state: { a: 1 }, version: 1 });
  });

  it('never throws when the underlying storage throws', () => {
    const throwing = {
      getItem: () => { throw new Error('denied'); },
      setItem: () => { throw new Error('quota'); },
      removeItem: () => { throw new Error('denied'); },
    };
    const storage = createSafeStorage(() => throwing);
    expect(storage.getItem('x')).toBeNull();
    expect(() => storage.setItem('x', { state: {} })).not.toThrow();
    expect(() => storage.removeItem('x')).not.toThrow();
  });

  it('serializes writes as JSON', () => {
    const mem = memoryStorage();
    createSafeStorage(() => mem).setItem('k', { state: { a: 1 }, version: 2 });
    expect(JSON.parse(mem.map.get('k'))).toEqual({ state: { a: 1 }, version: 2 });
  });
});

describe('createPersistOptions', () => {
  const schema = { enabled: asBoolean, mode: (v) => asEnum(v, ['a', 'b']) };
  const current = { enabled: true, mode: 'a', toggle: () => {} };

  it('merge validates fields and keeps defaults for malformed ones', () => {
    const options = createPersistOptions({ name: 'test', schema });
    const merged = options.merge({ enabled: false, mode: 'zzz' }, current);
    expect(merged.enabled).toBe(false);
    expect(merged.mode).toBe('a');
    expect(merged.toggle).toBe(current.toggle);
  });

  it('merge survives garbage persisted state', () => {
    const options = createPersistOptions({ name: 'test', schema });
    for (const junk of [undefined, null, 42, 'str', [], { enabled: null, mode: null }]) {
      expect(options.merge(junk, current)).toEqual(current);
    }
  });

  it('runs the custom sanitize pass and recovers when it throws', () => {
    const ok = createPersistOptions({
      name: 'test',
      schema,
      sanitize: (fields) => ({ ...fields, mode: 'b' }),
    });
    expect(ok.merge({ enabled: false }, current)).toMatchObject({ enabled: false, mode: 'b' });

    const broken = createPersistOptions({
      name: 'test',
      schema,
      sanitize: () => { throw new Error('boom'); },
    });
    expect(broken.merge({ enabled: false }, current)).toEqual(current);
  });

  it('migrate defaults to identity and never throws', () => {
    expect(createPersistOptions({ name: 't', schema }).migrate({ a: 1 }, 0)).toEqual({ a: 1 });
    const failing = createPersistOptions({ name: 't', schema, migrate: () => { throw new Error('x'); } });
    expect(failing.migrate({ a: 1 }, 0)).toEqual({});
  });

  it('partialize defaults to the schema keys', () => {
    const options = createPersistOptions({ name: 't', schema, version: 3 });
    expect(options.version).toBe(3);
    expect(options.partialize(current)).toEqual({ enabled: true, mode: 'a' });
  });
});
