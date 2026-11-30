import ControlSection from "../ui/ControlSection";
import ParamSlider from "./ParamSlider";
import { paramPinIds } from "./sliderBindings";

const COLOR_PIN_IDS = paramPinIds('colors');

export default function ColorControls({ showLabel = true }) {
  return (
    <ControlSection label={showLabel ? "COLORS" : undefined}>
      {COLOR_PIN_IDS.map((pinId) => (
        <ParamSlider key={pinId} pinId={pinId} />
      ))}
    </ControlSection>
  );
}
