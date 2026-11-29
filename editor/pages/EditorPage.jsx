import { useState, useRef, useEffect, lazy, Suspense } from 'react';
import {
  Heart,
  Cat,
  Pin,
  ImageUpscale,
  SlidersHorizontal,
  Palette,
  SprayCan,
  Settings,
  Download,
  FolderOpen,
} from 'lucide-react';
import Aside from '../components/layout/Aside';
import watermarkMini from '../assets/watermark/watermark-mini.png';
import ZoomableDiv from '../components/ui/shared/ZoomableDiv';
import ImageShader from '../components/canvas/ImageShader';
import PostProcessShader from '../components/canvas/PostProcessShader';
import OriginalMediaPreview from '../components/ui/shared/OriginalMediaPreview';
import AsideRouter from '../components/layout/AsideRouter';
import GifTimeline from '../components/timeline/GifTimeline';
import CameraControlsBar from '../components/camera/CameraControlsBar';
import Footer from '../components/layout/Footer';
import WaveGridSpinner from '../components/ui/shared/WaveGridSpinner';
import PopupMessage from '../components/ui/shared/PopupMessage';
import ImportStudio from '../components/import/ImportStudio';
import usePageStore, { PAGE } from '../stores/ui/pageStore';
import useImageStore, { fetchAutoDefaultImage } from '../stores/media/imageStore';
import useProcessingStore from '../stores/engine/processingStore';
import useWatermarkStore from '../stores/media/watermarkStore';
import useViewStore from '../stores/ui/viewStore';
import useWebcamStore from '../stores/media/webcamStore';
import styles from './style/EditorPage.module.css';
import zoomStyles from '../components/ui/shared/style/ZoomableDiv.module.css';
import importStudioStyles from '../components/import/style/ImportStudio.module.css';
import controlStyles from '../styles/controls.module.css';

const ExportPage = lazy(() => import('./ExportPage'));

const MAIN_NAV_ITEMS = [
  { id: PAGE.IMPORT, label: 'Import', Icon: FolderOpen },
  { id: PAGE.PINNED, label: 'Pinned', Icon: Pin },
  { id: PAGE.RESIZING, label: 'Resizing', Icon: ImageUpscale },
  { id: PAGE.ADJUSTMENTS, label: 'Adjustments', Icon: SlidersHorizontal },
  { id: PAGE.PALETTE, label: 'Palette', Icon: Palette },
  { id: PAGE.DITHER, label: 'Dither', Icon: SprayCan },
  { id: PAGE.SETTINGS, label: 'Settings', Icon: Settings },
];

