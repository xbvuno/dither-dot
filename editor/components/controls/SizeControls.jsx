import MacroSection from "../ui/MacroSection";
import SliderBundle from "../ui/SliderBundle";
import ToggleGroup from "../ui/ToggleGroup";
import ControlSection, { ControlLabel, ControlRow } from "../ui/ControlSection";
import useSizeStore, {
  selectIsAspectModified,
  selectIsCropModified,
  selectIsResizeModified,
} from "../../stores/media/sizeStore";
import useAccordion from "../../hooks/useAccordion";
import useResizeControls from "../../hooks/useResizeControls";
import styles from "./SizeControls.module.css";

const ASPECT_PRESET_OPTIONS = ['free', '1:1', '4:3', '16:9'];
const ORIENTATION_OPTIONS = [
  { value: 'landscape', label: 'LANDSCAPE' },
  { value: 'portrait', label: 'PORTRAIT' },
];
const RESIZE_RATIO_OPTIONS = [
  { value: true, label: 'KEEP' },
  { value: false, label: 'FREE' },
];

function gcd(a, b) {
  a = Math.abs(Math.round(a));
  b = Math.abs(Math.round(b));
  while (b) { const t = b; b = a % b; a = t; }
  return a || 1;
}

function formatRatio(w, h) {
  if (!w || !h) return null;
  const d = gcd(w, h);
  return `${w / d}:${h / d}`;
}

