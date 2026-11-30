import { PIN_ID } from '../../constants/pinnedRegistry';
import ParamSlider from './ParamSlider';
import { DitherSlider, PaletteSlider, ResizeSlider, ExportUpscaleSlider } from './PinnableSliders';

/**
 * Pin id -> component rendering that control. The same components are rendered
 * by the source pages, so a control is declared once. Every component accepts
 * `{ pinId, isPinnedPage }`.
 */
export const CONTROL_REGISTRY = {
  [PIN_ID.COLOR_GAMMA]: ParamSlider,
  [PIN_ID.COLOR_BLACKS]: ParamSlider,
  [PIN_ID.COLOR_WHITES]: ParamSlider,
  [PIN_ID.COLOR_CONTRAST]: ParamSlider,
  [PIN_ID.COLOR_SATURATION]: ParamSlider,
  [PIN_ID.COLOR_HUE]: ParamSlider,

  [PIN_ID.NOISE_COVERAGE]: ParamSlider,
  [PIN_ID.NOISE_INTENSITY]: ParamSlider,
  [PIN_ID.NOISE_SATURATION]: ParamSlider,

  [PIN_ID.BLUR_STRENGTH]: ParamSlider,
  [PIN_ID.BLUR_EDGE_STRENGTH]: ParamSlider,
  [PIN_ID.BLUR_PASSES]: ParamSlider,

  [PIN_ID.DITHER_AMOUNT]: DitherSlider,
  [PIN_ID.DITHER_MATRIX_SCALE]: DitherSlider,
  [PIN_ID.DITHER_SEED]: DitherSlider,

  [PIN_ID.PALETTE_COLOR_COUNT]: PaletteSlider,

  [PIN_ID.ASPECT_OFFSET]: ResizeSlider,
  [PIN_ID.CROP_TOP]: ResizeSlider,
  [PIN_ID.CROP_BOTTOM]: ResizeSlider,
  [PIN_ID.CROP_LEFT]: ResizeSlider,
  [PIN_ID.CROP_RIGHT]: ResizeSlider,
  [PIN_ID.RESIZE_SCALE]: ResizeSlider,
  [PIN_ID.RESIZE_WIDTH]: ResizeSlider,
  [PIN_ID.RESIZE_HEIGHT]: ResizeSlider,

  [PIN_ID.EXPORT_UPSCALE]: ExportUpscaleSlider,
};

/** The component for a pin id, or null for an unknown/removed id. */
export const getPinnedControl = (pinId) =>
  Object.hasOwn(CONTROL_REGISTRY, pinId) ? CONTROL_REGISTRY[pinId] : null;
