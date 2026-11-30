import { describe, it, expect } from 'vitest';
import {
  applyTonalAdjustments,
  cleanHex,
  getLuminance,
  hexToHsv,
  hexToRgb,
  hsvToHex,
  hsvToRgb,
  rgbToHex,
  rgbToHsv,
  sortColors,
} from './colorConversions';

const isChannel = (v) => Number.isInteger(v) && v >= 0 && v <= 255;
const HEX_RE = /^#[0-9A-F]{6}$/;

describe('colorConversions edge cases', () => {
  it.each([
    ['black', 0, 0, 0, { h: 0, s: 0, v: 0 }],
    ['white', 255, 255, 255, { h: 0, s: 0, v: 100 }],
    ['mid gray', 128, 128, 128, { h: 0, s: 0, v: 50 }],
  ])('gives %s a defined hue and zero saturation', (_label, r, g, b, expected) => {
    expect(rgbToHsv(r, g, b)).toEqual(expected);
  });

  it('never returns -0 or 360 for hue', () => {
    expect(Object.is(rgbToHsv(255, 0, 1).h, -0)).toBe(false);
    for (let b = 0; b < 256; b += 5) {
      const { h } = rgbToHsv(255, 0, b);
      expect(h).toBeGreaterThanOrEqual(0);
      expect(h).toBeLessThan(360);
    }
  });

  it('clamps and sanitizes rgbToHsv input', () => {
    expect(rgbToHsv(NaN, undefined, 'x')).toEqual({ h: 0, s: 0, v: 0 });
    expect(rgbToHsv(999, -5, 0)).toEqual(rgbToHsv(255, 0, 0));
  });

  it.each([
    [0, 0, 0], [0, 0, 100], [123, 0, 50], [0, 100, 0], [360, 100, 100],
    [-30, 50, 50], [720, 50, 50], [NaN, 50, 50], [120, NaN, 50], [120, 50, NaN],
    [Infinity, 50, 50], [undefined, undefined, undefined], [120, 150, -20],
  ])('hsvToRgb(%s, %s, %s) returns valid channels', (h, s, v) => {
    const rgb = hsvToRgb(h, s, v);
    expect(isChannel(rgb.r) && isChannel(rgb.g) && isChannel(rgb.b)).toBe(true);
    expect(hsvToHex(h, s, v)).toMatch(HEX_RE);
  });

  it('treats s=0 as gray for any hue and v=0 as black', () => {
    for (const h of [0, 90, 200, 359]) {
      expect(hsvToHex(h, 0, 50)).toBe('#808080');
      expect(hsvToHex(h, 100, 0)).toBe('#000000');
    }
  });

  it('wraps hue: 360 equals 0, -60 equals 300', () => {
    expect(hsvToHex(360, 100, 100)).toBe(hsvToHex(0, 100, 100));
    expect(hsvToHex(-60, 100, 100)).toBe(hsvToHex(300, 100, 100));
  });

  it('round-trips hex -> hsv -> hex for primaries and grays', () => {
    for (const hex of ['#FF0000', '#00FF00', '#0000FF', '#FFFF00', '#000000', '#FFFFFF', '#808080']) {
      const { h, s, v } = hexToHsv(hex);
      expect(hsvToHex(h, s, v)).toBe(hex);
    }
  });

  it('handles garbage hex input', () => {
    for (const input of [null, undefined, '', '#GGG', '#12345', '#ff00ff80', 12345, {}]) {
      expect(cleanHex(input)).toMatch(HEX_RE);
      const rgb = hexToRgb(input);
      expect(isChannel(rgb.r) && isChannel(rgb.g) && isChannel(rgb.b)).toBe(true);
      expect(Number.isFinite(getLuminance(input))).toBe(true);
    }
  });

  it('rgbToHex maps NaN to 0, clamps Infinity and rounds fractions', () => {
    expect(rgbToHex(NaN, Infinity, 127.5)).toBe('#00FF80');
  });

  it('applyTonalAdjustments survives NaN and out-of-range values', () => {
    const base = '#336699';
    expect(applyTonalAdjustments(base, {})).toBe(base);
    expect(applyTonalAdjustments(base, { brightness: NaN, contrast: undefined })).toBe(base);
    expect(applyTonalAdjustments(base, { contrast: 259 })).toMatch(HEX_RE);
    expect(applyTonalAdjustments(base, { contrast: 259 })).toBe(applyTonalAdjustments(base, { contrast: 100 }));
    expect(applyTonalAdjustments(base, { gamma: 0 })).toMatch(HEX_RE);
    expect(applyTonalAdjustments(base, { brightness: 100 })).toBe('#FFFFFF');
    expect(applyTonalAdjustments(base, { brightness: -100 })).toBe('#000000');
  });

  it('sorts colors with invalid entries without throwing', () => {
    const sorted = sortColors(['#ffffff', null, { hex: '#000000' }, 'bad'], 'luminance');
    expect(sorted).toHaveLength(4);
  });
});
