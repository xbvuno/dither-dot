import { rgbToHex as baseRgbToHex } from './colorConversions';

// Must match paletteStore's limits: the store silently ignores a palette with
// fewer than MIN colors and truncates anything above MAX.
export const MAX_PALETTE_COLORS = 64;
export const MIN_PALETTE_COLORS = 2;
export const MAX_PALETTE_NAME_LENGTH = 64;
/** Largest palette file / pasted text accepted (real palette files are a few KB). */
export const MAX_PALETTE_TEXT_LENGTH = 512 * 1024;
export const MAX_PALETTE_FILE_BYTES = MAX_PALETTE_TEXT_LENGTH;

const ACT_SIZES = new Set([768, 772]);
const MAX_SKIPPED_EXAMPLES = 3;

/**
 * Normalizes a hex string to lowercase '#rrggbb' format.
 */
export function normalizeHex(hex) {
  const raw = String(hex || '').trim().replace(/^#/, '');
  if (/^[0-9a-fA-F]{6}$/.test(raw)) {
    return `#${raw.toLowerCase()}`;
  }
  if (/^[0-9a-fA-F]{3}$/.test(raw)) {
    return `#${raw.split('').map((c) => c + c).join('').toLowerCase()}`;
  }
  return null;
}

/**
 * Converts RGB numbers (0-255) to '#rrggbb'.
 */
export function rgbToHex(r, g, b) {
  return baseRgbToHex(r, g, b, { lowercase: true });
}

/**
 * Normalizes an array of color entries, removing duplicates and capping at MAX_PALETTE_COLORS.
 */
export function normalizeHexList(list) {
  const unique = [];
  const seen = new Set();

  for (const entry of list || []) {
    const hex = normalizeHex(entry);
    if (!hex || seen.has(hex)) continue;
    seen.add(hex);
    unique.push(hex);
    if (unique.length >= MAX_PALETTE_COLORS) break;
  }

  return unique;
}

/**
 * Exports an array of hex colors to standard .hex format (6-character hex per
 * line, without '#' unless `withHash`). An empty / invalid palette yields ''.
 */
export function exportToHex(colors, { withHash = false } = {}) {
  const hexList = (Array.isArray(colors) ? colors : [])
    .map((c) => (typeof c === 'string' ? c : c?.hex))
    .map(normalizeHex)
    .filter(Boolean);

  if (hexList.length === 0) return '';
  return hexList.map((h) => (withHash ? h.toUpperCase() : h.replace('#', ''))).join('\n') + '\n';
}

/**
 * Turns an arbitrary string (file name, palette name) into a safe download
 * base name: ASCII letters, digits, '_' and '-' only, at most 64 chars.
 */
export function toSafeFileBaseName(name, fallback = 'palette') {
  const cleaned = String(name || '')
    .toLowerCase()
    .replace(/[^a-z0-9_-]/g, '_')
    .replace(/_+/g, '_')
    .replace(/^[_-]+|[_-]+$/g, '')
    .slice(0, MAX_PALETTE_NAME_LENGTH)
    .replace(/[_-]+$/g, '');
  return cleaned || fallback;
}

function cleanName(name) {
  if (typeof name !== 'string') return null;
  // Strip control characters a hostile file could carry, then cap the length
  // the same way paletteStore persists names.
  // eslint-disable-next-line no-control-regex
  const cleaned = name.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, MAX_PALETTE_NAME_LENGTH).trim();
  return cleaned || null;
}

/**
 * Collects raw colors and the entries that could not be read, then dedupes
 * and caps them into the shape every parser returns.
 */
function createCollector() {
  const raw = [];
  const skippedExamples = [];
  let skipped = 0;

  return {
    add(hex) {
      raw.push(hex);
    },
    skip(entry) {
      skipped++;
      if (skippedExamples.length < MAX_SKIPPED_EXAMPLES) {
        const text = String(entry).trim();
        skippedExamples.push(text.length > 24 ? `${text.slice(0, 24)}…` : text);
      }
    },
    finish(format, name) {
      const unique = [];
      const seen = new Set();
      for (const entry of raw) {
        const hex = normalizeHex(entry);
        if (!hex) continue;
        if (seen.has(hex)) continue;
        seen.add(hex);
        unique.push(hex);
      }
      if (unique.length === 0) return null;
      return {
        format,
        name,
        colors: unique.slice(0, MAX_PALETTE_COLORS),
        totalColors: unique.length,
        duplicates: raw.length - unique.length,
        skipped,
        skippedExamples,
      };
    },
  };
}

function isByte(value) {
  return Number.isInteger(value) && value >= 0 && value <= 255;
}

