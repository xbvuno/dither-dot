import Toggle from "../ui/Toggle";
import ControlSection, { ControlLabel, ControlRow } from "../ui/ControlSection";
import useParamsStore from "../../stores/data/paramsStore";
import useViewStore from "../../stores/ui/viewStore";
import useWatermarkStore from "../../stores/media/watermarkStore";

/**
 * CoreSettingsToggles
 * Shared settings toggles used across SettingsPage and ImportPage.
 */
export default function CoreSettingsToggles({ showScrollbars = false }) {
  const showPipeline = useParamsStore((s) => s.pipelineVisible);
  const setShowPipeline = useParamsStore((s) => s.setPipelineVisible);
  const forceCpu = useParamsStore((s) => s.forceCpu);
  const setForceCpu = useParamsStore((s) => s.setForceCpu);
  const excludeAlpha = useParamsStore((s) => s.excludeAlpha);
  const setExcludeAlpha = useParamsStore((s) => s.setExcludeAlpha);
  const watermarkEnabled = useWatermarkStore((s) => s.enabled);
  const setWatermarkEnabled = useWatermarkStore((s) => s.setEnabled);
  const previewScrollbars = useViewStore((s) => s.previewScrollbars ?? true);
  const setPreviewScrollbars = useViewStore((s) => s.setPreviewScrollbars);

  return (
    <>
      <ControlSection className="pipeline-section">
        <ControlRow>
          <ControlLabel>PIPELINE</ControlLabel>
          <Toggle
            onLabel="SHOW"
            offLabel="HIDE"
            value={showPipeline}
            onChange={setShowPipeline}
            ariaLabel="Pipeline visibility"
          />
        </ControlRow>
      </ControlSection>

      {showScrollbars && (
        <ControlSection className="preview-scrollbars-section">
          <ControlRow>
            <ControlLabel>SCROLLBAR</ControlLabel>
            <Toggle
              value={previewScrollbars}
              onChange={setPreviewScrollbars}
              ariaLabel="Preview scrollbars visibility"
            />
          </ControlRow>
        </ControlSection>
      )}

      <ControlSection className="force-cpu-section">
        <ControlRow>
          <ControlLabel>FORCE CPU</ControlLabel>
          <Toggle
            value={forceCpu}
            onChange={setForceCpu}
            ariaLabel="Force CPU execution"
          />
        </ControlRow>
      </ControlSection>

      <ControlSection className="exclude-alpha-section">
        <ControlRow>
          <ControlLabel>EXCLUDE ALPHA</ControlLabel>
          <Toggle
            value={excludeAlpha}
            onChange={setExcludeAlpha}
            ariaLabel="Exclude alpha transparency"
          />
        </ControlRow>
      </ControlSection>

      <ControlSection className="watermark-section">
        <ControlRow>
          <ControlLabel>WATERMARK</ControlLabel>
          <Toggle
            value={watermarkEnabled}
            onChange={setWatermarkEnabled}
            ariaLabel="Watermark display"
          />
        </ControlRow>
      </ControlSection>
    </>
  );
}
