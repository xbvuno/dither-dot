import Toggle from "../ui/Toggle";
import ControlSection, { ControlLabel, ControlRow } from "../ui/ControlSection";
import ParamSlider from "./ParamSlider";
import { formatParamLabel } from "../../utils/paramFormat";
import useParamsStore, { NOISE_CONTROLS } from "../../stores/data/paramsStore";

const NOISE_ENTRIES = Object.entries(NOISE_CONTROLS);

export default function NoiseControls({ showLabel = true }) {
  const noiseEnabled = useParamsStore((s) => s.noiseEnabled);
  const setNoiseEnabled = useParamsStore((s) => s.setNoiseEnabled);

  return (
    <ControlSection label={showLabel ? "NOISE" : undefined}>
      <ControlRow>
        <ControlLabel>ENABLED</ControlLabel>
        <Toggle
          value={noiseEnabled}
          onChange={setNoiseEnabled}
          ariaLabel="Noise enabled"
        />
      </ControlRow>

      {NOISE_ENTRIES.map(([key, cfg]) => (
        <ParamSlider
          key={key}
          controlKey={key}
          config={cfg}
          pinCategory="noise"
          label={formatParamLabel(key, 'noise')}
          disabled={!noiseEnabled}
        />
      ))}
    </ControlSection>
  );
}