/** Reads `R G B` (0-255 integers) at the start of a line, or null. */
function parseRgbTriplet(line) {
  const match = /^(\d{1,3})\s+(\d{1,3})\s+(\d{1,3})(?:\s|$)/.exec(line);
  if (!match) return null;
  const [r, g, b] = [match[1], match[2], match[3]].map((v) => parseInt(v, 10));
  if (!isByte(r) || !isByte(g) || !isByte(b)) return null;
  return rgbToHex(r, g, b);
}

function splitLines(text) {
  return String(text || '').replace(/^\uFEFF/, '').split(/\r\n|\r|\n/);
}

/**
 * Parses GIMP Palette (.gpl) format.
 * Example:
 * GIMP Palette
 * Name: DawnBringer 16
 * Columns: 4
 * # Comment
 * 20  12  28   Black
 * 68  36  52   Dark Red
 */
export function parseGpl(text) {
  const lines = splitLines(text);
  const firstContent = lines.find((l) => l.trim());
  if (!firstContent || !/^GIMP Palette/i.test(firstContent.trim())) return null;

  let name = null;
  const collector = createCollector();

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;

    const nameMatch = /^Name:\s*(.*)$/i.exec(trimmed);
    if (nameMatch) {
      name = cleanName(nameMatch[1]);
      continue;
    }

    if (/^(GIMP Palette|Columns:)/i.test(trimmed)) {
      continue;
    }

    // Color lines: R G B [optional label]
    const hex = parseRgbTriplet(trimmed);
    if (hex) collector.add(hex);
    else collector.skip(trimmed);
  }

  return collector.finish('GPL (GIMP)', name || 'GIMP Palette');
}

/**
 * Parses JASC-PAL (.pal) format.
 * Example:
 * JASC-PAL
 * 0100
 * 16
 * 20 12 28
 * 68 36 52
 */
export function parseJascPal(text) {
  const lines = splitLines(text).map((l) => l.trim()).filter(Boolean);
  if (lines.length < 3) return null;

  if (lines[0].toUpperCase() !== 'JASC-PAL') return null;

  const collector = createCollector();
  // Line 1 is JASC-PAL, Line 2 is 0100, Line 3 is color count
  for (let i = 3; i < lines.length; i++) {
    const hex = parseRgbTriplet(lines[i]);
    if (hex) collector.add(hex);
    else collector.skip(lines[i]);
  }

  return collector.finish('JASC-PAL (.pal)', 'JASC Palette');
}

/**
 * Parses Paint.NET PAL (.pal) format.
 * Example:
 * ; Paint.NET Palette File
 * FF140C1C
 * FF442434
 */
export function parsePaintNetPal(text) {
  const lines = splitLines(text);
  const isPaintNetHeader = lines.some((l) => /Paint\.NET Palette File/i.test(l));

  const collector = createCollector();
  let containsHex8 = false;

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith(';')) continue;

    // Paint.NET stores AARRGGBB in hex
    if (/^[0-9a-fA-F]{8}$/.test(trimmed)) {
      containsHex8 = true;
      collector.add(`#${trimmed.slice(2).toLowerCase()}`);
    } else if (/^#?[0-9a-fA-F]{6}$/.test(trimmed)) {
      collector.add(trimmed);
    } else {
      collector.skip(trimmed);
    }
  }

  if (!isPaintNetHeader && !containsHex8) return null;

  return collector.finish('Paint.NET (.pal)', 'Paint.NET Palette');
}

/** JSON channel value: a number or numeric string; null/booleans/'' are invalid. */
function toChannel(value) {
  if (typeof value === 'number') return value;
  if (typeof value === 'string' && value.trim() !== '') return Number(value);
  return NaN;
}

function jsonItemToHex(item) {
  if (typeof item === 'string') return normalizeHex(item);
  if (Array.isArray(item)) {
    if (item.length < 3) return null;
    const [r, g, b] = item.slice(0, 3).map(toChannel);
    return isByte(r) && isByte(g) && isByte(b) ? rgbToHex(r, g, b) : null;
  }
  if (item && typeof item === 'object') {
    if (typeof item.hex === 'string') return normalizeHex(item.hex);
    if ('r' in item && 'g' in item && 'b' in item) {
      const [r, g, b] = [item.r, item.g, item.b].map(toChannel);
      return isByte(r) && isByte(g) && isByte(b) ? rgbToHex(r, g, b) : null;
    }
  }
  return null;
}

/**
 * Parses JSON palette formats (e.g. array of strings, Lospec JSON, Aseprite JSON).
 *
 * Returns null when the text is not JSON, `{ error }` when it is JSON (or
 * clearly meant to be: starts with '{') but has no usable colors, otherwise a
 * parse result.
 */
