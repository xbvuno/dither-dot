import Toggle from "../ui/Toggle";
import ControlSection, { ControlLabel, ControlRow } from "../ui/ControlSection";
import ParamSlider from "./ParamSlider";
import useParamsStore, { BLUR_CONTROLS } from "../../stores/data/paramsStore";

const BLUR_ENTRIES = Object.entries(BLUR_CONTROLS);

export default function BlurControls({ showLabel = true }) {
  const blurEnabled = useParamsStore((s) => s.blurEnabled);
  const setBlurEnabled = useParamsStore((s) => s.setBlurEnabled);

  return (
    <ControlSection label={showLabel ? "BLUR" : undefined}>
      <ControlRow>
        <ControlLabel>ENABLED</ControlLabel>
        <Toggle
          value={blurEnabled}
          onChange={setBlurEnabled}
          ariaLabel="Blur enabled"
        />
      </ControlRow>

      {BLUR_ENTRIES.map(([key, cfg]) => (
        <ParamSlider
          key={key}
          controlKey={key}
          config={cfg}
          pinCategory="blur"
          disabled={!blurEnabled}
        />
      ))}
    </ControlSection>
  );
}
