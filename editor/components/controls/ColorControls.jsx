import SliderBundle from "../ui/shared/SliderBundle";
import useParamsStore, { COLOR_CONTROLS } from "../../stores/data/paramsStore";
import controlStyles from "../../styles/controls.module.css";

function capitalize(str) {
    return str.charAt(0).toUpperCase() + str.slice(1);
}

const COLOR_ENTRIES = Object.entries(COLOR_CONTROLS);

function ParamSlider({ controlKey, config }) {
    const value = useParamsStore(s => s[controlKey]);
    const setter = useParamsStore(s => s["set" + capitalize(controlKey)]);

    return (
        <SliderBundle
            label={controlKey.toUpperCase()}
            min={config.min}
            max={config.max}
            step={config.step}
            defaultValue={config.default}
            value={value}
            onChange={setter}
            tooltip={config.description}
            pinId={`adjustments:colors:${controlKey}`}
        />
    );
}

export default function ColorControls({ showLabel = true }) {

    return (
        <div className={controlStyles['bv-section']}>
            {showLabel && <p className={controlStyles['bv-label']}>COLORS</p>}
            {COLOR_ENTRIES.map(([key, cfg]) => {
                return (
                    <ParamSlider
                        key={key}
                        controlKey={key}
                        config={cfg}
                    />
                );
            })}
        </div>
    );
}
