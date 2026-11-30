const CATEGORY_COLORS = {
  lifecycle: '#1e40af',
  canvas: '#0284c7',
  pipeline: '#2563eb',
  webcam: '#0369a1',
  palette: '#4f46e5',
  colors: '#4f46e5',
  watermark: '#6366f1',
  subscription: '#0891b2',
  store: '#0891b2',
};

export function getEngineCategoryColor(category) {
  const cat = String(category || '').toLowerCase();
  return CATEGORY_COLORS[cat] || '#1d4ed8';
}

export class EngineLogger {
  constructor(initialDebug = false) {
    this.debugEnabled = initialDebug;
  }

  log(category, message, ...args) {
    if (!this.debugEnabled) return;
    const color = getEngineCategoryColor(category);
    console.log(
      `%c[DitherEngine][${category}]%c\u00A0${message}`,
      `color: ${color}; font-weight: bold;`,
      'color: inherit;',
      ...args
    );
  }

  warn(category, message, ...args) {
    const color = getEngineCategoryColor(category);
    console.warn(
      `%c[DitherEngine][${category}]%c\u00A0${message}`,
      `color: ${color}; font-weight: bold;`,
      'color: inherit;',
      ...args
    );
  }

  error(category, message, ...args) {
    const color = getEngineCategoryColor(category);
    console.error(
      `%c[DitherEngine][${category}]%c\u00A0${message}`,
      `color: ${color}; font-weight: bold;`,
      'color: inherit;',
      ...args
    );
  }

  setLogging(enabled) {
    if (enabled === undefined) enabled = !this.debugEnabled;
    this.debugEnabled = Boolean(enabled);
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem('dither-dot:debug', this.debugEnabled ? 'true' : 'false');
    }
    console.log(
      `%c[DitherEngine]%c\u00A0Debug logging has been ${this.debugEnabled ? 'ENABLED' : 'DISABLED'}.`,
      'color: #1d4ed8; font-weight: bold;',
      'color: inherit;'
    );
    return this.debugEnabled;
  }
}
