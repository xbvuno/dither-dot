import { useState, useRef, useEffect } from 'react';
import styles from './PaletteEditorPanel.module.css';

// Plain decimal only: rejects '12abc', '0x10', '1e2', 'Infinity' that
// parseFloat would partially accept.
const NUMBER_RE = /^[+-]?(\d+\.?\d*|\.\d+)$/;

/** Parses typed text into a value on the slider's step grid, or null. */
function parseTypedValue(text, min, max, step) {
  const trimmed = String(text ?? '').trim();
  if (!NUMBER_RE.test(trimmed)) return null;
  const num = Number(trimmed);
  if (!Number.isFinite(num) || num < min || num > max) return null;
  if (!(step > 0)) return num;
  const stepped = Math.round((num - min) / step) * step + min;
  // Avoid float noise like 0.30000000000000004 on fractional steps.
  return Math.max(min, Math.min(max, Number(stepped.toFixed(6))));
}

/**
 * Tactical slider bundle component with optional custom gradient track
 * and precision numerical input box with revert timeout on invalid entries.
 */
export default function PaletteColorSlider({
  label = 'LABEL',
  min = 0,
  max = 100,
  step = 1,
  value = 0,
  onChange,
  gradient = '',
  unit = '',
}) {
  const trackRef = useRef(null);
  const timerRef = useRef(null);

  const [typedText, setTypedText] = useState(null);
  const [isInvalid, setIsInvalid] = useState(false);

  useEffect(() => {
    return () => {
      if (timerRef.current) clearTimeout(timerRef.current);
    };
  }, []);

  const percent = Math.max(0, Math.min(100, ((value - min) / (max - min || 1)) * 100));
  const formatVal = (v) => {
    if (typeof v !== 'number') return String(v);
    if (Number.isInteger(v) || step >= 1) return String(Math.round(v));
    return v.toFixed(2).replace(/\.?0+$/, '');
  };
  const displayedText = typedText !== null ? typedText : formatVal(value);

  const handlePointerDown = (e) => {
    const track = trackRef.current;
    if (!track) return;

    const update = (clientX) => {
      const rect = track.getBoundingClientRect();
      if (rect.width <= 0) return;
      const p = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
      const raw = min + p * (max - min);
      const stepped = Math.round((raw - min) / step) * step + min;
      const clamped = Math.max(min, Math.min(max, stepped));
      if (onChange) onChange(clamped);
    };

    update(e.clientX);

    const handlePointerMove = (moveEvent) => {
      update(moveEvent.clientX);
    };

    const handlePointerUp = () => {
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('pointerup', handlePointerUp);
    };

    window.addEventListener('pointermove', handlePointerMove);
    window.addEventListener('pointerup', handlePointerUp);
  };

  const handleInputChange = (e) => {
    const nextVal = e.target.value;
    setTypedText(nextVal);

    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }

    const num = parseTypedValue(nextVal, min, max, step);

    if (num !== null) {
      setIsInvalid(false);
      if (onChange) onChange(num);
    } else {
      setIsInvalid(true);
      timerRef.current = setTimeout(() => {
        setTypedText(null);
        setIsInvalid(false);
      }, 3000);
    }
  };

  const handleBlur = () => {
    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    // Only commit text the user typed: re-sending the unchanged value on
    // every blur would record a no-op palette edit.
    const num = typedText !== null ? parseTypedValue(typedText, min, max, step) : null;
    if (num !== null) {
      setIsInvalid(false);
      setTypedText(null);
      if (onChange && num !== value) onChange(num);
    } else {
      setTypedText(null);
      setIsInvalid(false);
    }
  };

  const handleKeyDown = (e) => {
    if (e.key === 'Enter') {
      e.target.blur();
    } else if (e.key === 'Escape') {
      if (timerRef.current) clearTimeout(timerRef.current);
      setTypedText(null);
      setIsInvalid(false);
      e.target.blur();
    }
  };

  return (
    <div className={styles['slider-bundle']}>
      <div className={styles['slider-header']}>
        <span className={styles['slider-label']}>{label}</span>
        <div className={`${styles['slider-num-box']} ${isInvalid ? styles.invalid : ''}`}>
          <input
            type="text"
            className={styles['slider-input']}
            value={displayedText}
            onChange={handleInputChange}
            onBlur={handleBlur}
            onKeyDown={handleKeyDown}
            spellCheck={false}
            aria-label={label}
          />
          {unit && <span className={styles['slider-unit']}>{unit}</span>}
        </div>
      </div>

      <div
        ref={trackRef}
        className={styles['slider-track']}
        style={gradient ? { background: gradient } : undefined}
        onPointerDown={handlePointerDown}
      >
        <div
          className={styles['slider-thumb']}
          style={{ left: `clamp(2px, ${percent}%, calc(100% - 2px))` }}
        />
      </div>
    </div>
  );
}
