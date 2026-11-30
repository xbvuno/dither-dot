import SliderBundle from "../ui/SliderBundle";
import useParamsStore from "../../stores/data/paramsStore";
import { capitalize, formatParamLabel } from "../../utils/paramFormat";

/**
 * ParamSlider
 * Connected SliderBundle for a paramsStore control entry.
 */
export default function ParamSlider({
  controlKey,
  config,
  pinCategory,
  label,
  disabled = false,
}) {
  const value = useParamsStore((s) => s[controlKey]);
  const setter = useParamsStore((s) => s['set' + capitalize(controlKey)]);

  return (
    <SliderBundle
      label={label ?? formatParamLabel(controlKey)}
      min={config.min}
      max={config.max}
      step={config.step}
      defaultValue={config.default}
      value={value}
      onChange={setter}
      tooltip={config.description}
      disabled={disabled}
      pinId={`adjustments:${pinCategory}:${controlKey}`}
    />
  );
}
