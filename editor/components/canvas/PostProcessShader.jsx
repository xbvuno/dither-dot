import { useEffect, useRef } from "react";
import { getPaletteReference, subscribePaletteReference } from "../../utils/canvasRegistry";
import styles from "./style/CanvasLayer.module.css";

export default function PostProcessShader() {
  const canvasRef = useRef(null);
  const containerRef = useRef(null);
  const hostRef = useRef(null);

  useEffect(() => {
    const drawReference = (ref) => {
      if (!ref || !ref.pixels || !ref.width || !ref.height || !canvasRef.current) return;
      const canvas = canvasRef.current;
      const { width, height, pixels } = ref;

      if (canvas.width !== width || canvas.height !== height) {
        canvas.width = width;
        canvas.height = height;
      }
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;

      if (hostRef.current) {
        hostRef.current.style.width = `${width}px`;
        hostRef.current.style.height = `${height}px`;
      }
      if (containerRef.current) {
        containerRef.current.style.width = `${width}px`;
        containerRef.current.style.height = `${height}px`;
      }

      const ctx = canvas.getContext('2d');
      if (ctx) {
        ctx.imageSmoothingEnabled = false;
        try {
          const expectedLength = width * height * 4;
          if (pixels.length >= expectedLength) {
            const clamped = pixels instanceof Uint8ClampedArray && pixels.length === expectedLength
              ? pixels
              : new Uint8ClampedArray(pixels.buffer || pixels, pixels.byteOffset || 0, expectedLength);
            const imgData = new ImageData(clamped, width, height);
            ctx.putImageData(imgData, 0, 0);
          }
        } catch {
          // fallback if ImageData constructor fails
        }
      }
    };

    drawReference(getPaletteReference());
    const unsubscribe = subscribePaletteReference(drawReference);

    const onReady = () => drawReference(getPaletteReference());
    window.addEventListener('dither-render-ready', onReady);
    window.addEventListener('split-compare-layout-changed', onReady);

    return () => {
      unsubscribe();
      window.removeEventListener('dither-render-ready', onReady);
      window.removeEventListener('split-compare-layout-changed', onReady);
    };
  }, []);

  return (
    <div ref={containerRef} className={styles['render-host']} id='render'>
      <div
        ref={hostRef}
        className={styles['render-canvas-layer']}
        style={{
          visibility: 'visible',
          opacity: 1,
        }}
      >
        <canvas
          ref={canvasRef}
          style={{
            display: 'block',
            width: '100%',
            height: '100%',
            imageRendering: 'pixelated',
          }}
        />
      </div>
    </div>
  );
}