export default function EditorPage() {
  const [modalType, setModalType] = useState(null);

  const currentPage = usePageStore((s) => s.currentPage);
  const setPage = usePageStore((s) => s.setPage);
  const exportOpen = usePageStore((s) => s.exportOpen);
  const toggleExportOpen = usePageStore((s) => s.toggleExportOpen);

  const sourceImg = useImageStore((s) => s.sourceImg);
  const sourceName = useImageStore((s) => s.sourceName);
  const viewerLoading = useImageStore((s) => s.viewerLoading);
  const renderProcessing = useProcessingStore((s) => s.renderProcessing);
  const webcamActive = useWebcamStore((s) => s.active);
  const watermarkEnabled = useWatermarkStore((s) => s.enabled);
  const setWatermarkEnabled = useWatermarkStore((s) => s.setEnabled);
  const splitView = useViewStore((s) => s.splitView);
  const splitDirection = useViewStore((s) => s.splitDirection || 'vertical');
  const splitFirstView = useViewStore((s) => s.splitFirstView || 'post_process');

  const navRef = useRef(null);
  const lastScrollTimeRef = useRef(0);
  const currentPageRef = useRef(currentPage);

  // Automatically fetch fresh Picsum image on initial load if using default image, fallback to RANDOM 4
  useEffect(() => {
    const { sourceKind: currKind, sourceName: currName } = useImageStore.getState();
    if (currKind === 'default' || currName === 'STATUE' || currName === 'RANDOM 1') {
      fetchAutoDefaultImage();
    }
  }, []);

  // Guard: Switch to import page if no media is loaded and webcam is not active
  useEffect(() => {
    if (!sourceImg && !webcamActive && currentPage !== PAGE.IMPORT) {
      setPage(PAGE.IMPORT);
    }
  }, [sourceImg, webcamActive, currentPage, setPage]);

  // Dynamic window / tab title (adapts cleanly to PWA standalone mode)
  useEffect(() => {
    const mql = typeof window !== 'undefined' ? window.matchMedia?.('(display-mode: standalone)') : null;
    const defaultBrowserTitle = 'DITHER-DOT - Browser Image & GIF Dithering Studio';

    const updateTitle = () => {
      const isPWA = mql?.matches || window.navigator?.standalone === true;
      if (isPWA) {
        document.title = sourceName ? sourceName : 'Editor';
      } else {
        document.title = sourceName ? `${sourceName} — DITHER-DOT` : defaultBrowserTitle;
      }
    };

    updateTitle();
    mql?.addEventListener?.('change', updateTitle);
    return () => {
      mql?.removeEventListener?.('change', updateTitle);
    };
  }, [sourceName]);

  useEffect(() => {
    const handleKeyDown = (e) => {
      const target = e.target;
      const tagName = target?.tagName?.toUpperCase();
      if (
        tagName === 'INPUT' ||
        tagName === 'TEXTAREA' ||
        tagName === 'SELECT' ||
        target?.isContentEditable
      ) {
        return;
      }

      const keyNum = parseInt(e.key, 10);
      if (!isNaN(keyNum)) {
        if (keyNum >= 1 && keyNum <= MAIN_NAV_ITEMS.length) {
          e.preventDefault();
          setPage(MAIN_NAV_ITEMS[keyNum - 1].id);
          return;
        }
      }

      if (e.key === 'e' || e.key === 'E') {
        if (!e.repeat) {
          e.preventDefault();
          toggleExportOpen();
          return;
        }
      }

      if (e.key === 'c' || e.key === 'C') {
        if (!e.repeat) {
          useViewStore.getState().setPreviewingOriginal(true);
        }
      }
    };

    const handleKeyUp = (e) => {
      const target = e.target;
      const tagName = target?.tagName?.toUpperCase();
      if (
        tagName === 'INPUT' ||
        tagName === 'TEXTAREA' ||
        tagName === 'SELECT' ||
        target?.isContentEditable
      ) {
        return;
      }

      if (e.key === 'c' || e.key === 'C') {
        useViewStore.getState().setPreviewingOriginal(false);
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('keyup', handleKeyUp);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('keyup', handleKeyUp);
    };
  }, [setPage, toggleExportOpen]);

  useEffect(() => {
    currentPageRef.current = currentPage;
  }, [currentPage]);

  useEffect(() => {
    const navEl = navRef.current;
    if (!navEl) return;

    const handleWheel = (event) => {
      event.preventDefault();
      const now = Date.now();
      if (now - lastScrollTimeRef.current < 250) return;

      const delta = event.deltaY;
      if (delta === 0) return;

      const editorPages = MAIN_NAV_ITEMS.map((item) => item.id);
      const currentIndex = editorPages.indexOf(currentPageRef.current);
      if (currentIndex === -1) return;

      let nextIndex;
      if (delta > 0) {
        nextIndex = (currentIndex + 1) % editorPages.length;
      } else {
        nextIndex = (currentIndex - 1 + editorPages.length) % editorPages.length;
      }

      setPage(editorPages[nextIndex]);
      lastScrollTimeRef.current = now;
    };

    navEl.addEventListener('wheel', handleWheel, { passive: false });
    return () => {
      navEl.removeEventListener('wheel', handleWheel);
    };
  }, [setPage]);

  const handleNavDragOver = (event, pageId) => {
    event.preventDefault();
    if (currentPage !== pageId) {
      setPage(pageId);
    }
  };

  return (
    <>
      <h1 className={styles['sr-only']}>DITHER-DOT Studio Editor</h1>
      <header className={styles.header}>
        <span className={styles['header-title']} onClick={() => setPage(PAGE.IMPORT)} style={{ cursor: 'pointer' }}>
          <img src={watermarkMini} alt='DITHER-DOT Logo' className={styles['logo-img']} />
          <span className={styles['title-name']}>DITHER-DOT</span>
        </span>

        <div className={styles['header-links']}>
          <button
            type='button'
            className={styles['header-btn']}
            onClick={() => setModalType('support')}
            aria-label='Support project'
            title='SUPPORT'
          >
            <Heart size={14} strokeWidth={2} aria-hidden='true' />
            <span className={styles['header-label']}>SUPPORT</span>
          </button>
          <a
            href='https://github.com/xbvuno/dither-dot'
            target='_blank'
            rel='noopener noreferrer'
            className={styles['header-btn']}
            aria-label='GitHub Repository (opens in new tab)'
            title='GITHUB'
          >
            <Cat size={14} strokeWidth={2} aria-hidden='true' />
            <span className={styles['header-label']}>GITHUB</span>
          </a>
        </div>
      </header>

      <div className={styles.layout}>
        <nav ref={navRef} className={styles.nav} aria-label='Main Navigation'>
          <div className={styles['nav-links']}>
            {MAIN_NAV_ITEMS.map((item, index) => {
              const Icon = item.Icon;
              const isSelected = currentPage === item.id;
              const tooltipText = `${item.label.toUpperCase()} [${index + 1}]`;
              return (
                <button
                  key={item.id}
                  type='button'
                  className={`${styles['nav-btn']}${isSelected ? ` ${styles.selected}` : ''}`}
                  onClick={() => setPage(item.id)}
                  onDragEnter={(event) => handleNavDragOver(event, item.id)}
                  onDragOver={(event) => handleNavDragOver(event, item.id)}
                  data-tooltip={tooltipText}
                  aria-label={tooltipText}
                  aria-current={isSelected ? 'page' : undefined}
                >
                  <Icon size={24} strokeWidth={2} aria-hidden='true' className={styles['nav-icon']} />
                </button>
              );
            })}
          </div>

          <div className={styles['nav-export']}>
            <button
              type='button'
              className={`${styles['nav-btn']}${exportOpen ? ` ${styles.selected}` : ''}`}
              onClick={toggleExportOpen}
              data-tooltip='EXPORT [E]'
              aria-label='EXPORT [E]'
              aria-pressed={exportOpen}
            >
              <Download size={24} strokeWidth={2} aria-hidden='true' className={styles['nav-icon']} />
            </button>
          </div>
        </nav>

        <main className={currentPage === PAGE.IMPORT ? importStudioStyles['layout-3col'] : ''}>
          {currentPage === PAGE.IMPORT ? (
            <ImportStudio />
          ) : (
            <>
              <Aside side='left'>
                <AsideRouter />
              </Aside>
              <div className={styles['flex-v']}>
                <div className={zoomStyles.wrap}>
                  <PopupMessage />
                  {splitView ? (
                    <div className={`${zoomStyles.split} ${splitDirection === 'horizontal' ? zoomStyles['split-horizontal'] : zoomStyles['split-vertical']}`}>
                      <div className={zoomStyles.pane}>
                        <span className={zoomStyles.badge}>
                          {splitFirstView === 'original' ? 'ORIGINAL' : 'POST-PROCESSING'}
                        </span>
                        <ZoomableDiv
                          content={
                            splitFirstView === 'original' ? (
                              <OriginalMediaPreview />
                            ) : (
                              <PostProcessShader />
                            )
                          }
                        />
                      </div>
                      <div className={zoomStyles.divider} />
                      <div className={zoomStyles.pane}>
                        <span className={zoomStyles.badge}>DITHERED</span>
                        <ZoomableDiv content={<ImageShader sourceImg={sourceImg} />} />
                      </div>
                    </div>
                  ) : (
                    <ZoomableDiv content={<ImageShader sourceImg={sourceImg} />} />
                  )}
                  {(viewerLoading || renderProcessing) && !webcamActive && (
                    <div className={zoomStyles['loading-overlay']} role='status' aria-live='polite' aria-label='Loading media'>
                      <WaveGridSpinner />
                    </div>
                  )}
                  {!sourceImg && !webcamActive && (
                    <div className={zoomStyles['no-media-overlay']} role='alert'>
                      <div className={zoomStyles['no-media-card']}>
                        <p className={zoomStyles['no-media-title']}>NO MEDIA LOADED</p>
                        <p className={zoomStyles['no-media-desc']}>
                          No active media or configuration was found. Import an image or choose a template to begin editing.
                        </p>
                        <button
                          type='button'
                          className={`${controlStyles.btn} ${zoomStyles['no-media-btn']}`}
                          onClick={() => setPage(PAGE.IMPORT)}
                        >
                          <FolderOpen size={14} strokeWidth={2} />
                          <span>GO TO IMPORT</span>
                        </button>
                      </div>
                    </div>
                  )}
                </div>
                <GifTimeline />
                <CameraControlsBar />
                <Footer />
              </div>
            </>
          )}
          {exportOpen && (
            <Aside side='right'>
              <Suspense fallback={null}>
                <ExportPage />
              </Suspense>
            </Aside>
          )}
        </main>
      </div>

      {modalType === 'support' && (
        <div className={styles['modal-backdrop']} onClick={() => setModalType(null)}>
          <section
            className={styles.modal}
            role='dialog'
            aria-modal='true'
            aria-labelledby='header-modal-title'
            onClick={(event) => event.stopPropagation()}
          >
            <div className={styles['modal-top']}>
              <h2 id='header-modal-title'>SUPPORT</h2>
              <button type='button' className={styles['modal-close']} onClick={() => setModalType(null)}>
                CLOSE
              </button>
            </div>
            <div className={styles['support-block']}>
              <p className={styles['setting-label']}>SUPPORT DITHER-DOT</p>
              <p>
                Support link: <a href='https://ko-fi.com/xbvuno' target='_blank' rel='noreferrer'>ko-fi.com/xbvuno</a>
              </p>
              <p>
                The watermark can be disabled for free. If you want, you can also support directly via Ko-fi.
              </p>
            </div>

            <div className={styles.setting}>
              <span className={styles['setting-label']}>WATERMARK</span>
              <div className={styles['toggle-group']}>
                <button
                  type='button'
                  className={styles.toggle}
                  aria-pressed={watermarkEnabled}
                  onClick={() => setWatermarkEnabled(true)}
                >
                  ON
                </button>
                <button
                  type='button'
                  className={styles.toggle}
                  aria-pressed={!watermarkEnabled}
                  onClick={() => setWatermarkEnabled(false)}
                >
                  OFF
                </button>
              </div>
            </div>
          </section>
        </div>
      )}
    </>
  );
}
