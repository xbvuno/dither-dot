import init, {
  Image as WasmImage,
  Filters,
  Dithering,
  Palette as WasmPalette,
  Backend,
  MedianCutGenerator,
  OctreeGenerator,
  KMeansGenerator,
} from 'ddot-wasm';
import wasmUrl from 'ddot-wasm/ddot_wasm_bg.wasm?url';
import statuePreviewUrl from '../assets/STATUE_PREVIEW.png';
import { hexToRgbUnit } from './shaderHelpers';

let wasmInitialized = false;
let wasmInitPromise = null;
let filtersCache = null;
let ditherAlgorithmsCache = null;
let baseImageData = null;
let baseImageDataPromise = null;

const previewCache = new Map();
const inFlightPromises = new Map();
// LAST USED gets a new cache key on every settings change: keep only the
// newest few of those previews (built-in templates are keyed by id).
const MAX_CURRENT_PREVIEWS = 2;
const currentPreviewKeys = [];
// Newest LAST USED key requested; older queued LAST USED renders are skipped.
let latestCurrentKey = null;

// Sequential execution queue to prevent concurrent WASM heap collisions on the main thread
let executionQueue = Promise.resolve();

async function initWasmIfNeeded() {
  if (!wasmInitialized) {
    if (!wasmInitPromise) {
      wasmInitPromise = init({ module_or_path: wasmUrl }).then(() => {
        wasmInitialized = true;
      }).catch((err) => {
        // Allow a later preview to retry instead of failing forever.
        wasmInitPromise = null;
        throw err;
      });
    }
    await wasmInitPromise;
  }
}

function getCachedAlgorithms() {
  if (!ditherAlgorithmsCache) {
    ditherAlgorithmsCache = Dithering.getAlgorithms();
  }
  return ditherAlgorithmsCache;
}

async function loadBaseImageData() {
  if (baseImageData) return baseImageData;
  if (!baseImageDataPromise) {
    baseImageDataPromise = (async () => {
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.src = statuePreviewUrl;

      await new Promise((resolve, reject) => {
        img.onload = () => resolve();
        img.onerror = (e) => reject(new Error('Failed to load STATUE_PREVIEW.png: ' + e));
      });

      const canvas = document.createElement('canvas');
      canvas.width = img.naturalWidth || img.width;
      canvas.height = img.naturalHeight || img.height;
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      ctx.drawImage(img, 0, 0);

      baseImageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
      canvas.width = 0;
      canvas.height = 0;
      return baseImageData;
    })().catch((err) => {
      baseImageDataPromise = null;
      throw err;
    });
  }
  return baseImageDataPromise;
}

function isCurrentKey(cacheKey) {
  return cacheKey.startsWith('current:');
}

function cachePreview(cacheKey, dataUrl) {
  previewCache.set(cacheKey, dataUrl);
  if (!isCurrentKey(cacheKey)) return;
  currentPreviewKeys.push(cacheKey);
  while (currentPreviewKeys.length > MAX_CURRENT_PREVIEWS) {
    previewCache.delete(currentPreviewKeys.shift());
  }
}

function getTemplateCacheKey(template) {
  if (!template) return '';
  if (template.id === 'custom' || template.id === 'current') {
    const p = template.params || {};
    const d = template.dither || {};
    const pal = template.palette || {};
    const colorsStr = Array.isArray(pal.colors)
      ? pal.colors.map((c) => (typeof c === 'string' ? c : c?.hex)).filter(Boolean).join(',')
      : '';
    return `current:${p.gamma}_${p.blacks}_${p.whites}_${p.contrast}_${p.saturation}_${p.hue}_${p.noiseEnabled}_${p.noiseCoverage}_${p.noiseIntensity}_${p.noiseSaturation}_${p.blurEnabled}_${p.blurStrength}_${p.edgeStrength}_${p.passes}_${d.enabled}_${d.method}_${d.amount}_${d.matrixScale}_${d.seed}_${pal.extractMethod}_${pal.id}_${colorsStr}`;
  }
  return template.id;
}

