import { useState } from 'react';
import PaletteColorSlider from './PaletteColorSlider';
import styles from './PaletteEditorPanel.module.css';
import {
  hexToHsv,
  hsvToHex,
  applyTonalAdjustments,
} from '../../utils/colorConversions';

function MultiHexRow({ id, originalColor, currentColor, onUpdate }) {
  const [typed, setTyped] = useState(null);
  const displayVal = typed !== null ? typed : currentColor.replace(/^#/, '');

  const handleChange = (e) => {
    const val = e.target.value;
    setTyped(val);
    const sanitized = val.trim().replace(/^#/, '');
    if (sanitized.length === 6 && /^[0-9a-fA-F]{6}$/.test(sanitized)) {
      onUpdate(id, `#${sanitized.toUpperCase()}`);
    }
  };

  const handleBlur = () => {
    // A 3-digit hex is expanded and applied on blur; other incomplete input reverts.
    const sanitized = (typed ?? '').trim().replace(/^#/, '');
    if (/^[0-9a-fA-F]{3}$/.test(sanitized)) {
      onUpdate(id, `#${sanitized.split('').map((c) => c + c).join('').toUpperCase()}`);
    }
    setTyped(null);
  };

  return (
    <div className={styles['swatches-row']}>
      <div
        className={styles['swatch-large']}
        style={{ backgroundColor: originalColor }}
        title={`Original: ${originalColor}`}
      />
      <div
        className={styles['swatch-large']}
        style={{ backgroundColor: currentColor }}
        title={`Current: ${currentColor}`}
      />
      <div className={styles['hex-box']}>
        <span className={styles['hex-prefix']}>#</span>
        <input
          type="text"
          className={styles['hex-input']}
          value={displayVal}
          onChange={handleChange}
          onBlur={handleBlur}
          maxLength={6}
          spellCheck={false}
          aria-label="Hex color"
        />
      </div>
    </div>
  );
}

export default function MultiColorEditor({
  selectedColors = [],
  onUpdateColors,
}) {
  const [baseMap] = useState(() => {
    const map = {};
    selectedColors.forEach((item) => {
      const orig = item.originalHex || item.hex;
      map[item.id] = {
        hex: orig,
        hsv: hexToHsv(orig),
      };
    });
    return map;
  });

  const [deltaH, setDeltaH] = useState(0);
  const [deltaS, setDeltaS] = useState(0);
  const [deltaV, setDeltaV] = useState(0);

  const [brightness, setBrightness] = useState(0);
  const [contrast, setContrast] = useState(0);

  const points = selectedColors.map((item) => {
    const hsv = hexToHsv(item.hex);
    return {
      h: hsv.h,
      s: hsv.s,
      v: hsv.v,
      hex: item.hex,
    };
  });

  const sumSin = points.reduce((acc, p) => acc + Math.sin((p.h * Math.PI) / 180), 0);
  const sumCos = points.reduce((acc, p) => acc + Math.cos((p.h * Math.PI) / 180), 0);
  let currentHue = Math.round((Math.atan2(sumSin, sumCos) * 180) / Math.PI);
  if (currentHue < 0) currentHue += 360;

  const desatColor = hsvToHex(currentHue, 0, 85);
  const fullSatColor = hsvToHex(currentHue, 100, 100);

  const recalculateColors = (dH, dS, dV, b, c) => {
    const updates = {};
    selectedColors.forEach((item) => {
      const base = baseMap[item.id] || {
        hex: item.hex,
        hsv: hexToHsv(item.hex),
      };
      const h = ((base.hsv.h + dH) % 360 + 360) % 360;
      const s = Math.max(0, Math.min(100, base.hsv.s + dS));
      const v = Math.max(0, Math.min(100, base.hsv.v + dV));
      const hsvHex = hsvToHex(h, s, v);

      const tonedHex = applyTonalAdjustments(hsvHex, {
        brightness: b,
        contrast: c,
      });

      updates[item.id] = tonedHex;
    });

    if (onUpdateColors) {
      onUpdateColors(updates);
    }
  };

  const handleSingleHexChange = (id, newHex) => {
    if (onUpdateColors) {
      onUpdateColors({ [id]: newHex });
    }
  };

  const handleHueChange = (val) => {
    setDeltaH(val);
    recalculateColors(val, deltaS, deltaV, brightness, contrast);
  };

  const handleSaturationChange = (val) => {
    setDeltaS(val);
    recalculateColors(deltaH, val, deltaV, brightness, contrast);
  };

  const handleValueChange = (val) => {
    setDeltaV(val);
    recalculateColors(deltaH, deltaS, val, brightness, contrast);
  };

  const handleBrightnessChange = (val) => {
    setBrightness(val);
    recalculateColors(deltaH, deltaS, deltaV, val, contrast);
  };

  const handleContrastChange = (val) => {
    setContrast(val);
    recalculateColors(deltaH, deltaS, deltaV, brightness, val);
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-4)' }}>
      {/* Multi-hex list at the top */}
      <div className={styles['multi-hex-list']}>
        {selectedColors.map((item) => (
          <MultiHexRow
            key={item.id}
            id={item.id}
            originalColor={item.originalHex || item.hex}
            currentColor={item.hex || '#000000'}
            onUpdate={handleSingleHexChange}
          />
        ))}
      </div>

      {/* Relative HSV Sliders */}
      <div className={styles['slider-group']}>
        <PaletteColorSlider
          label="Δ HUE"
          min={-180}
          max={180}
          step={1}
          value={deltaH}
          unit="°"
          onChange={handleHueChange}
          gradient="linear-gradient(to right, #f00 0%, #ff0 17%, #0f0 33%, #0ff 50%, #00f 67%, #f0f 83%, #f00 100%)"
        />
        <PaletteColorSlider
          label="Δ SATURATION"
          min={-100}
          max={100}
          step={1}
          value={deltaS}
          unit="%"
          onChange={handleSaturationChange}
          gradient={`linear-gradient(to right, ${desatColor}, ${fullSatColor})`}
        />
        <PaletteColorSlider
          label="Δ VALUE / BRIGHTNESS"
          min={-100}
          max={100}
          step={1}
          value={deltaV}
          unit="%"
          onChange={handleValueChange}
          gradient="linear-gradient(to right, #000000, #777777 50%, #ffffff 100%)"
        />

        <div className={styles['slider-divider']} />

        <PaletteColorSlider
          label="BRIGHTNESS"
          min={-100}
          max={100}
          step={1}
          value={brightness}
          unit="%"
          onChange={handleBrightnessChange}
          gradient="linear-gradient(to right, #000 0%, #888 50%, #fff 100%)"
        />
        <PaletteColorSlider
          label="CONTRAST"
          min={-100}
          max={100}
          step={1}
          value={contrast}
          unit="%"
          onChange={handleContrastChange}
          gradient="linear-gradient(to right, #444 0%, #888 50%, #fff 100%)"
        />
      </div>
    </div>
  );
}
