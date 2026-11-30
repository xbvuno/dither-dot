export const PIN_ID = {
  // Adjustments - Colors
  COLOR_GAMMA: 'adjustments:colors:gamma',
  COLOR_BLACKS: 'adjustments:colors:blacks',
  COLOR_WHITES: 'adjustments:colors:whites',
  COLOR_CONTRAST: 'adjustments:colors:contrast',
  COLOR_SATURATION: 'adjustments:colors:saturation',
  COLOR_HUE: 'adjustments:colors:hue',

  // Adjustments - Noise
  NOISE_COVERAGE: 'adjustments:noise:noiseCoverage',
  NOISE_INTENSITY: 'adjustments:noise:noiseIntensity',
  NOISE_SATURATION: 'adjustments:noise:noiseSaturation',

  // Adjustments - Blur
  BLUR_STRENGTH: 'adjustments:blur:blurStrength',
  BLUR_EDGE_STRENGTH: 'adjustments:blur:edgeStrength',
  BLUR_PASSES: 'adjustments:blur:passes',

  // Dither
  DITHER_AMOUNT: 'dither:amount',
  DITHER_MATRIX_SCALE: 'dither:matrixScale',
  DITHER_SEED: 'dither:seed',

  // Palette
  PALETTE_COLOR_COUNT: 'palette:colorCount',

  // Resizing - Aspect Ratio
  ASPECT_OFFSET: 'resizing:aspectOffset',

  // Resizing - Cropping
  CROP_TOP: 'resizing:cropTop',
  CROP_BOTTOM: 'resizing:cropBottom',
  CROP_LEFT: 'resizing:cropLeft',
  CROP_RIGHT: 'resizing:cropRight',

  // Resizing - Resize
  RESIZE_SCALE: 'resizing:scale',
  RESIZE_WIDTH: 'resizing:width',
  RESIZE_HEIGHT: 'resizing:height',

  // Export
  EXPORT_UPSCALE: 'export:upscale',
};

/**
 * Sections of the Pinned page, in display order. Each pin id belongs to exactly
 * one section; the section id is also its accordion key on the Pinned page.
 * The control rendered for each id lives in components/controls/controlRegistry.
 */
export const PINNED_SECTIONS = [
  {
    id: 'colors',
    title: 'COLORS',
    pinIds: [
      PIN_ID.COLOR_GAMMA,
      PIN_ID.COLOR_BLACKS,
      PIN_ID.COLOR_WHITES,
      PIN_ID.COLOR_CONTRAST,
      PIN_ID.COLOR_SATURATION,
      PIN_ID.COLOR_HUE,
    ],
  },
  {
    id: 'noise',
    title: 'NOISE',
    pinIds: [PIN_ID.NOISE_COVERAGE, PIN_ID.NOISE_INTENSITY, PIN_ID.NOISE_SATURATION],
  },
  {
    id: 'blur',
    title: 'BLUR',
    pinIds: [PIN_ID.BLUR_STRENGTH, PIN_ID.BLUR_EDGE_STRENGTH, PIN_ID.BLUR_PASSES],
  },
  { id: 'aspectRatio', title: 'ASPECT RATIO', pinIds: [PIN_ID.ASPECT_OFFSET] },
  {
    id: 'cropping',
    title: 'CROPPING',
    pinIds: [PIN_ID.CROP_TOP, PIN_ID.CROP_BOTTOM, PIN_ID.CROP_LEFT, PIN_ID.CROP_RIGHT],
  },
  {
    id: 'resize',
    title: 'RESIZE',
    pinIds: [PIN_ID.RESIZE_SCALE, PIN_ID.RESIZE_WIDTH, PIN_ID.RESIZE_HEIGHT],
  },
  { id: 'palette', title: 'PALETTE', pinIds: [PIN_ID.PALETTE_COLOR_COUNT] },
  {
    id: 'dither',
    title: 'DITHER',
    pinIds: [PIN_ID.DITHER_AMOUNT, PIN_ID.DITHER_MATRIX_SCALE, PIN_ID.DITHER_SEED],
  },
  { id: 'export', title: 'EXPORT', pinIds: [PIN_ID.EXPORT_UPSCALE] },
];
