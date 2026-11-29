import { describe, it, expect } from 'vitest';
import { cleanHex, hexToRgb, rgbToHex, rgbToHsv } from '../colorConversions';

describe('colorConversions', () => {
  it('normalizes short and full hex values', () => {
    expect(cleanHex('#abc')).toBe('#AABBCC');
    expect(cleanHex('12ef34')).toBe('#12EF34');
    expect(cleanHex('invalid')).toBe('#000000');
  });

  it('converts between hex and rgb', () => {
    expect(hexToRgb('#FF8000')).toEqual({ r: 255, g: 128, b: 0 });
    expect(rgbToHex(255, 128, 0)).toBe('#FF8000');
    expect(rgbToHex(255, 128, 0, { lowercase: true })).toBe('#ff8000');
    expect(rgbToHex(-10, 300, 12.6)).toBe('#00FF0D');
  });

  it('converts primary colors from rgb to hsv', () => {
    expect(rgbToHsv(255, 0, 0)).toEqual({ h: 0, s: 100, v: 100 });
    expect(rgbToHsv(0, 255, 0)).toEqual({ h: 120, s: 100, v: 100 });
    expect(rgbToHsv(0, 0, 255)).toEqual({ h: 240, s: 100, v: 100 });
    expect(rgbToHsv(0, 0, 0)).toEqual({ h: 0, s: 0, v: 0 });
  });
});
