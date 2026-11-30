import useSizeStore, { getAspectCroppedAxis } from '../stores/media/sizeStore';
import { MAX_EXPORT_SIDE } from '../utils/exportGif';

const EMPTY_CROP = { top: 0, bottom: 0, left: 0, right: 0 };

/** Largest width/height the resize sliders offer (the export pipeline cannot go past it). */
export const MAX_RESIZE_SIDE = MAX_EXPORT_SIDE;

const finiteOr = (value, fallback) => {
  const num = Number(value);
  return Number.isFinite(num) ? num : fallback;
};

/**
 * Store actions behind a finite-number guard: a NaN/empty value coming from an
 * input is dropped instead of being coerced to 1 (or 0) by the store.
 * Module-level, so their identity is stable across renders.
 */
const guarded = (action, normalize = (n) => n) => (value) => {
  const num = Number(value);
  if (value === null || value === '' || !Number.isFinite(num)) return;
  useSizeStore.getState()[action](normalize(num));
};
const toDimension = (n) => Math.max(1, Math.round(n));
const toCrop = (n) => Math.max(0, Math.round(n));

const setCustomWidth = guarded('setCustomWidth', toDimension);
const setCustomHeight = guarded('setCustomHeight', toDimension);
const setScale = guarded('setScale', (n) => Math.min(1, Math.max(0, n)));
const setCropTop = guarded('setCropTop', toCrop);
const setCropBottom = guarded('setCropBottom', toCrop);
const setCropLeft = guarded('setCropLeft', toCrop);
const setCropRight = guarded('setCropRight', toCrop);
const setAspectOffset = guarded('setAspectOffset', (n) => Math.min(1, Math.max(0, n)));

/**
 * Upper bound of a resize slider: twice the cropped size (at least `floor`),
 * capped at MAX_RESIZE_SIDE but never below the current value, so a large
 * source still shows its real size.
 */
const getSliderMax = (cropped, current, floor) =>
  Math.max(cropped, current, Math.min(MAX_RESIZE_SIDE, Math.max(floor, cropped * 2)));

/**
 * Size, crop and resize values and setters shared by the Resizing page and the
 * Pinned page, so both render the same bounds and call the same store actions.
 */
export default function useResizeControls() {
  const width = useSizeStore((s) => s.size.width);
  const height = useSizeStore((s) => s.size.height);
  const customWidth = useSizeStore((s) => s.customSize.customWidth);
  const customHeight = useSizeStore((s) => s.customSize.customHeight);
  const ratioLocked = useSizeStore((s) => s.ratioLocked);
  const crop = useSizeStore((s) => s.crop) || EMPTY_CROP;
  const aspectPreset = useSizeStore((s) => s.aspectPreset) || 'free';
  const aspectOrientation = useSizeStore((s) => s.aspectOrientation) || 'landscape';
  const aspectOffset = useSizeStore((s) => s.aspectOffset) ?? 0.5;

  const hasSize = finiteOr(width, 0) > 0 && finiteOr(height, 0) > 0;
  const safeW = hasSize ? Number(width) : 1;
  const safeH = hasSize ? Number(height) : 1;
  const cropTop = finiteOr(crop.top, 0);
  const cropBottom = finiteOr(crop.bottom, 0);
  const cropLeft = finiteOr(crop.left, 0);
  const cropRight = finiteOr(crop.right, 0);

  const isFreeAspect = aspectPreset === 'free';
  const croppedAxis = !isFreeAspect ? getAspectCroppedAxis(safeW, safeH, aspectPreset, aspectOrientation) : null;

  const croppedWidth = Math.max(1, safeW - cropLeft - cropRight);
  const croppedHeight = Math.max(1, safeH - cropTop - cropBottom);
  const customW = finiteOr(customWidth, NaN);
  const customH = finiteOr(customHeight, NaN);
  const currentCroppedW = customW > 0 ? customW : croppedWidth;
  const currentCroppedH = customH > 0 ? customH : croppedHeight;
  const currentScale = Number(Math.min(1.0, Math.max(0, currentCroppedW / croppedWidth)).toFixed(3));

  return {
    width,
    height,
    hasSize,
    crop: { top: cropTop, bottom: cropBottom, left: cropLeft, right: cropRight },
    ratioLocked,
    aspectPreset,
    aspectOrientation,
    aspectOffset,
    isFreeAspect,
    isTopBottomDisabled: croppedAxis === 'y',
    isLeftRightDisabled: croppedAxis === 'x',
    cropMax: {
      top: Math.max(0, safeH - cropBottom - 1),
      bottom: Math.max(0, safeH - cropTop - 1),
      left: Math.max(0, safeW - cropRight - 1),
      right: Math.max(0, safeW - cropLeft - 1),
    },
    croppedWidth,
    croppedHeight,
    currentCroppedW,
    currentCroppedH,
    currentScale,
    maxSliderWidth: getSliderMax(croppedWidth, currentCroppedW, 1280),
    maxSliderHeight: getSliderMax(croppedHeight, currentCroppedH, 720),
    setCustomWidth,
    setCustomHeight,
    setScale,
    setCropTop,
    setCropBottom,
    setCropLeft,
    setCropRight,
    setAspectOffset,
  };
}
