import SliderBundle from "../ui/SliderBundle";
import {
  useDitherSlider,
  usePaletteSlider,
  useResizeSlider,
  useExportUpscaleSlider,
} from "./sliderBindings";
import { PIN_ID } from "../../constants/pinnedRegistry";

/*
 * Connected sliders rendered both by their source page and by the Pinned page
 * (`isPinnedPage`). Each one is bound by sliderBindings from its pin id.
 */

/** Dither amount / matrix scale / seed. */
export function DitherSlider({ pinId, isPinnedPage = false }) {
  return <SliderBundle {...useDitherSlider(pinId)} pinId={pinId} isPinnedPage={isPinnedPage} />;
}

/** Palette size. */
export function PaletteSlider({ pinId, isPinnedPage = false }) {
  return <SliderBundle {...usePaletteSlider(pinId)} pinId={pinId} isPinnedPage={isPinnedPage} />;
}

/** Aspect offset, crop sides, resize scale / width / height. */
export function ResizeSlider({ pinId, isPinnedPage = false }) {
  return <SliderBundle {...useResizeSlider(pinId)} pinId={pinId} isPinnedPage={isPinnedPage} />;
}

/** Export upscale, driven by useExportUpscale like the Export page. */
export function ExportUpscaleSlider({ isPinnedPage = false, disabled = false }) {
  const binding = useExportUpscaleSlider();
  return (
    <SliderBundle
      {...binding}
      disabled={Boolean(binding.disabled) || disabled}
      pinId={PIN_ID.EXPORT_UPSCALE}
      isPinnedPage={isPinnedPage}
    />
  );
}
