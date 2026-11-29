import watermarkImage from '../assets/watermark/watermark.png';
import watermarkMiniImage from '../assets/watermark/watermark-mini.png';
import { getPaletteExtremes, generateRecoloredWatermark } from '../utils/shaderHelpers';

const WATERMARK_MARGIN_NORMAL = 4;
const WATERMARK_MARGIN_MINI = 2;

export class WatermarkRenderer {
  constructor() {
    this.normalImg = null;
    this.miniImg = null;
    this.recoloredNormalCanvas = null;
    this.recoloredMiniCanvas = null;
  }

  loadAssets(onLoaded) {
    if (typeof Image === 'undefined') return;
    if (!this.normalImg) {
      this.normalImg = new Image();
      this.normalImg.onload = () => onLoaded?.();
      this.normalImg.src = watermarkImage;
    }
    if (!this.miniImg) {
      this.miniImg = new Image();
      this.miniImg.onload = () => onLoaded?.();
      this.miniImg.src = watermarkMiniImage;
    }
  }

  syncPalette(colors, colorCount) {
    const { darkColor, lightColor } = getPaletteExtremes(colors, colorCount);
    this.recoloredNormalCanvas = generateRecoloredWatermark(this.normalImg, darkColor, lightColor);
    this.recoloredMiniCanvas = generateRecoloredWatermark(this.miniImg, darkColor, lightColor);
    return {
      normalCanvas: this.recoloredNormalCanvas,
      miniCanvas: this.recoloredMiniCanvas,
    };
  }

  drawToContext(context, width, height) {
    const useMini = width < 64 || height < 64;
    const watermarkCanvas = useMini ? this.recoloredMiniCanvas : this.recoloredNormalCanvas;
    if (!watermarkCanvas) return;

    const margin = useMini ? WATERMARK_MARGIN_MINI : WATERMARK_MARGIN_NORMAL;
    const x = width - margin - watermarkCanvas.width;
    const y = height - margin - watermarkCanvas.height;
    context.drawImage(watermarkCanvas, x, y);
  }
}
