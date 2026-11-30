import Toggle from "../ui/Toggle";
import ControlSection, { ControlLabel, ControlRow } from "../ui/ControlSection";
import ParamSlider from "./ParamSlider";
import { paramPinIds } from "./sliderBindings";
import useParamsStore from "../../stores/data/paramsStore";

const NOISE_PIN_IDS = paramPinIds('noise');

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

      {NOISE_PIN_IDS.map((pinId) => (
        <ParamSlider key={pinId} pinId={pinId} />
      ))}
    </ControlSection>
  );
}
