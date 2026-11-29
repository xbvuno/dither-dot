import { describe, it, expect } from 'vitest';
import { normalizeHex, normalizeHexList, exportToHex } from '../paletteFormatUtils';

describe('paletteFormatUtils', () => {
  it('normalizes 3-digit and 6-digit hex strings', () => {
    expect(normalizeHex('#ABC')).toBe('#aabbcc');
    expect(normalizeHex('112233')).toBe('#112233');
    expect(normalizeHex('xyz')).toBeNull();
  });

  it('deduplicates and filters invalid entries in normalizeHexList', () => {
    expect(normalizeHexList(['#fff', '#FFFFFF', 'not-hex', '#123456'])).toEqual([
      '#ffffff',
      '#123456',
    ]);
  });

  it('exports palette colors to .hex format', () => {
    const out = exportToHex([{ hex: '#FF0000' }, '#00ff00', 'invalid']);
    expect(out).toBe('ff0000\n00ff00\n');
  });
});
