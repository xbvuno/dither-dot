import { useEffect, useRef } from "react";
import { ditherEngine } from "../../engine/DitherEngine";
import styles from "./CanvasLayer.module.css";

export default function ShaderImage({ sourceImg }) {
  const canvasHostRef = useRef(null);

  useEffect(() => {
    const host = canvasHostRef.current;
    if (!sourceImg || !host) return;

    ditherEngine.log("Pipeline", "ShaderImage React wrapper initializing with source:", sourceImg);
    ditherEngine.init(host, sourceImg).catch((error) => {
      ditherEngine.error("Pipeline", "Engine init failed: %o", error);
    });

    return () => {
      ditherEngine.log("Pipeline", "ShaderImage React wrapper detaching canvas host");
      ditherEngine.detach(host);
    };
  }, [sourceImg]);

  return (
    <div className={styles.host} id='render'>
      <div
        ref={canvasHostRef}
        className={styles.layer}
        style={{
          visibility: 'visible',
          opacity: 1,
        }}
      />
    </div>
  );
}