import SliderBundle from "../ui/SliderBundle";
import ToggleGroup from "../ui/ToggleGroup";
import ControlSection, { ControlLabel, ControlRow } from "../ui/ControlSection";
import useParamsStore, { NOISE_CONTROLS } from "../../stores/data/paramsStore";

const ENABLED_OPTIONS = [
  { value: true, label: "ON" },
  { value: false, label: "OFF" },
];

function capitalize(str) {
  return str.charAt(0).toUpperCase() + str.slice(1);
}

function formatLabel(key) {
  return key.replace(/^noise/, '').replace(/([A-Z])/g, ' $1').trim().toUpperCase();
}

function NoiseSlider({ controlKey, config, disabled }) {
  const value = useParamsStore(s => s[controlKey]);
  const setter = useParamsStore(s => s["set" + capitalize(controlKey)]);

  return (
    <SliderBundle
      label={formatLabel(controlKey)}
      min={config.min}
      max={config.max}
      step={config.step}
      defaultValue={config.default}
      value={value}
      onChange={setter}
      tooltip={config.description}
      disabled={disabled}
      pinId={`adjustments:noise:${controlKey}`}
    />
  );
}

export default function NoiseControls({ showLabel = true }) {
  const noiseEnabled = useParamsStore(s => s.noiseEnabled);
  const setNoiseEnabled = useParamsStore(s => s.setNoiseEnabled);

  return (
    <ControlSection label={showLabel ? "NOISE" : undefined}>
      <ControlRow>
        <ControlLabel>ENABLED</ControlLabel>
        <ToggleGroup
          options={ENABLED_OPTIONS}
          value={noiseEnabled}
          onChange={setNoiseEnabled}
          ariaLabel="Noise enabled"
        />
      </ControlRow>

      {Object.entries(NOISE_CONTROLS).map(([key, cfg]) => (
        <NoiseSlider
          key={key}
          controlKey={key}
          config={cfg}
          disabled={!noiseEnabled}
        />
      ))}
    </ControlSection>
  );
}

