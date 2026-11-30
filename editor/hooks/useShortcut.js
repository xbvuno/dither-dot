import { useEffect, useEffectEvent } from 'react';
import { shortcutManager } from '../services/shortcuts';

/**
 * Registers a keyboard / paste shortcut with the shortcut manager.
 *
 * @param {string} scope   SCOPE.* (see services/shortcuts.js)
 * @param {string|string[]} combo  'mod+c', 'space', 'escape', 'paste', ...
 * @param {(event) => (boolean|void)} handler  return false to pass the event on
 * @param {object} [options]
 * @param {boolean} [options.enabled=true]
 * @param {'keydown'|'keyup'} [options.event='keydown']
 * @param {boolean} [options.requireActive]   only when the scope is the active area
 * @param {number}  [options.priority]        added to the scope rank
 * @param {boolean} [options.anyModifiers]    ignore unlisted Ctrl / Cmd / Alt
 * @param {boolean} [options.allowInInputs]   also fire from text fields
 * @param {boolean} [options.ignoreModal]     also fire while a layer is open
 * @param {boolean} [options.preventDefault=true]
 */
export default function useShortcut(scope, combo, handler, options = {}) {
  const {
    enabled = true,
    event,
    requireActive,
    priority,
    anyModifiers,
    allowInInputs,
    ignoreModal,
    preventDefault,
  } = options;
  const comboKey = Array.isArray(combo) ? combo.join('|') : combo;
  const onEvent = useEffectEvent((e) => handler(e));

  useEffect(() => {
    if (!enabled) return undefined;
    return shortcutManager.register(scope, comboKey.split('|'), (e) => onEvent(e), {
      event,
      requireActive,
      priority,
      anyModifiers,
      allowInInputs,
      ignoreModal,
      preventDefault,
    });
  }, [scope, comboKey, enabled, event, requireActive, priority, anyModifiers, allowInInputs, ignoreModal, preventDefault]);
}

/**
 * Opens a capturing layer while `open` is true: lower scopes are blocked and
 * Escape calls `onEscape` (when given) if this is the topmost layer.
 */
export function useShortcutLayer(open, onEscape) {
  const hasEscape = Boolean(onEscape);
  const onEsc = useEffectEvent((e) => onEscape?.(e));

  useEffect(() => {
    if (!open) return undefined;
    return shortcutManager.pushLayer(hasEscape ? (e) => onEsc(e) : null);
  }, [open, hasEscape]);
}

/** Marks `ref.current` as the area of `scope`: pointer or focus inside makes it the focused area. */
export function useShortcutArea(scope, ref, enabled = true) {
  useEffect(() => {
    if (!enabled) return undefined;
    return shortcutManager.registerArea(scope, () => ref.current);
  }, [scope, ref, enabled]);
}
