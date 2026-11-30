import SliderBundle from "../ui/SliderBundle";
import { useParamSlider } from "./sliderBindings";

/**
 * ParamSlider
 * Connected SliderBundle for a paramsStore control, identified by its pin id
 * (`adjustments:<category>:<key>`). Bounds, label and disabled state come from
 * sliderBindings, shared with the Pinned page.
 */
export default function ParamSlider({ pinId, isPinnedPage = false }) {
  return <SliderBundle {...useParamSlider(pinId)} pinId={pinId} isPinnedPage={isPinnedPage} />;
}
