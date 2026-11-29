import useDitherStore, { DITHER_METHOD } from '../../stores/engine/ditherStore';
import usePaletteStore, { EXTRACT_METHOD } from '../../stores/data/paletteStore';
import useParamsStore from '../../stores/data/paramsStore';
import styles from './styles/PipelineTimingTooltip.module.css';
import controlStyles from '../../styles/controls.module.css';

function formatMs(value) {
  if (!Number.isFinite(value) || value <= 0) return '0ms';
  return `${Math.round(value)}ms`;
}

function formatAlgorithmName(value, fallback = 'Default') {
  if (!value) return fallback;
  return value
    .split('_')
    .map((part) => part.toUpperCase())
    .join(' ');
}

function getPaletteAlgorithmLabel(method) {
  switch (method) {
    case EXTRACT_METHOD.MEDIAN_CUT:
      return 'MEDIAN CUT';
    case EXTRACT_METHOD.OCTREE:
      return 'OCTREE';
    case EXTRACT_METHOD.KMEANS:
      return 'K_MEANS';
    case EXTRACT_METHOD.CUSTOM:
      return 'CUSTOM';
    default:
      return formatAlgorithmName(method, 'Palette');
  }
}

function getDitherAlgorithmLabel(method, enabled) {
  if (!enabled) return 'Off';

  switch (method) {
    case DITHER_METHOD.ONLY_PALETTE:
      return 'ONLY PALETTE';
    case DITHER_METHOD.FLOYD_STEINBERG:
      return 'FS';
    case DITHER_METHOD.JJN:
      return 'JJN';
    case DITHER_METHOD.STUCKI:
      return 'STUCKI';
    case DITHER_METHOD.ATKINSON:
      return 'ATKINSON';
    case DITHER_METHOD.BURKES:
      return 'BURKES';
    case DITHER_METHOD.SIERRA:
      return 'SIERRA';
    case DITHER_METHOD.TWO_ROW_SIERRA:
      return '2R SIERRA';
    case DITHER_METHOD.SIERRA_LITE:
      return 'SIERRA LITE';
    case DITHER_METHOD.ORDERED_BAYER:
      return 'BAYER';
    case DITHER_METHOD.RANDOM:
      return 'RANDOM';
    default:
      return formatAlgorithmName(method, 'Dither');
  }
}

export default function PipelineTimingTooltip({ isVisible, timing, currentPhase, paletteGenerationCached = false, position = {} }) {
  const paletteMethod = usePaletteStore((s) => s.method);
  const ditherMethod = useDitherStore((s) => s.method);
  const ditherEnabled = useDitherStore((s) => s.enabled);
  const params = useParamsStore((s) => s);

  const isNoiseActive = params.noiseCoverage > 0.0;
  const isAdjustmentActive =
    params.gamma !== 1.0 ||
    params.blacks !== 0.0 ||
    params.whites !== 0.0 ||
    params.contrast !== 0.0 ||
    params.saturation !== 1.0 ||
    params.hue !== 0.0;
  const isBlurActive = params.blurStrength > 0.0;

  const phases = [
    {
      key: 'extraction',
      label: 'READBACK',
      detail: null,
      value: timing.extraction,
      color: '#ff6b6b',
      alwaysShow: true,
    },
    {
      key: 'noise',
      label: 'NOISE',
      detail: isNoiseActive ? `COV: ${Math.round(params.noiseCoverage * 100)}%` : null,
      value: timing.noise,
      color: '#a55eea',
      alwaysShow: false,
      show: isNoiseActive,
    },
    {
      key: 'adjustment',
      label: 'COLOR',
      detail: isAdjustmentActive ? `C: ${Math.round(params.contrast)}% S: ${params.saturation.toFixed(2)}` : null,
      value: timing.adjustment,
      color: '#ff9f43',
      alwaysShow: false,
      show: isAdjustmentActive,
    },
    {
      key: 'blur',
      label: 'BLUR',
      detail: isBlurActive ? `STR: ${params.blurStrength.toFixed(2)}` : null,
      value: timing.blur,
      color: '#10ac84',
      alwaysShow: false,
      show: isBlurActive,
    },
    {
      key: 'palette',
      label: 'PALETTE',
      detail: getPaletteAlgorithmLabel(paletteMethod),
      value: timing.paletteGeneration,
      cached: paletteGenerationCached,
      color: '#ffd93d',
      alwaysShow: true,
      show: true,
    },
    {
      key: 'dithering',
      label: 'DITHER',
      detail: getDitherAlgorithmLabel(ditherMethod, ditherEnabled),
      value: timing.dithering,
      color: '#4ecdc4',
      alwaysShow: true,
      show: true,
    },
  ];

  const visiblePhases = phases.filter((phase) => phase.show || phase.alwaysShow || phase.key === currentPhase);
  const maxValue = Math.max(...visiblePhases.map((phase) => phase.value), 1);

  const renderChart = () => (
    <div className={styles['timing-chart']}>
      <div className={styles['timing-bars']}>
        {visiblePhases.map((phase) => {
          const isActive = phase.key === currentPhase;

          return (
            <div key={phase.label} className={`${styles['timing-bar-row']}${isActive ? ` ${styles['timing-bar-row--active']}` : ''}`}>
              <div className={styles['timing-meta']}>
                <span className={styles['timing-label']}>{phase.label}</span>
                {phase.detail ? <span className={styles['timing-detail']}> - {phase.detail}</span> : null}
              </div>
              <div className={styles['timing-bar-container']}>
                <div
                  className={`${styles['timing-bar']}${isActive ? ` ${styles['timing-bar--active']}` : ''}`}
                  style={{
                    width: `${Math.max((phase.value / maxValue) * 100, isActive ? 18 : 0)}%`,
                    backgroundColor: phase.color,
                  }}
                />
              </div>
              <div className={styles['timing-value']}>
                {phase.key === 'palette' && phase.cached
                  ? 'CACHED'
                  : (isActive && phase.value <= 0 ? '...' : formatMs(phase.value))}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );

  if (!isVisible) {
    return null;
  }

  return (
    <div className={styles['pipeline-timing-tooltip']} style={position}>
      <p className={controlStyles['bv-label']}>PIPELINE</p>
      {visiblePhases.length > 0 ? renderChart() : <div className={styles['no-data']}>No timing data</div>}
    </div>
  );
}

