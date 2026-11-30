import Toggle from "../ui/Toggle";
import ControlSection, { ControlLabel, ControlRow } from "../ui/ControlSection";
import ParamSlider from "./ParamSlider";
import { paramPinIds } from "./sliderBindings";
import useParamsStore from "../../stores/data/paramsStore";

const BLUR_PIN_IDS = paramPinIds('blur');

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

      {BLUR_PIN_IDS.map((pinId) => (
        <ParamSlider key={pinId} pinId={pinId} />
      ))}
    </ControlSection>
  );
}