export default function SizeControls() {
  // Shared with the Pinned page: same bounds, same (NaN-guarded) store actions.
  const {
    width,
    height,
    hasSize,
    crop,
    ratioLocked,
    aspectPreset,
    aspectOrientation,
    aspectOffset,
    isFreeAspect: isFree,
    isTopBottomDisabled,
    isLeftRightDisabled,
    cropMax,
    croppedWidth,
    croppedHeight,
    currentCroppedW,
    currentCroppedH,
    currentScale,
    maxSliderWidth,
    maxSliderHeight,
    setCustomWidth,
    setCustomHeight,
    setScale,
    setCropTop,
    setCropBottom,
    setCropLeft,
    setCropRight,
    setAspectOffset,
  } = useResizeControls();
  const setRatioLocked  = useSizeStore(s => s.setRatioLocked);
  const setAspectPreset = useSizeStore(s => s.setAspectPreset);
  const setAspectOrientation = useSizeStore(s => s.setAspectOrientation);

  const resetSizeToCurrent = useSizeStore(s => s.resetSizeToCurrent);
  const resetCrop = useSizeStore(s => s.resetCrop);
  const resetAspectRatio = useSizeStore(s => s.resetAspectRatio);

  const isAspectModified = useSizeStore(selectIsAspectModified);
  const isCroppingModified = useSizeStore(selectIsCropModified);
  const isResizeModified = useSizeStore(selectIsResizeModified);

  const [openSections, toggleSection] = useAccordion('dither-dot:open-sections-resizing', {
    aspectRatio: true,
    cropping: true,
    resize: true,
  });

  if (!hasSize) return null;

  const currentRatioLabel = formatRatio(currentCroppedW, currentCroppedH);

  // Percent calculations for preview box based on original image
  const pctLeft = width ? (crop.left / width) * 100 : 0;
  const pctRight = width ? (crop.right / width) * 100 : 0;
  const pctTop = height ? (crop.top / height) * 100 : 0;
  const pctBottom = height ? (crop.bottom / height) * 100 : 0;

  // Fit contain aspect ratio calculation for preview box
  const aspect = (width && height) ? width / height : 1;
  const maxW = 280;
  const maxH = 140;
  let frameW = maxW;
  let frameH = maxH;
  if (aspect > maxW / maxH) {
    frameH = maxW / aspect;
  } else {
    frameW = maxH * aspect;
  }

  return (
    <>
      <MacroSection title="RESIZING">
        <ControlSection>
          <ControlRow>
            <ControlLabel>RATIO</ControlLabel>
            <span style={{ fontSize: 'var(--text-sm)', letterSpacing: '0.04em' }}>
              {currentRatioLabel || '-'}
            </span>
          </ControlRow>
          <ControlRow>
            <ControlLabel>WIDTH</ControlLabel>
            <span style={{ fontSize: 'var(--text-sm)', letterSpacing: '0.04em' }}>
              {currentCroppedW}px
            </span>
          </ControlRow>
          <ControlRow>
            <ControlLabel>HEIGHT</ControlLabel>
            <span style={{ fontSize: 'var(--text-sm)', letterSpacing: '0.04em' }}>
              {currentCroppedH}px
            </span>
          </ControlRow>
        </ControlSection>
      </MacroSection>

      <MacroSection
        title="ASPECT RATIO"
        collapsible
        isOpen={openSections.aspectRatio}
        onToggle={() => toggleSection('aspectRatio')}
        isModified={isAspectModified}
        onReset={resetAspectRatio}
      >
        <ControlSection>
          <ControlRow>
            <ControlLabel>RATIO</ControlLabel>
            <ToggleGroup
              options={ASPECT_PRESET_OPTIONS}
              value={aspectPreset}
              onChange={setAspectPreset}
              ariaLabel="Aspect ratio preset"
            />
          </ControlRow>
        </ControlSection>

        <ControlSection>
          <ControlRow>
            <ControlLabel>ORIENTATION</ControlLabel>
            <ToggleGroup
              options={ORIENTATION_OPTIONS}
              value={aspectOrientation}
              onChange={setAspectOrientation}
              disabled={isFree}
              ariaLabel="Aspect ratio orientation"
            />
          </ControlRow>
        </ControlSection>

        <ControlSection>
          <SliderBundle
            label="POSITION"
            min={0}
            max={1}
            step={0.01}
            defaultValue={0.5}
            value={aspectOffset}
            onChange={setAspectOffset}
            disabled={isFree}
            pinId="resizing:aspectOffset"
          />
        </ControlSection>
      </MacroSection>

      <MacroSection
        title="CROPPING"
        collapsible
        isOpen={openSections.cropping}
        onToggle={() => toggleSection('cropping')}
        isModified={isCroppingModified}
        onReset={resetCrop}
      >
        <ControlSection>
          <div className={styles['crop-wrap']}>
            <div className={styles['crop-frame']} style={{ width: frameW, height: frameH, position: 'relative', border: '1px solid var(--color-border)', overflow: 'hidden', background: 'var(--color-surface)' }}>
              {/* Shaded cropped areas */}
              <div style={{ position: 'absolute', left: 0, right: 0, top: 0, height: `${pctTop}%`, background: 'var(--color-danger-bg-hover)' }} />
              <div style={{ position: 'absolute', left: 0, right: 0, bottom: 0, height: `${pctBottom}%`, background: 'var(--color-danger-bg-hover)' }} />
              <div style={{ position: 'absolute', left: 0, top: `${pctTop}%`, bottom: `${pctBottom}%`, width: `${pctLeft}%`, background: 'var(--color-danger-bg-hover)' }} />
              <div style={{ position: 'absolute', right: 0, top: `${pctTop}%`, bottom: `${pctBottom}%`, width: `${pctRight}%`, background: 'var(--color-danger-bg-hover)' }} />
              
              {/* Red grid lines */}
              {pctLeft > 0 && <div style={{ position: 'absolute', left: `${pctLeft}%`, top: 0, bottom: 0, width: '1px', backgroundColor: 'var(--color-danger-hover)' }} />}
              {pctRight > 0 && <div style={{ position: 'absolute', right: `${pctRight}%`, top: 0, bottom: 0, width: '1px', backgroundColor: 'var(--color-danger-hover)' }} />}
              {pctTop > 0 && <div style={{ position: 'absolute', top: `${pctTop}%`, left: 0, right: 0, height: '1px', backgroundColor: 'var(--color-danger-hover)' }} />}
              {pctBottom > 0 && <div style={{ position: 'absolute', bottom: `${pctBottom}%`, left: 0, right: 0, height: '1px', backgroundColor: 'var(--color-danger-hover)' }} />}
            </div>
          </div>

          <SliderBundle
            min={0}
            max={cropMax.top}
            defaultValue={0}
            step={1}
            label="TOP"
            value={crop.top}
            onChange={setCropTop}
            disabled={isTopBottomDisabled}
            pinId="resizing:cropTop"
          />
          <SliderBundle
            min={0}
            max={cropMax.bottom}
            defaultValue={0}
            step={1}
            label="BOTTOM"
            value={crop.bottom}
            onChange={setCropBottom}
            disabled={isTopBottomDisabled}
            pinId="resizing:cropBottom"
          />
          <SliderBundle
            min={0}
            max={cropMax.left}
            defaultValue={0}
            step={1}
            label="LEFT"
            value={crop.left}
            onChange={setCropLeft}
            disabled={isLeftRightDisabled}
            pinId="resizing:cropLeft"
          />
          <SliderBundle
            min={0}
            max={cropMax.right}
            defaultValue={0}
            step={1}
            label="RIGHT"
            value={crop.right}
            onChange={setCropRight}
            disabled={isLeftRightDisabled}
            pinId="resizing:cropRight"
          />
        </ControlSection>
      </MacroSection>

      <MacroSection
        title="RESIZE"
        collapsible
        isOpen={openSections.resize}
        onToggle={() => toggleSection('resize')}
        isModified={isResizeModified}
        onReset={resetSizeToCurrent}
      >
        <ControlSection>
          <ControlRow>
            <ControlLabel>RATIO</ControlLabel>
            <ToggleGroup
              options={RESIZE_RATIO_OPTIONS}
              value={ratioLocked}
              onChange={setRatioLocked}
              ariaLabel="Resize ratio lock mode"
            />
          </ControlRow>
        </ControlSection>

        <ControlSection label="SIZE">
          {ratioLocked ? (
            <SliderBundle
              min={0}
              max={1.0}
              defaultValue={1.0}
              step={0.01}
              label="SCALE"
              value={currentScale}
              onChange={setScale}
              pinId="resizing:scale"
            />
          ) : (
            <>
              <SliderBundle
                min={1}
                max={maxSliderWidth}
                defaultValue={croppedWidth}
                step={1}
                label="WIDTH"
                value={currentCroppedW}
                onChange={setCustomWidth}
                pinId="resizing:width"
              />
              <SliderBundle
                min={1}
                max={maxSliderHeight}
                defaultValue={croppedHeight}
                step={1}
                label="HEIGHT"
                value={currentCroppedH}
                onChange={setCustomHeight}
                pinId="resizing:height"
              />
            </>
          )}
        </ControlSection>
      </MacroSection>
    </>
  );
}
