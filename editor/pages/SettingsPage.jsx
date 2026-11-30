import React from 'react';
import { Heart, Cat, Trash2 } from 'lucide-react';
import MacroSection from '../components/ui/MacroSection';
import ToggleGroup from '../components/ui/ToggleGroup';
import Button from '../components/ui/Button';
import ControlSection, { ControlGroup, ControlLabel, ControlRow } from '../components/ui/ControlSection';
import useAccordion from '../hooks/useAccordion';
import useParamsStore from '../stores/data/paramsStore';
import useViewStore from '../stores/ui/viewStore';
import useWatermarkStore from '../stores/media/watermarkStore';

export default function SettingsPage() {
  const [openSections, toggleSection] = useAccordion('dither-dot:open-sections-settings', {
    settings: true,
    splitView: true,
    storage: false,
    about: true,
  });

  const showPipeline = useParamsStore((s) => s.pipelineVisible);
  const setShowPipeline = useParamsStore((s) => s.setPipelineVisible);
  const forceCpu = useParamsStore((s) => s.forceCpu);
  const setForceCpu = useParamsStore((s) => s.setForceCpu);
  const excludeAlpha = useParamsStore((s) => s.excludeAlpha);
  const setExcludeAlpha = useParamsStore((s) => s.setExcludeAlpha);
  const watermarkEnabled = useWatermarkStore((s) => s.enabled);
  const setWatermarkEnabled = useWatermarkStore((s) => s.setEnabled);
  const splitView = useViewStore((s) => s.splitView);
  const setSplitView = useViewStore((s) => s.setSplitView);
  const splitDirection = useViewStore((s) => s.splitDirection || 'vertical');
  const setSplitDirection = useViewStore((s) => s.setSplitDirection);
  const splitFirstView = useViewStore((s) => s.splitFirstView || 'post_process');
  const setSplitFirstView = useViewStore((s) => s.setSplitFirstView);
  const previewScrollbars = useViewStore((s) => s.previewScrollbars ?? true);
  const setPreviewScrollbars = useViewStore((s) => s.setPreviewScrollbars);

  const handleClearCache = () => {
    if (window.confirm('Reset all saved settings and reload DITHER-DOT?')) {
      try {
        localStorage.clear();
        sessionStorage.clear();
      } catch {
        // ignore
      }
      window.location.reload();
    }
  };

  return (
    <div>
      {/* 1. CORE SETTINGS (From original Import section) */}
      <MacroSection
        title="SETTINGS"
        collapsible
        isOpen={openSections.settings}
        onToggle={() => toggleSection('settings')}
      >
        <ControlSection className="pipeline-section">
          <ControlRow>
            <ControlLabel>PIPELINE</ControlLabel>
            <ToggleGroup
              options={[
                { value: true, label: 'SHOW' },
                { value: false, label: 'HIDE' },
              ]}
              value={showPipeline}
              onChange={setShowPipeline}
              ariaLabel="Pipeline visibility"
            />
          </ControlRow>
        </ControlSection>

        <ControlSection className="preview-scrollbars-section">
          <ControlRow>
            <ControlLabel>PREVIEW SCROLLBARS</ControlLabel>
            <ToggleGroup
              options={[
                { value: true, label: 'SHOW' },
                { value: false, label: 'HIDE' },
              ]}
              value={previewScrollbars}
              onChange={setPreviewScrollbars}
              ariaLabel="Preview scrollbars visibility"
            />
          </ControlRow>
        </ControlSection>

        <ControlSection className="force-cpu-section">
          <ControlRow>
            <ControlLabel>FORCE CPU</ControlLabel>
            <ToggleGroup
              options={[
                { value: true, label: 'ON' },
                { value: false, label: 'OFF' },
              ]}
              value={forceCpu}
              onChange={setForceCpu}
              ariaLabel="Force CPU execution"
            />
          </ControlRow>
        </ControlSection>

        <ControlSection className="exclude-alpha-section">
          <ControlRow>
            <ControlLabel>EXCLUDE ALPHA</ControlLabel>
            <ToggleGroup
              options={[
                { value: true, label: 'ON' },
                { value: false, label: 'OFF' },
              ]}
              value={excludeAlpha}
              onChange={setExcludeAlpha}
              ariaLabel="Exclude alpha transparency"
            />
          </ControlRow>
        </ControlSection>

        <ControlSection className="watermark-section">
          <ControlRow>
            <ControlLabel>WATERMARK</ControlLabel>
            <ToggleGroup
              options={[
                { value: true, label: 'ON' },
                { value: false, label: 'OFF' },
              ]}
              value={watermarkEnabled}
              onChange={setWatermarkEnabled}
              ariaLabel="Watermark display"
            />
          </ControlRow>
        </ControlSection>
      </MacroSection>

      {/* 2. SPLIT VIEW SETTINGS */}
      <MacroSection
        title="SPLIT VIEW"
        collapsible
        isOpen={openSections.splitView}
        onToggle={() => toggleSection('splitView')}
      >
        <ControlSection className="split-view-enabled-section">
          <ControlRow>
            <ControlLabel>ENABLED</ControlLabel>
            <ToggleGroup
              options={[
                { value: true, label: 'ON' },
                { value: false, label: 'OFF' },
              ]}
              value={splitView}
              onChange={setSplitView}
              ariaLabel="Split view enabled"
            />
          </ControlRow>
        </ControlSection>

        <ControlSection className="split-view-direction-section">
          <ControlRow>
            <ControlLabel>DIRECTION</ControlLabel>
            <ToggleGroup
              options={[
                { value: 'vertical', label: 'VERT.' },
                { value: 'horizontal', label: 'HORIZ.' },
              ]}
              value={splitDirection}
              onChange={setSplitDirection}
              disabled={!splitView}
              ariaLabel="Split view direction"
            />
          </ControlRow>
        </ControlSection>

        <ControlSection className="split-view-first-view-section">
          <ControlRow>
            <ControlLabel>FIRST VIEW</ControlLabel>
            <ToggleGroup
              options={[
                { value: 'original', label: 'ORIGINAL' },
                { value: 'post_process', label: 'POST P.' },
              ]}
              value={splitFirstView}
              onChange={setSplitFirstView}
              disabled={!splitView}
              ariaLabel="Split view first pane source"
            />
          </ControlRow>
        </ControlSection>
      </MacroSection>

      {/* 3. STORAGE & PREFERENCES */}
      <MacroSection
        title="STORAGE"
        collapsible
        isOpen={openSections.storage}
        onToggle={() => toggleSection('storage')}
      >
        <ControlSection>
          <ControlLabel>
            CLEAR LOCAL WORKSPACE STORAGE, CUSTOM PALETTES, AND TEMPLATE HISTORY TO RESET TO FACTORY STATE.
          </ControlLabel>

          <ControlRow>
            <Button
              variant="danger"
              hasIcon
              onClick={handleClearCache}
            >
              <Trash2 size={13} />
              RESET PREFERENCES
            </Button>
          </ControlRow>
        </ControlSection>
      </MacroSection>

      {/* 3. ABOUT & SUPPORT */}
      <MacroSection
        title="ABOUT"
        collapsible
        isOpen={openSections.about}
        onToggle={() => toggleSection('about')}
      >
        <ControlSection>
          <div>
            <ControlLabel>
              DITHER-DOT v{typeof __APP_VERSION__ !== 'undefined' ? __APP_VERSION__ : '1.4.4'}
            </ControlLabel>
            <p style={{ margin: '0.35rem 0 0 0', lineHeight: 1.4, fontSize: '0.875rem', letterSpacing: '0.08em', color: 'var(--color-text-subtle)' }}>
              A FAST, OPEN-SOURCE BROWSER DITHERING STUDIO FOR IMAGES AND GIFS — RUNNING ENTIRELY IN YOUR BROWSER WITH CLIENT-SIDE WEBGL SHADERS AND WEBASSEMBLY. 10+ ALGORITHMS, PALETTES &amp; WEBCAM SUPPORT.
            </p>
          </div>

          <ControlGroup>
            <Button
              href="https://ko-fi.com/xbvuno"
              target="_blank"
              rel="noopener noreferrer"
              hasIcon
              style={{ textDecoration: 'none' }}
            >
              <Heart size={13} />
              SUPPORT ON KO-FI
            </Button>

            <Button
              href="https://github.com/xbvuno/dither-dot"
              target="_blank"
              rel="noopener noreferrer"
              hasIcon
              style={{ textDecoration: 'none' }}
            >
              <Cat size={13} />
              SOURCE CODE (GITHUB)
            </Button>
          </ControlGroup>
        </ControlSection>
      </MacroSection>
    </div>
  );
}