export async function generateTemplatePreview(template) {
  if (!template) return '';
  const templateId = template.id;
  const cacheKey = getTemplateCacheKey(template);

  if (previewCache.has(cacheKey)) {
    return previewCache.get(cacheKey);
  }

  if (isCurrentKey(cacheKey)) latestCurrentKey = cacheKey;

  if (inFlightPromises.has(cacheKey)) {
    return inFlightPromises.get(cacheKey);
  }

  const promise = (async () => {
    const result = await (executionQueue = executionQueue.then(async () => {
      // Superseded LAST USED snapshot: its card already asked for a newer one.
      if (isCurrentKey(cacheKey) && cacheKey !== latestCurrentKey) return '';

      let wasmImage = null;
      let wasmPalette = null;
      try {
        await initWasmIfNeeded();
        const baseData = await loadBaseImageData();

        const width = baseData.width;
        const height = baseData.height;

        // Copy pixels buffer
        const pixelsCopy = new Uint8ClampedArray(baseData.data);
        const imgData = new ImageData(pixelsCopy, width, height);

        wasmImage = new WasmImage(imgData);

        if (!filtersCache) {
          filtersCache = Filters.getFilters();
        }
        const filters = filtersCache;

        // 1. Noise
        if (template.params?.noiseEnabled) {
          try {
            const noiseFilter = filters?.noise;
            if (noiseFilter) {
              await noiseFilter.apply(wasmImage, {
                coverage: template.params.noiseCoverage || 0,
                intensity: template.params.noiseIntensity || 0,
                saturation: template.params.noiseSaturation || 0,
                phase: 0,
              }, Backend.CPU);
            }
          } catch (e) {
            console.warn(`[template-preview] Noise filter failed for template ${templateId}:`, e);
          }
        }

        // 2. Adjustments
        if (template.params) {
          try {
            const adjustmentFilter = filters?.adjustment;
            if (adjustmentFilter) {
              await adjustmentFilter.apply(wasmImage, {
                gamma: template.params.gamma ?? 1.0,
                blacks: template.params.blacks ?? 0.0,
                whites: template.params.whites ?? 0.0,
                contrast: template.params.contrast ?? 0.0,
                saturation: template.params.saturation ?? 1.0,
                hue: template.params.hue ?? 0.0,
              }, Backend.CPU);
            }
          } catch (e) {
            console.warn(`[template-preview] Adjustment filter failed for template ${templateId}:`, e);
          }
        }

        // 3. Blur
        if (template.params?.blurEnabled) {
          try {
            const blurFilter = filters?.kawase_blur;
            if (blurFilter) {
              await blurFilter.apply(wasmImage, {
                blurStrength: template.params.blurStrength || 0,
                edgeStrength: template.params.edgeStrength || 0,
                passes: template.params.passes || 1,
              }, Backend.CPU);
            }
          } catch (e) {
            console.warn(`[template-preview] Blur filter failed for template ${templateId}:`, e);
          }
        }

        // 4. Dithering & Palette
        if (template.dither?.enabled) {
          try {
            if (template.palette?.colors?.length) {
              const colors = template.palette.colors
                .map((hex) => {
                  const hexStr = typeof hex === 'string' ? hex : hex?.hex;
                  if (!hexStr || typeof hexStr !== 'string') return null;
                  try {
                    const [r, g, b] = hexToRgbUnit(hexStr);
                    return {
                      r: Math.round(r * 255) & 255,
                      g: Math.round(g * 255) & 255,
                      b: Math.round(b * 255) & 255,
                      a: 255,
                    };
                  } catch {
                    return null;
                  }
                })
                .filter(Boolean);

              if (colors.length > 0) {
                wasmPalette = new WasmPalette(colors);
              }
            } else if (template.palette?.extractMethod) {
              const count = Math.max(2, Math.min(256, Number(template.palette.colorCount) || 8));
              let gen = null;
              try {
                if (template.palette.extractMethod === 'octree') {
                  gen = new OctreeGenerator();
                } else if (template.palette.extractMethod === 'kmeans') {
                  gen = new KMeansGenerator();
                } else {
                  gen = new MedianCutGenerator();
                }
                wasmPalette = gen.calculate(wasmImage, { n_of_colors: count });
              } finally {
                if (gen) {
                  try { gen.free(); } catch { /* ignore */ }
                }
              }
            }

            if (wasmPalette) {
              const algs = getCachedAlgorithms();
              const methodName = template.dither.method === 'ordered_bayer' ? 'bayer' : template.dither.method;
              const alg = algs.find((a) => a.name === methodName);

              if (alg) {
                await alg.apply(wasmImage, wasmPalette, {
                  amount: template.dither.amount ?? 1.0,
                  matrixScale: template.dither.matrixScale ?? 1.0,
                  seed: template.dither.seed ?? 1.0,
                });
              }
            }
          } catch (e) {
            console.warn(`[template-preview] Dither failed for template ${templateId}:`, e);
          } finally {
            if (wasmPalette) {
              try { wasmPalette.free(); } catch { /* ignore */ }
              wasmPalette = null;
            }
          }
        }

        const outBuffer = wasmImage.pixels;
        // Respect the view's offset/length in case pixels is a view into a larger buffer.
        const outputPixels = new Uint8ClampedArray(outBuffer.buffer, outBuffer.byteOffset, outBuffer.length);

        // Render to offscreen canvas
        const outCanvas = document.createElement('canvas');
        outCanvas.width = width;
        outCanvas.height = height;
        const outCtx = outCanvas.getContext('2d');
        const outImgData = new ImageData(outputPixels, width, height);
        outCtx.putImageData(outImgData, 0, 0);

        const dataUrl = outCanvas.toDataURL('image/png');
        // Release the backing store now instead of waiting for GC.
        outCanvas.width = 0;
        outCanvas.height = 0;
        cachePreview(cacheKey, dataUrl);
        return dataUrl;
      } catch (err) {
        console.error('[template-preview] Failed to generate preview for template', templateId, err);
        return statuePreviewUrl;
      } finally {
        if (wasmPalette) {
          try { wasmPalette.free(); } catch { /* ignore */ }
          wasmPalette = null;
        }
        if (wasmImage) {
          try { wasmImage.free(); } catch { /* ignore */ }
          wasmImage = null;
        }
      }
    }).catch((err) => {
      console.error('[template-preview] Queue execution failed:', err);
      return statuePreviewUrl;
    }));

    inFlightPromises.delete(cacheKey);
    return result;
  })();

  inFlightPromises.set(cacheKey, promise);
  return promise;
}