export function parseJsonPalette(text) {
  const trimmed = String(text || '').replace(/^\uFEFF/, '').trim();
  if (!trimmed.startsWith('{') && !trimmed.startsWith('[')) return null;

  let data;
  try {
    data = JSON.parse(trimmed);
  } catch {
    // '[#fff, #000]' is a hex list, not broken JSON: let the hex parser try.
    if (trimmed.startsWith('[')) return null;
    return { error: 'Invalid JSON: the file could not be parsed.' };
  }

  let name = null;
  let rawColors = null;

  if (Array.isArray(data)) {
    rawColors = data;
  } else if (data && typeof data === 'object') {
    name = cleanName(data.name) || cleanName(data.title);
    rawColors = [data.colors, data.palette, data.values].find(Array.isArray) || null;
  }

  if (!rawColors) {
    return {
      error: 'JSON palette has no color list. Expected an array of hex strings or an object with a "colors" array.',
    };
  }

  const collector = createCollector();
  for (const item of rawColors) {
    const hex = jsonItemToHex(item);
    if (hex) collector.add(hex);
    else collector.skip(typeof item === 'string' ? item : JSON.stringify(item) ?? String(item));
  }

  const result = collector.finish('JSON', name || 'JSON Palette');
  if (!result) {
    return { error: 'JSON palette contains no valid colors (use "#rrggbb" strings or {r,g,b} values 0-255).' };
  }
  return result;
}

