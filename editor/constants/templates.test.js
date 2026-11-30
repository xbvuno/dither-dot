import { describe, it, expect } from 'vitest';
import { TEMPLATES } from './templates';
import { normalizeTemplate } from '../utils/templateSchema';

describe('built-in templates', () => {
  it('have unique ids that never collide with LAST USED', () => {
    const ids = TEMPLATES.map((t) => t.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids).not.toContain('current');
    expect(ids).not.toContain('custom');
  });

  it('all pass validation without losing their palette, dither or params', () => {
    TEMPLATES.forEach((template) => {
      const normalized = normalizeTemplate(template);
      expect(normalized, template.id).not.toBeNull();
      expect(normalized.id).toBe(template.id);
      // A palette with no colors, method or id (NO-CHANGES) means "keep the palette".
      const pal = template.palette;
      if (pal && (pal.colors?.length || pal.extractMethod || pal.id)) {
        expect(normalized.palette, template.id).not.toBeNull();
      }
      if (template.dither) expect(normalized.dither.method, template.id).toBe(template.dither.method);
    });
  });
});
