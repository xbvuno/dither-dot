import { useEffect, useRef } from "react";
import { ditherEngine } from "../../engine/DitherEngine";
import styles from "./style/CanvasLayer.module.css";

export default function ShaderImage({ sourceImg }) {
  const canvasHostRef = useRef(null);

  useEffect(() => {
    if (!sourceImg || !canvasHostRef.current) return;

    ditherEngine.log("Pipeline", "ShaderImage React wrapper initializing with source:", sourceImg);
    ditherEngine.init(canvasHostRef.current, sourceImg);

    return () => {
      ditherEngine.log("Pipeline", "ShaderImage React wrapper destroying");
      ditherEngine.destroy();
    };
  }, [sourceImg]);

  return (
    <div className={styles['render-host']} id='render'>
      <div
        ref={canvasHostRef}
        className={styles['render-canvas-layer']}
        style={{
          visibility: 'visible',
          opacity: 1,
        }}
      />
    </div>
  );
}