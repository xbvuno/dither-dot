/**
 * templateService: keeps the LAST USED template in sync with the editor.
 *
 * templateStore holds the templates and the pure actions (applyTemplate...);
 * this service owns the workflow that watches the look-defining stores and
 * records the current look as LAST USED:
 *
 * - Only changes to fields that end up in a template count (see
 *   buildCurrentTemplate); generation flags, UI prefs etc. are ignored.
 * - Nothing is recorded while a template is being applied, while a palette
 *   is being auto-extracted, or on the import page.
 * - The selection flips to LAST USED at once; the snapshot is rebuilt and
 *   persisted once edits settle (debounced), and flushed on pagehide.
 * - Applying a template drops a pending (now stale) snapshot.
 *
 * start() / stop() are idempotent; start() also runs the startup init of
 * templateStore (every session starts from DEFAULT).
 */
import useTemplateStore, {
  buildCurrentTemplate,
  getTemplateApplyCount,
  initTemplateStoreOnStartup,
  isApplyingTemplate,
} from '../stores/data/templateStore';
import usePaletteStore from '../stores/data/paletteStore';
import useDitherStore from '../stores/engine/ditherStore';
import useParamsStore from '../stores/data/paramsStore';
import usePinnedStore from '../stores/ui/pinnedStore';
import usePageStore, { PAGE } from '../stores/ui/pageStore';

export const LAST_USED_DEBOUNCE_MS = 250;

// Only these fields end up in a template (see buildCurrentTemplate).
const TEMPLATE_PARAM_KEYS = [
  'gamma', 'blacks', 'whites', 'contrast', 'saturation', 'hue',
  'noiseEnabled', 'noiseCoverage', 'noiseIntensity', 'noiseSaturation',
  'blurEnabled', 'blurStrength', 'edgeStrength', 'passes',
];
const TEMPLATE_DITHER_KEYS = ['enabled', 'method', 'amount', 'matrixScale', 'seed'];
const TEMPLATE_PALETTE_KEYS = ['colors', 'method', 'colorCount', 'selectedLibraryPaletteId', 'name'];
const TEMPLATE_PINNED_KEYS = ['pinnedIds'];

/** Pending debounced snapshot, and the applyTemplate count it was scheduled under. */
let lastUsedTimer = null;
let scheduledApplyCount = 0;
/** Teardown functions while started; null when stopped. */
let teardowns = null;

function cancelPendingUpdate() {
  if (lastUsedTimer !== null) {
    clearTimeout(lastUsedTimer);
    lastUsedTimer = null;
  }
}

function canRecordLastUsed() {
  return !isApplyingTemplate() && usePageStore.getState().currentPage !== PAGE.IMPORT;
}

function flushLastUsedUpdate() {
  lastUsedTimer = null;
  // A template was applied since this update was scheduled: it is stale.
  if (scheduledApplyCount !== getTemplateApplyCount()) return;
  if (!canRecordLastUsed()) return;
  useTemplateStore.setState({ currentTemplate: buildCurrentTemplate() });
}

function onTemplateFieldChanged() {
  if (!canRecordLastUsed()) return;
  if (usePaletteStore.getState().isAutoExtracting) return;

  // The selection flips to LAST USED right away (cheap, only once); the
  // snapshot itself is rebuilt and persisted once the edits settle.
  if (useTemplateStore.getState().selectedTemplateId !== 'current') {
    useTemplateStore.setState({ selectedTemplateId: 'current' });
  }
  cancelPendingUpdate();
  scheduledApplyCount = getTemplateApplyCount();
  lastUsedTimer = setTimeout(flushLastUsedUpdate, LAST_USED_DEBOUNCE_MS);
}

function watchTemplateFields(store, keys) {
  return store.subscribe((state, prev) => {
    if (keys.some((key) => state[key] !== prev?.[key])) onTemplateFieldChanged();
  });
}

// Don't lose the last edits when the tab is closed inside the debounce window.
function onPageHide() {
  if (lastUsedTimer !== null) {
    clearTimeout(lastUsedTimer);
    flushLastUsedUpdate();
  }
}

/** Initializes the template state and starts LAST USED tracking. Idempotent. */
export function start() {
  if (teardowns) return;
  initTemplateStoreOnStartup();
  teardowns = [
    watchTemplateFields(useParamsStore, TEMPLATE_PARAM_KEYS),
    watchTemplateFields(useDitherStore, TEMPLATE_DITHER_KEYS),
    watchTemplateFields(usePaletteStore, TEMPLATE_PALETTE_KEYS),
    watchTemplateFields(usePinnedStore, TEMPLATE_PINNED_KEYS),
  ];
  if (typeof window !== 'undefined') {
    window.addEventListener('pagehide', onPageHide);
    teardowns.push(() => window.removeEventListener('pagehide', onPageHide));
  }
}

/** Stops tracking and drops any pending snapshot. Idempotent. */
export function stop() {
  if (!teardowns) return;
  teardowns.forEach((teardown) => teardown());
  teardowns = null;
  cancelPendingUpdate();
}

/** Writes a pending LAST USED snapshot now (e.g. before leaving). */
export function flushPendingLastUsed() {
  onPageHide();
}