// A color token: optional '#', 3/4/6/8 hex digits, not glued to other word
// characters on either side (so 'bead' or 'feed' do not yield colors).
const HEX_TOKEN_RE = /(?<![\w#])(#?)([0-9a-fA-F]{8}|[0-9a-fA-F]{6}|[0-9a-fA-F]{4}|[0-9a-fA-F]{3})(?!\w)/g;
const HASH_TOKEN_RE = /(?<![\w#])#[0-9a-zA-Z]+/g;

/**
 * Parses .hex files or lists of hex codes (separated by newlines, commas, spaces).
 *
 * '#'-prefixed tokens may be #rgb, #rgba, #rrggbb or #rrggbbaa (alpha is
 * dropped). Bare tokens must be 6 digits, or 3 digits alone on their line, so
 * ordinary words in pasted prose are not read as colors.
 */
export function parseHexList(text) {
  const lines = splitLines(text);
  const collector = createCollector();
  let strictLines = 0;
  let contentLines = 0;

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    contentLines++;
    if (/^#?[0-9a-fA-F]{6}$/.test(trimmed)) strictLines++;

    const accepted = new Set();
    for (const match of trimmed.matchAll(HEX_TOKEN_RE)) {
      const [token, hash, digits] = match;
      let hex = null;
      if (digits.length === 6) hex = digits;
      else if (hash && digits.length === 8) hex = digits.slice(0, 6);
      else if (hash && digits.length === 4) hex = digits.slice(0, 3);
      else if (digits.length === 3 && (hash || trimmed === token)) hex = digits;

      if (hex) {
        collector.add(hex);
        accepted.add(match.index);
      } else if (hash) {
        collector.skip(token);
        accepted.add(match.index);
      }
    }

    // '#'-prefixed tokens that are not hex at all (#GGG, #12345).
    for (const match of trimmed.matchAll(HASH_TOKEN_RE)) {
      if (!accepted.has(match.index)) collector.skip(match[0]);
    }
  }

  return collector.finish(
    contentLines > 0 && strictLines === contentLines ? '.HEX' : 'Plain Text',
    'Hex Palette',
  );
}

/**
 * Parses binary Adobe Color Table (.act) files: exactly 768 bytes (256 RGB
 * triplets) or 772 bytes (plus color count and transparent index).
 */
export function parseActBuffer(buffer) {
  if (!(buffer instanceof ArrayBuffer) && !(buffer instanceof Uint8Array)) {
    return null;
  }
  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  if (!ACT_SIZES.has(bytes.length)) return null;

  let totalColors = 256;
  if (bytes.length === 772) {
    const count = (bytes[768] << 8) | bytes[769];
    if (count > 0 && count <= 256) {
      totalColors = count;
    }
  }

  const collector = createCollector();
  for (let i = 0; i < totalColors; i++) {
    const offset = i * 3;
    collector.add(rgbToHex(bytes[offset], bytes[offset + 1], bytes[offset + 2]));
  }

  const result = collector.finish('ACT (Adobe)', 'Adobe ACT Palette');
  // Unused ACT slots are zero-filled: they are padding, not duplicate colors.
  if (result) result.duplicates = 0;
  return result;
}

/**
 * True when `text` is most likely decoded binary data (images, ASE/ACO
 * swatches, archives) rather than a text palette.
 */
export function looksBinary(text) {
  const sample = String(text || '').slice(0, 8192);
  if (!sample) return false;
  if (sample.includes('\u0000')) return true;
  // eslint-disable-next-line no-control-regex
  const suspicious = sample.match(/[\u0001-\u0008\u000e-\u001f\u007f\ufffd]/g)?.length || 0;
  return suspicious / sample.length > 0.1;
}

function plural(count, word, pluralWord = `${word}s`) {
  return `${count} ${count === 1 ? word : pluralWord}`;
}

/** Builds the user-facing notes for a successful parse. */
function describeResult(result) {
  const notes = [];
  if (result.totalColors > MAX_PALETTE_COLORS) {
    notes.push(`Palette has ${result.totalColors} colors; only the first ${MAX_PALETTE_COLORS} are kept.`);
  }
  if (result.skipped > 0) {
    const examples = result.skippedExamples.length ? ` (${result.skippedExamples.join(', ')})` : '';
    notes.push(`Skipped ${plural(result.skipped, 'invalid entry', 'invalid entries')}${examples}.`);
  }
  if (result.duplicates > 0) {
    notes.push(`Removed ${plural(result.duplicates, 'duplicate color')}.`);
  }
  return notes.join(' ');
}

function finalizeResult(result, name) {
  const out = {
    format: result.format,
    name: cleanName(name) || 'Imported Palette',
    colors: result.colors,
  };
  const notes = describeResult(result);
  if (result.colors.length < MIN_PALETTE_COLORS) {
    out.error = `Only ${plural(result.colors.length, 'unique color')} found (minimum is ${MIN_PALETTE_COLORS}).${notes ? ` ${notes}` : ''}`;
  } else if (notes) {
    out.warning = notes;
  }
  return out;
}

function failure(name, error) {
  return { format: null, name: cleanName(name) || 'Imported Palette', colors: [], error };
}

function decodeBuffer(content) {
  const bytes = content instanceof Uint8Array ? content : new Uint8Array(content);
  try {
    return new TextDecoder('utf-8').decode(bytes);
  } catch {
    return '';
  }
}

/**
 * Master parser that automatically detects the format from text or ArrayBuffer.
 *
 * Never throws. Always returns `{ format, name, colors }`; `error` is set when
 * the result must not be imported (including fewer than MIN_PALETTE_COLORS
 * colors), `warning` when it can be imported but something was dropped.
 */
export function detectAndParsePalette(content, fallbackName = 'Imported Palette') {
  try {
    return detectAndParse(content, fallbackName);
  } catch {
    return failure(fallbackName, 'Could not read this palette.');
  }
}

function detectAndParse(content, fallbackName) {
  const hasCustomName = fallbackName && fallbackName !== 'Imported Palette';

  if (content instanceof ArrayBuffer || content instanceof Uint8Array) {
    if (content.byteLength === 0) return failure(fallbackName, 'The file is empty.');
    if (content.byteLength > MAX_PALETTE_FILE_BYTES) {
      return failure(fallbackName, `File is too large (${Math.round(content.byteLength / 1024)} KB). Palette files must be under ${Math.round(MAX_PALETTE_FILE_BYTES / 1024)} KB.`);
    }
    const actResult = parseActBuffer(content);
    if (actResult) {
      return finalizeResult(actResult, hasCustomName ? fallbackName : actResult.name);
    }
    content = decodeBuffer(content);
  }

  if (typeof content !== 'string' || !content.trim()) {
    return failure(fallbackName, 'The palette is empty.');
  }

  if (content.length > MAX_PALETTE_TEXT_LENGTH) {
    return failure(fallbackName, `Text is too large (${Math.round(content.length / 1024)} KB). Palettes must be under ${Math.round(MAX_PALETTE_TEXT_LENGTH / 1024)} KB.`);
  }

  if (looksBinary(content)) {
    return failure(fallbackName, 'This looks like a binary file. Supported formats: .hex, .pal (JASC / Paint.NET), .gpl, .json, .act.');
  }

  const text = content.replace(/^\uFEFF/, '');

  // 1. Try GPL
  const gpl = parseGpl(text);
  if (gpl) {
    return finalizeResult(gpl, gpl.name && gpl.name !== 'GIMP Palette' ? gpl.name : fallbackName);
  }

  // 2. Try JASC-PAL
  const jasc = parseJascPal(text);
  if (jasc) {
    return finalizeResult(jasc, hasCustomName ? fallbackName : jasc.name);
  }

  // 3. Try Paint.NET PAL
  const paintNet = parsePaintNetPal(text);
  if (paintNet) {
    return finalizeResult(paintNet, hasCustomName ? fallbackName : paintNet.name);
  }

  // 4. Try JSON
  const json = parseJsonPalette(text);
  if (json?.error) {
    return failure(fallbackName, json.error);
  }
  if (json) {
    return finalizeResult(json, json.name && json.name !== 'JSON Palette' ? json.name : fallbackName);
  }

  // 5. Try HEX / Plain text
  const hexResult = parseHexList(text);
  if (hexResult) {
    return finalizeResult(hexResult, fallbackName);
  }

  return failure(fallbackName, 'No valid colors or recognized palette format found.');
}
