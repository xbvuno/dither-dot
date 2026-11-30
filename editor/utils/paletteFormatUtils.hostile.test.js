import { describe, it, expect } from 'vitest';
import {
  detectAndParsePalette,
  exportToHex,
  looksBinary,
  parseActBuffer,
  parseHexList,
  toSafeFileBaseName,
  MAX_PALETTE_COLORS,
  MAX_PALETTE_TEXT_LENGTH,
} from './paletteFormatUtils';

const HEX_RE = /^#[0-9a-f]{6}$/;

function expectValid(result) {
  expect(Array.isArray(result.colors)).toBe(true);
  for (const c of result.colors) expect(c).toMatch(HEX_RE);
  expect(result.colors.length).toBeLessThanOrEqual(MAX_PALETTE_COLORS);
  // Fewer than two colors must always come with an explanation.
  if (result.colors.length < 2) expect(typeof result.error).toBe('string');
}

describe('detectAndParsePalette: hostile input', () => {
  it.each([
    ['undefined', undefined],
    ['null', null],
    ['empty string', ''],
    ['whitespace', '  \n\r\n\t '],
    ['number', 42],
    ['object', { colors: ['#fff', '#000'] }],
    ['empty buffer', new ArrayBuffer(0)],
    ['BOM only', '\uFEFF'],
  ])('rejects %s with an error', (_label, input) => {
    const result = detectAndParsePalette(input);
    expectValid(result);
    expect(result.colors).toEqual([]);
    expect(result.error).toBeTruthy();
  });

  it('rejects huge text without scanning it', () => {
    const result = detectAndParsePalette('#ffffff\n'.repeat(MAX_PALETTE_TEXT_LENGTH / 4));
    expect(result.colors).toEqual([]);
    expect(result.error).toMatch(/too large/i);
  });

  it('rejects huge binary buffers', () => {
    const result = detectAndParsePalette(new Uint8Array(MAX_PALETTE_TEXT_LENGTH + 1));
    expect(result.error).toMatch(/too large/i);
  });

  it('rejects binary garbage instead of mining random colors from it', () => {
    const bytes = new Uint8Array(4000);
    for (let i = 0; i < bytes.length; i++) bytes[i] = (i * 7919) % 256;
    const result = detectAndParsePalette(bytes);
    expectValid(result);
    expect(result.colors).toEqual([]);
    expect(result.error).toMatch(/binary/i);
  });

  it('rejects a PNG signature passed as text', () => {
    const png = '\u0089PNG\r\n\u001a\n\u0000\u0000\u0000\rIHDR';
    expect(looksBinary(png)).toBe(true);
    expect(detectAndParsePalette(png).error).toMatch(/binary/i);
  });

  it('does not read ordinary words as colors', () => {
    const result = detectAndParsePalette('Feed the bead, add a cafe to the bed.');
    expect(result.colors).toEqual([]);
    expect(result.error).toBeTruthy();
  });

  it('handles malformed and unusual hex tokens', () => {
    const result = detectAndParsePalette('#GGG\n#12345\n#ff0000\n00ff00\n#00f\n#ff00ff80\n#0f08');
    expectValid(result);
    expect(result.colors).toEqual(['#ff0000', '#00ff00', '#0000ff', '#ff00ff', '#00ff00'].filter((c, i, a) => a.indexOf(c) === i));
    expect(result.warning).toMatch(/Skipped 2 invalid entries/);
    expect(result.warning).toMatch(/#GGG/);
  });

  it('accepts bare 3-digit hex only when alone on a line', () => {
    expect(parseHexList('fff\n000').colors).toEqual(['#ffffff', '#000000']);
    expect(parseHexList('the fff 000 words')).toBeNull();
  });

  it('reports a single color as an error, never silently', () => {
    const result = detectAndParsePalette('#ff0000');
    expect(result.colors).toEqual(['#ff0000']);
    expect(result.error).toMatch(/Only 1 unique color/);
  });

  it('reports duplicates that leave fewer than two colors', () => {
    const result = detectAndParsePalette('#FF0000\nff0000\n#f00');
    expect(result.colors).toEqual(['#ff0000']);
    expect(result.error).toMatch(/duplicate/);
  });

  it('caps thousands of colors and says so', () => {
    const lines = [];
    for (let i = 0; i < 5000; i++) lines.push((i * 3001).toString(16).padStart(6, '0').slice(-6));
    const result = detectAndParsePalette(lines.join('\n'));
    expectValid(result);
    expect(result.colors).toHaveLength(MAX_PALETTE_COLORS);
    expect(result.error).toBeUndefined();
    expect(result.warning).toMatch(/only the first 64/);
  });

  it('treats CRLF, CR and LF the same and strips a BOM', () => {
    const lf = detectAndParsePalette('ff0000\n00ff00\n0000ff\n');
    const crlf = detectAndParsePalette('\uFEFFff0000\r\n00ff00\r\n0000ff\r\n');
    const cr = detectAndParsePalette('ff0000\r00ff00\r0000ff');
    expect(crlf.colors).toEqual(lf.colors);
    expect(cr.colors).toEqual(lf.colors);
    expect(crlf.format).toBe('.HEX');
  });

  describe('GPL', () => {
    it('parses with BOM, CRLF, comments and labels', () => {
      const gpl = '\uFEFFGIMP Palette\r\nName: Test\r\nColumns: 2\r\n# comment\r\n255   0   0\tRed\r\n  0 255   0 Green\r\n';
      const result = detectAndParsePalette(gpl);
      expect(result.format).toBe('GPL (GIMP)');
      expect(result.name).toBe('Test');
      expect(result.colors).toEqual(['#ff0000', '#00ff00']);
      expect(result.error).toBeUndefined();
    });

    it('skips out-of-range channels and reports them', () => {
      const result = detectAndParsePalette('GIMP Palette\n300 0 0\n0 0 0\n255 255 255\n1 2\n');
      expect(result.colors).toEqual(['#000000', '#ffffff']);
      expect(result.warning).toMatch(/Skipped 2 invalid entries/);
    });

    it('caps and sanitizes a hostile name', () => {
      const result = detectAndParsePalette(`GIMP Palette\nName: ${'x'.repeat(5000)}\u0007\n0 0 0\n255 255 255\n`);
      expect(result.name.length).toBeLessThanOrEqual(64);
    });

    it('errors on a header with no colors', () => {
      const result = detectAndParsePalette('GIMP Palette\nName: Empty\n');
      expect(result.error).toBeTruthy();
      expect(result.colors).toEqual([]);
    });
  });

  describe('JASC / Paint.NET', () => {
    it('parses JASC-PAL', () => {
      const result = detectAndParsePalette('JASC-PAL\r\n0100\r\n2\r\n20 12 28\r\n68 36 52\r\n');
      expect(result.format).toBe('JASC-PAL (.pal)');
      expect(result.colors).toEqual(['#140c1c', '#442434']);
    });

    it('parses Paint.NET AARRGGBB', () => {
      const result = detectAndParsePalette('; Paint.NET Palette File\nFF140C1C\nFF442434\n');
      expect(result.format).toBe('Paint.NET (.pal)');
      expect(result.colors).toEqual(['#140c1c', '#442434']);
    });
  });

  describe('JSON', () => {
    it.each([
      ['array of strings', '["#ff0000", "00ff00"]', ['#ff0000', '#00ff00']],
      ['colors array', '{"name":"J","colors":["#f00",{"hex":"#00ff00"}]}', ['#ff0000', '#00ff00']],
      ['rgb objects', '{"palette":[{"r":255,"g":0,"b":0},{"r":"0","g":"0","b":"255"}]}', ['#ff0000', '#0000ff']],
      ['rgb arrays', '[[255,0,0],[0,0,0]]', ['#ff0000', '#000000']],
    ])('parses %s', (_label, text, colors) => {
      const result = detectAndParsePalette(text);
      expect(result.format).toBe('JSON');
      expect(result.colors).toEqual(colors);
    });

    it.each([
      ['wrong shape', '{"name":"bad","id":"abc123"}'],
      ['colors not an array', '{"colors":"#ff0000,#00ff00"}'],
      ['broken object', '{"colors": ["#ff0000",'],
      ['invalid values', '[{"r":null,"g":true,"b":"x"},[1,2],{"r":999,"g":0,"b":0}]'],
      ['empty array', '[]'],
    ])('rejects %s with an error and no junk colors', (_label, text) => {
      const result = detectAndParsePalette(text);
      expectValid(result);
      expect(result.colors).toEqual([]);
      expect(result.error).toBeTruthy();
    });

    it('falls back to the hex parser for bracketed hex lists', () => {
      expect(detectAndParsePalette('[#ff0000, #00ff00]').colors).toEqual(['#ff0000', '#00ff00']);
    });

    it('uses a capped name', () => {
      const result = detectAndParsePalette(JSON.stringify({ name: 'n'.repeat(500), colors: ['#000', '#fff'] }));
      expect(result.name).toHaveLength(64);
    });
  });

  describe('ACT', () => {
    it('parses a 772-byte file with a color count', () => {
      const bytes = new Uint8Array(772);
      bytes.set([255, 0, 0, 0, 255, 0, 0, 0, 255], 0);
      bytes[769] = 3;
      const result = detectAndParsePalette(bytes.buffer, 'my-act');
      expect(result.format).toBe('ACT (Adobe)');
      expect(result.name).toBe('my-act');
      expect(result.colors).toEqual(['#ff0000', '#00ff00', '#0000ff']);
    });

    it('warns when a full 256-color table is capped', () => {
      const bytes = new Uint8Array(768);
      for (let i = 0; i < 256; i++) bytes.set([i, 255 - i, (i * 37) % 256], i * 3);
      const result = detectAndParsePalette(bytes);
      expect(result.colors).toHaveLength(64);
      expect(result.warning).toMatch(/256 colors/);
    });

    it('rejects buffers that are not exactly ACT-sized', () => {
      expect(parseActBuffer(new Uint8Array(800))).toBeNull();
      expect(parseActBuffer(new Uint8Array(100))).toBeNull();
    });

    it('reads a text palette passed as a buffer (wrong extension)', () => {
      const bytes = new TextEncoder().encode('GIMP Palette\n0 0 0\n255 255 255\n');
      expect(detectAndParsePalette(bytes).colors).toEqual(['#000000', '#ffffff']);
    });
  });
});

describe('export', () => {
  it('returns an empty string for an empty or invalid palette', () => {
    expect(exportToHex([])).toBe('');
    expect(exportToHex(null)).toBe('');
    expect(exportToHex(['nope', 42, null])).toBe('');
  });

  it('can include the # prefix and drops invalid entries', () => {
    expect(exportToHex(['#ff0000', 'nope', 'abc'], { withHash: true })).toBe('#FF0000\n#AABBCC\n');
  });

  it.each([
    ['', 'palette'],
    ['   ', 'palette'],
    ['My Palette!', 'my_palette'],
    ['../../etc/passwd', 'etc_passwd'],
    ['パレット', 'palette'],
    ['a'.repeat(200), 'a'.repeat(64)],
    ['CON', 'con'],
  ])('makes a safe file name from %j', (input, expected) => {
    expect(toSafeFileBaseName(input)).toBe(expected);
  });
});
