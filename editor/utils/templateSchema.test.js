import { describe, it, expect } from 'vitest';
import { normalizeTemplate } from './templateSchema';

describe('normalizeTemplate', () => {
  it('rejects non-objects and empty templates', () => {
    expect(normalizeTemplate(null)).toBeNull();
    expect(normalizeTemplate('x')).toBeNull();
    expect(normalizeTemplate([])).toBeNull();
    expect(normalizeTemplate({ name: 'only a name' })).toBeNull();
  });

  it('drops unknown param keys so store actions cannot be overwritten', () => {
    const t = normalizeTemplate({ params: { setGamma: 1, gamma: 2, resetParams: null } });
    expect(t.params).toEqual({ gamma: 2 });
  });

  it('clamps numbers and ignores non-numeric values', () => {
    const t = normalizeTemplate({ params: { gamma: 99, contrast: 'x', hue: '1.5' } });
    expect(t.params.gamma).toBe(3);
    expect(t.params.contrast).toBeUndefined();
    expect(t.params.hue).toBe(1.5);
  });

  it('handles a non-string palette id without throwing', () => {
    const t = normalizeTemplate({ palette: { id: 5, colors: ['#fff', 'nope', { hex: '#000000' }] } });
    expect(t.palette.id).toBeNull();
    expect(t.palette.colors).toEqual(['#fff', '#000000']);
  });

  it('falls back to a valid dither method and extract method', () => {
    const t = normalizeTemplate({
      dither: { method: 'bogus', amount: 5 },
      palette: { extractMethod: 'custom', colorCount: 1000, colors: ['#123456'] },
    });
    expect(t.dither.method).toBe('floyd_steinberg');
    expect(t.dither.amount).toBe(1);
    expect(t.palette.extractMethod).toBeNull();
    expect(t.palette.colorCount).toBe(64);
  });

  it('keeps only string pinned ids', () => {
    const t = normalizeTemplate({ pinnedIds: ['a', 3, null, 'b'] });
    expect(t.pinnedIds).toEqual(['a', 'b']);
  });
});
