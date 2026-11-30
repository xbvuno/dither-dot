import ControlSection from "../ui/ControlSection";
import ParamSlider from "./ParamSlider";
import { COLOR_CONTROLS } from "../../stores/data/paramsStore";

const COLOR_ENTRIES = Object.entries(COLOR_CONTROLS);

export default function ColorControls({ showLabel = true }) {
  return (
    <ControlSection label={showLabel ? "COLORS" : undefined}>
      {COLOR_ENTRIES.map(([key, cfg]) => (
        <ParamSlider
          key={key}
          controlKey={key}
          config={cfg}
          pinCategory="colors"
          label={key.toUpperCase()}
        />
      ))}
    </ControlSection>
  );
}
