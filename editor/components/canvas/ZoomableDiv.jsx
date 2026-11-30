import { useEffect, useRef, useId } from "react";
import useViewStore from "../../stores/ui/viewStore";
import styles from "./ZoomableDiv.module.css";

const clamp = (v, min, max) => Math.min(max, Math.max(min, v));
/** Clamp that maps NaN/Infinity (e.g. from a 0-size layout or a bad sync event) to `fallback`. */
const clampFinite = (v, min, max, fallback = min) => (Number.isFinite(v) ? clamp(v, min, max) : fallback);

export default function ZoomableDiv({ content }) {
  const outerRef = useRef(null);
  const innerRef = useRef(null);
  const instanceId = useId();
  const isSyncing = useRef(false);
  const previewScrollbars = useViewStore((s) => s.previewScrollbars ?? true);

  const state = useRef({
    scale: 1,
    renderScale: null,
    dragging: false,
    startX: 0,
    startY: 0,
    startScrollLeft: 0,
    startScrollTop: 0,
    width: 0,
    height: 0,
    isUpdatingProgrammatically: false
  });

  const ZOOM_MIN = 1;
  const ZOOM_MAX = 10;
  const SCALE_EPSILON = 0.0001;

  useEffect(() => {
    const outer = outerRef.current;
    const inner = innerRef.current;
    if (!outer || !inner) return;

    let disposed = false;
    const viewState = state.current;
    const timeoutIds = new Set();
    const later = (fn) => {
      const id = setTimeout(() => {
        timeoutIds.delete(id);
        fn();
      }, 0);
      timeoutIds.add(id);
    };

    const getContentElem = () => {
      return innerRef.current?.querySelector('#render') || innerRef.current?.firstElementChild;
    };

    const dispatchSync = () => {
      if (isSyncing.current) return;
      window.dispatchEvent(
        new CustomEvent('zoomable-sync-view', {
          detail: {
            id: instanceId,
            scale: state.current.scale,
            scrollLeft: outer.scrollLeft,
            scrollTop: outer.scrollTop,
          },
        })
      );
    };

    const applyScaleOnly = (targetScale) => {
      const contentElem = getContentElem();
      if (!contentElem) return;

      const outerWidth = outer.clientWidth;
      const outerHeight = outer.clientHeight;
      if (!outerWidth || !outerHeight) return;

      const contentWidth =
        contentElem.videoWidth ||
        contentElem.naturalWidth ||
        contentElem.width ||
        contentElem.scrollWidth ||
        contentElem.offsetWidth ||
        (contentElem.style.width ? parseFloat(contentElem.style.width) : 0);
      const contentHeight =
        contentElem.videoHeight ||
        contentElem.naturalHeight ||
        contentElem.height ||
        contentElem.scrollHeight ||
        contentElem.offsetHeight ||
        (contentElem.style.height ? parseFloat(contentElem.style.height) : 0);

      if (!contentWidth || !contentHeight) return;

      const fitScale = Math.min(outerWidth / contentWidth, outerHeight / contentHeight);
      if (!Number.isFinite(fitScale) || fitScale <= 0) return;
      const clampedScale = clampFinite(targetScale, ZOOM_MIN, ZOOM_MAX, state.current.scale);

      state.current.scale = clampedScale;
      state.current.width = contentWidth;
      state.current.height = contentHeight;

      const newRenderScale = fitScale * clampedScale;
      state.current.renderScale = newRenderScale;
      const newRenderWidth = Math.floor(contentWidth * newRenderScale);
      const newRenderHeight = Math.floor(contentHeight * newRenderScale);
      const newPadX = Math.max(0, (outerWidth - newRenderWidth) / 2);
      const newPadY = Math.max(0, (outerHeight - newRenderHeight) / 2);

      inner.style.width = `${newRenderWidth}px`;
      inner.style.height = `${newRenderHeight}px`;
      inner.style.marginLeft = `${Math.floor(newPadX)}px`;
      inner.style.marginTop = `${Math.floor(newPadY)}px`;
      inner.style.paddingLeft = '0px';
      inner.style.paddingTop = '0px';
      inner.style.boxSizing = 'content-box';

      contentElem.style.transformOrigin = 'top left';
      contentElem.style.transform = '';
      contentElem.style.scale = newRenderScale;

      if (window.innerWidth <= 768) {
        const isZoomed = clampedScale > (ZOOM_MIN + SCALE_EPSILON);
        outer.style.overflow = isZoomed ? 'auto' : 'hidden';
      }
    };

    const zoomTo = (targetScale, focalX, focalY, fromSync = false, prevFocal = null) => {
      const contentElem = getContentElem();
      if (!contentElem) return;

      state.current.isUpdatingProgrammatically = true;

      const outerWidth = outer.clientWidth;
      const outerHeight = outer.clientHeight;
      if (!outerWidth || !outerHeight) {
        state.current.isUpdatingProgrammatically = false;
        return;
      }

      const contentWidth =
        contentElem.videoWidth ||
        contentElem.naturalWidth ||
        contentElem.width ||
        contentElem.scrollWidth ||
        contentElem.offsetWidth ||
        (contentElem.style.width ? parseFloat(contentElem.style.width) : 0);
      const contentHeight =
        contentElem.videoHeight ||
        contentElem.naturalHeight ||
        contentElem.height ||
        contentElem.scrollHeight ||
        contentElem.offsetHeight ||
        (contentElem.style.height ? parseFloat(contentElem.style.height) : 0);

      if (!contentWidth || !contentHeight) {
        state.current.isUpdatingProgrammatically = false;
        return;
      }

      const fitScale = Math.min(outerWidth / contentWidth, outerHeight / contentHeight);
      if (!Number.isFinite(fitScale) || fitScale <= 0) {
        state.current.isUpdatingProgrammatically = false;
        return;
      }
      const clampedScale = clampFinite(targetScale, ZOOM_MIN, ZOOM_MAX, ZOOM_MIN);

      const pOuterW = prevFocal?.outerW ?? outerWidth;
      const pOuterH = prevFocal?.outerH ?? outerHeight;
      const pFocalX = prevFocal?.x ?? focalX;
      const pFocalY = prevFocal?.y ?? focalY;

      const storedRenderScale = state.current.renderScale;
      const prevRenderScale = Number.isFinite(storedRenderScale) && storedRenderScale > 0
        ? storedRenderScale
        : fitScale * (Number.isFinite(state.current.scale) ? state.current.scale : ZOOM_MIN);
      const prevRenderWidth = contentWidth * prevRenderScale;
      const prevRenderHeight = contentHeight * prevRenderScale;
      const prevPadX = Math.max(0, (pOuterW - prevRenderWidth) / 2);
      const prevPadY = Math.max(0, (pOuterH - prevRenderHeight) / 2);

      // Content space coordinates under current focal point (focalX, focalY)
      const xF = (pFocalX - prevPadX + outer.scrollLeft) / (prevRenderScale || 1);
      const yF = (pFocalY - prevPadY + outer.scrollTop) / (prevRenderScale || 1);

      state.current.scale = clampedScale;
      state.current.width = contentWidth;
      state.current.height = contentHeight;

      const newRenderScale = fitScale * clampedScale;
      state.current.renderScale = newRenderScale;

      const newRenderWidth = Math.floor(contentWidth * newRenderScale);
      const newRenderHeight = Math.floor(contentHeight * newRenderScale);
      const newPadX = Math.max(0, (outerWidth - newRenderWidth) / 2);
      const newPadY = Math.max(0, (outerHeight - newRenderHeight) / 2);

      inner.style.width = `${newRenderWidth}px`;
      inner.style.height = `${newRenderHeight}px`;
      inner.style.marginLeft = `${Math.floor(newPadX)}px`;
      inner.style.marginTop = `${Math.floor(newPadY)}px`;
      inner.style.paddingLeft = '0px';
      inner.style.paddingTop = '0px';
      inner.style.boxSizing = 'content-box';

      contentElem.style.transformOrigin = 'top left';
      contentElem.style.transform = '';
      contentElem.style.scale = newRenderScale;

      if (window.innerWidth <= 768) {
        const isZoomed = clampedScale > (ZOOM_MIN + SCALE_EPSILON);
        outer.style.overflow = isZoomed ? 'auto' : 'hidden';
      }

      const targetScrollLeft = newPadX + xF * newRenderScale - focalX;
      const targetScrollTop = newPadY + yF * newRenderScale - focalY;

      outer.scrollLeft = Number.isFinite(targetScrollLeft) ? Math.max(0, targetScrollLeft) : 0;
      outer.scrollTop = Number.isFinite(targetScrollTop) ? Math.max(0, targetScrollTop) : 0;

      later(() => {
        state.current.isUpdatingProgrammatically = false;
      });

      window.dispatchEvent(new CustomEvent('split-compare-layout-changed'));
      if (!fromSync) {
        dispatchSync();
      }
    };

    let updateScaleRafId = null;
    const lastLayout = {
      outerW: 0,
      outerH: 0,
      contentW: 0,
      contentH: 0,
      scale: 0,
    };

    const updateScale = () => {
      if (updateScaleRafId) cancelAnimationFrame(updateScaleRafId);
      updateScaleRafId = requestAnimationFrame(() => {
        updateScaleRafId = null;
        if (disposed) return;
        const contentElem = getContentElem();
        if (!contentElem) return;

        const outerWidth = outer.clientWidth;
        const outerHeight = outer.clientHeight;
        if (!outerWidth || !outerHeight) return;

        const contentWidth =
          contentElem.videoWidth ||
          contentElem.naturalWidth ||
          contentElem.scrollWidth ||
          contentElem.offsetWidth ||
          (contentElem.style.width ? parseFloat(contentElem.style.width) : 0);
        const contentHeight =
          contentElem.videoHeight ||
          contentElem.naturalHeight ||
          contentElem.scrollHeight ||
          contentElem.offsetHeight ||
          (contentElem.style.height ? parseFloat(contentElem.style.height) : 0);

        if (!contentWidth || !contentHeight) {
          updateScaleRafId = requestAnimationFrame(() => {
            updateScaleRafId = null;
            if (disposed) return;
            const retryElem = getContentElem();
            if (!retryElem) return;
            const retryW =
              retryElem.videoWidth ||
              retryElem.naturalWidth ||
              retryElem.scrollWidth ||
              retryElem.offsetWidth ||
              (retryElem.style.width ? parseFloat(retryElem.style.width) : 0);
            const retryH =
              retryElem.videoHeight ||
              retryElem.naturalHeight ||
              retryElem.scrollHeight ||
              retryElem.offsetHeight ||
              (retryElem.style.height ? parseFloat(retryElem.style.height) : 0);
            if (retryW > 0 && retryH > 0 && outer.clientWidth > 0 && outer.clientHeight > 0) {
              zoomTo(state.current.scale, outer.clientWidth / 2, outer.clientHeight / 2);
            }
          });
          return;
        }

        const contentChanged =
          lastLayout.contentW > 0 &&
          lastLayout.contentH > 0 &&
          (Math.abs(lastLayout.contentW - contentWidth) > 0.5 ||
            Math.abs(lastLayout.contentH - contentHeight) > 0.5);

        if (contentChanged) {
          state.current.scale = ZOOM_MIN;
          state.current.renderScale = null;
        }

        const atBaseZoom = Math.abs(state.current.scale - ZOOM_MIN) < SCALE_EPSILON;
        if (atBaseZoom) {
          state.current.scale = ZOOM_MIN;
          outer.scrollLeft = 0;
          outer.scrollTop = 0;
        }

        // Check if layout is already identical to avoid unnecessary DOM writes
        if (
          Math.abs(lastLayout.outerW - outerWidth) < 0.5 &&
          Math.abs(lastLayout.outerH - outerHeight) < 0.5 &&
          Math.abs(lastLayout.contentW - contentWidth) < 0.5 &&
          Math.abs(lastLayout.contentH - contentHeight) < 0.5 &&
          Math.abs(lastLayout.scale - state.current.scale) < SCALE_EPSILON
        ) {
          return;
        }

        const prevFocal =
          lastLayout.outerW > 0 && lastLayout.outerH > 0
            ? {
                x: lastLayout.outerW / 2,
                y: lastLayout.outerH / 2,
                outerW: lastLayout.outerW,
                outerH: lastLayout.outerH,
              }
            : null;

        lastLayout.outerW = outerWidth;
        lastLayout.outerH = outerHeight;
        lastLayout.contentW = contentWidth;
        lastLayout.contentH = contentHeight;

        if (atBaseZoom) {
          lastLayout.scale = ZOOM_MIN;
          zoomTo(ZOOM_MIN, outerWidth / 2, outerHeight / 2);
        } else {
          // User has manually zoomed in.
          // Maintain visual scale (renderScale) so resizing the window does NOT change the photo's zoom!
          const newFitScale = Math.min(outerWidth / contentWidth, outerHeight / contentHeight);
          if (newFitScale > 0 && state.current.renderScale) {
            const preservedTargetScale = state.current.renderScale / newFitScale;
            lastLayout.scale = clamp(preservedTargetScale, ZOOM_MIN, ZOOM_MAX);
            zoomTo(preservedTargetScale, outerWidth / 2, outerHeight / 2, false, prevFocal);
          } else {
            lastLayout.scale = state.current.scale;
            zoomTo(state.current.scale, outerWidth / 2, outerHeight / 2, false, prevFocal);
          }
        }
      });
    };

    updateScale();

    const handleWheel = (e) => {
      // Horizontal-only wheel/trackpad scroll: let it pan instead of zooming in.
      if (!e.deltaY) return;
      e.preventDefault();

      const zoomFactor = e.deltaY > 0 ? 0.9 : 1.1;
      const rect = outer.getBoundingClientRect();
      const focalX = e.clientX - rect.left;
      const focalY = e.clientY - rect.top;

      zoomTo(state.current.scale * zoomFactor, focalX, focalY);
    };

    const handleMouseDown = (e) => {
      if (e.button !== 0) return;
      state.current.dragging = true;
      state.current.startX = e.clientX;
      state.current.startY = e.clientY;
      state.current.startScrollLeft = outer.scrollLeft;
      state.current.startScrollTop = outer.scrollTop;
    };

    const handleMouseMove = (e) => {
      if (!state.current.dragging) return;
      // The button was released where no mouseup reached us (other window, devtools...).
      if ((e.buttons & 1) === 0) {
        state.current.dragging = false;
        return;
      }
      const dx = e.clientX - state.current.startX;
      const dy = e.clientY - state.current.startY;
      outer.scrollLeft = state.current.startScrollLeft - dx;
      outer.scrollTop = state.current.startScrollTop - dy;

      window.dispatchEvent(new CustomEvent('split-compare-layout-changed'));
      dispatchSync();
    };

    const handleMouseUp = (e) => {
      if (e.button === 0) {
        state.current.dragging = false;
      }
    };

    const handleWindowBlur = () => {
      state.current.dragging = false;
    };

    const handleDoubleClick = () => {
      const outerWidth = outer.clientWidth;
      const outerHeight = outer.clientHeight;
      zoomTo(1, outerWidth / 2, outerHeight / 2);
    };

    const handleSyncView = (e) => {
      if (!e.detail || e.detail.id === instanceId) return;
      isSyncing.current = true;
      const { scale: targetScale, scrollLeft, scrollTop } = e.detail;

      applyScaleOnly(targetScale);
      if (Number.isFinite(scrollLeft)) outer.scrollLeft = scrollLeft;
      if (Number.isFinite(scrollTop)) outer.scrollTop = scrollTop;

      later(() => {
        isSyncing.current = false;
      });
    };

    outer.addEventListener('wheel', handleWheel, { passive: false });
    outer.addEventListener('mousedown', handleMouseDown);
    outer.addEventListener('dblclick', handleDoubleClick);
    window.addEventListener('mousemove', handleMouseMove);
    window.addEventListener('mouseup', handleMouseUp);
    window.addEventListener('blur', handleWindowBlur);
    window.addEventListener('zoomable-sync-view', handleSyncView);

    const handleRenderReady = () => {
      if (state.current.isUpdatingProgrammatically) return;
      updateScale();
    };

    window.addEventListener('dither-render-ready', handleRenderReady);
    window.addEventListener('split-compare-layout-changed', handleRenderReady);

    const resizeObserver = new ResizeObserver(() => {
      if (state.current.isUpdatingProgrammatically) return;
      updateScale();
    });

    resizeObserver.observe(outer);

    // One pending load listener per element (re-binding on every mutation used
    // to stack them), all removed on unmount.
    const loadBindings = new Map();
    const bindLoad = (elem, type) => {
      if (loadBindings.has(elem)) return;
      const onLoad = () => {
        loadBindings.delete(elem);
        updateScale();
      };
      elem.addEventListener(type, onLoad, { once: true });
      loadBindings.set(elem, { type, onLoad });
    };

    const bindContentLoad = () => {
      const img = innerRef.current?.querySelector('img');
      if (img) {
        if (!img.complete) {
          bindLoad(img, 'load');
        } else {
          updateScale();
        }
      }
      const video = innerRef.current?.querySelector('video');
      if (video) {
        if (video.readyState < 1) {
          bindLoad(video, 'loadedmetadata');
        } else {
          updateScale();
        }
      }
      const canvas = innerRef.current?.querySelector('canvas');
      if (canvas) {
        updateScale();
      }
    };

    bindContentLoad();
    updateScale();
    const initRafId = requestAnimationFrame(() => updateScale());

    const mutationObserver = new MutationObserver((mutations) => {
      if (state.current.isUpdatingProgrammatically) return;
      const relevant = mutations.some((m) => m.target !== inner);
      if (!relevant) return;
      bindContentLoad();
      updateScale();
    });

    mutationObserver.observe(inner, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['style', 'width', 'height'],
    });

    return () => {
      disposed = true;
      viewState.dragging = false;
      cancelAnimationFrame(initRafId);
      if (updateScaleRafId) cancelAnimationFrame(updateScaleRafId);
      timeoutIds.forEach((id) => clearTimeout(id));
      timeoutIds.clear();
      viewState.isUpdatingProgrammatically = false;
      isSyncing.current = false;
      loadBindings.forEach(({ type, onLoad }, elem) => elem.removeEventListener(type, onLoad));
      loadBindings.clear();
      outer.removeEventListener('wheel', handleWheel);
      outer.removeEventListener('mousedown', handleMouseDown);
      outer.removeEventListener('dblclick', handleDoubleClick);
      window.removeEventListener('mousemove', handleMouseMove);
      window.removeEventListener('mouseup', handleMouseUp);
      window.removeEventListener('blur', handleWindowBlur);
      window.removeEventListener('zoomable-sync-view', handleSyncView);
      window.removeEventListener('dither-render-ready', handleRenderReady);
      window.removeEventListener('split-compare-layout-changed', handleRenderReady);
      mutationObserver.disconnect();
      resizeObserver.disconnect();
    };
  }, [instanceId]);

  return (
    <div
      ref={outerRef}
      className={`${styles.outer}${!previewScrollbars ? ` ${styles['no-scrollbars']}` : ''}`}
    >
      <div ref={innerRef} className={styles.inner}>
        {content}
      </div>
    </div>
  );
}