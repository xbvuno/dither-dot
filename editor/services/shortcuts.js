/**
 * Shortcut manager: the single owner of window keydown / keyup / paste.
 *
 * Components never listen to the keyboard directly; they register bindings
 * (see hooks/useShortcut.js) and this module decides which one runs.
 *
 * Resolution, in order:
 *  1. Open layers (modal, dialog, context menu) capture everything. Only the
 *     topmost layer sees the event: Escape calls its onEscape, every other
 *     shortcut is blocked. Bindings with `ignoreModal` (key releases) still run.
 *  2. Events from text fields (input, textarea, select, contenteditable) are
 *     ignored, except Escape for the layers above and bindings that opt in
 *     with `allowInInputs`.
 *  3. Matching bindings are ordered by rank: scope rank, plus FOCUS_BONUS when
 *     the pointer or focus is inside an area element of that scope, plus the
 *     binding's own `priority`. Ties: the most recently registered first.
 *     A binding with `requireActive` only runs when its scope is the active
 *     area (the highest-ranked scope that currently has bindings or areas).
 *  4. Candidates run in order until one handles the event. A handler returning
 *     `false` passes; anything else handles it (and preventDefault is called
 *     unless the binding sets `preventDefault: false`).
 */

export const SCOPE = Object.freeze({
  MODAL: 'modal',
  IMPORT: 'import',
  CAMERA: 'camera',
  TIMELINE: 'timeline',
  GLOBAL: 'global',
});

export const SCOPE_RANK = Object.freeze({
  [SCOPE.IMPORT]: 300,
  [SCOPE.CAMERA]: 200,
  [SCOPE.TIMELINE]: 100,
  [SCOPE.GLOBAL]: 0,
});

/** Added to a scope's rank while the pointer or focus is inside one of its areas. */
export const FOCUS_BONUS = 1000;

/** A binding priority that outranks any focused area. */
export const PRIORITY_OVER_FOCUS = 2 * FOCUS_BONUS;

const KEY_ALIASES = {
  ' ': 'space',
  spacebar: 'space',
  esc: 'escape',
  del: 'delete',
  left: 'arrowleft',
  right: 'arrowright',
  up: 'arrowup',
  down: 'arrowdown',
};

const normalizeKey = (key) => {
  const lower = String(key ?? '').toLowerCase();
  return KEY_ALIASES[lower] ?? lower;
};

/**
 * Parses 'mod+shift+a', 'space', 'escape', 'paste'.
 * `mod` is Ctrl or Cmd; `ctrl`, `meta`, `alt`, `shift` are exact modifiers.
 */
export function parseCombo(combo) {
  const parts = String(combo).toLowerCase().split('+').map((p) => p.trim()).filter(Boolean);
  const parsed = { key: '', mod: false, ctrl: false, meta: false, alt: false, shift: false };
  for (const part of parts) {
    if (part === 'mod' || part === 'cmdorctrl') parsed.mod = true;
    else if (part === 'ctrl' || part === 'control') parsed.ctrl = true;
    else if (part === 'meta' || part === 'cmd') parsed.meta = true;
    else if (part === 'alt' || part === 'option') parsed.alt = true;
    else if (part === 'shift') parsed.shift = true;
    else parsed.key = normalizeKey(part);
  }
  // '+' alone as a key.
  if (!parsed.key && String(combo).endsWith('+')) parsed.key = '+';
  return parsed;
}

/** The normalized key of a KeyboardEvent ('space', 'a', 'arrowleft', ...). */
export function eventKey(event) {
  if (event.code === 'Space') return 'space';
  return normalizeKey(event.key);
}

/**
 * Whether a keyboard event matches a parsed combo.
 * Listed modifiers are required. Unlisted Ctrl / Cmd / Alt must be up unless
 * `anyModifiers` is set; Shift is ignored unless listed.
 */
export function matchesCombo(parsed, event, anyModifiers = false) {
  if (eventKey(event) !== parsed.key) return false;

  const ctrl = Boolean(event.ctrlKey);
  const meta = Boolean(event.metaKey);
  const alt = Boolean(event.altKey);
  const shift = Boolean(event.shiftKey);

  if (parsed.mod && !(ctrl || meta)) return false;
  if (parsed.ctrl && !ctrl) return false;
  if (parsed.meta && !meta) return false;
  if (parsed.alt && !alt) return false;
  if (parsed.shift && !shift) return false;
  if (anyModifiers) return true;

  const ctrlAllowed = parsed.mod || parsed.ctrl;
  const metaAllowed = parsed.mod || parsed.meta;
  if (ctrl && !ctrlAllowed) return false;
  if (meta && !metaAllowed) return false;
  if (alt && !parsed.alt) return false;
  return true;
}

/** Text fields own their keystrokes. */
export function isEditableTarget(target) {
  if (!target) return false;
  if (target.isContentEditable) return true;
  const tag = typeof target.tagName === 'string' ? target.tagName.toUpperCase() : '';
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
}

const rankOf = (binding, focusedScopes) => (
  (SCOPE_RANK[binding.scope] ?? 0)
  + (focusedScopes.has(binding.scope) ? FOCUS_BONUS : 0)
  + (binding.options.priority || 0)
);

/**
 * The active area: the highest-ranked non-global scope that currently has
 * bindings or area elements. Null when only global bindings exist.
 */
export function activeArea({ bindings, areaScopes = [], focusedScopes = new Set() }) {
  const scopes = new Set(areaScopes);
  for (const b of bindings) scopes.add(b.scope);
  scopes.delete(SCOPE.GLOBAL);
  scopes.delete(SCOPE.MODAL);

  let best = null;
  let bestRank = -Infinity;
  for (const scope of scopes) {
    const rank = (SCOPE_RANK[scope] ?? 0) + (focusedScopes.has(scope) ? FOCUS_BONUS : 0);
    if (rank > bestRank) {
      best = scope;
      bestRank = rank;
    }
  }
  return best;
}

/**
 * Pure resolver.
 *
 * @param {object} input
 * @param {'keydown'|'keyup'|'paste'} input.type
 * @param {object} input.event        KeyboardEvent / ClipboardEvent-like object
 * @param {Array}  input.bindings     { id, seq, scope, combo (parsed), type, options }
 * @param {Array}  input.layers       { id, seq, onEscape } in any order
 * @param {Array}  [input.areaScopes] scopes that have area elements mounted
 * @param {Set}    [input.focusedScopes] scopes whose area holds pointer / focus
 * @returns {{ kind: 'layer', layer } | { kind: 'blocked' } | { kind: 'bindings', bindings: Array }}
 */
export function resolveShortcut({ type, event, bindings, layers = [], areaScopes = [], focusedScopes = new Set() }) {
  const isEscape = type === 'keydown' && eventKey(event) === 'escape';
  const editable = isEditableTarget(event.target);

  const typed = bindings.filter((b) => b.type === type);
  const matches = (b) => (type === 'paste' ? true : matchesCombo(b.combo, event, b.options.anyModifiers));

  if (layers.length > 0) {
    const top = layers.reduce((a, b) => (b.seq > a.seq ? b : a));
    if (isEscape && top.onEscape) return { kind: 'layer', layer: top };
    const passing = typed.filter((b) => b.options.ignoreModal && matches(b) && (!editable || b.options.allowInInputs));
    if (passing.length === 0) return { kind: 'blocked' };
    return { kind: 'bindings', bindings: sortByRank(passing, focusedScopes) };
  }

  const candidates = typed.filter((b) => {
    if (b.scope === SCOPE.MODAL) return false;
    if (editable && !b.options.allowInInputs) return false;
    return matches(b);
  });

  const active = activeArea({ bindings, areaScopes, focusedScopes });
  const allowed = candidates.filter((b) => !b.options.requireActive || b.scope === active);

  return { kind: 'bindings', bindings: sortByRank(allowed, focusedScopes) };
}

function sortByRank(list, focusedScopes) {
  return [...list].sort((a, b) => {
    const diff = rankOf(b, focusedScopes) - rankOf(a, focusedScopes);
    return diff !== 0 ? diff : b.seq - a.seq;
  });
}

/**
 * Runs the resolution for one event. Returns the id of what handled it
 * ('layer:<id>' or the binding id), or null.
 */
export function dispatchShortcut(input) {
  const { event } = input;
  const result = resolveShortcut(input);

  if (result.kind === 'layer') {
    event.preventDefault?.();
    result.layer.onEscape(event);
    return `layer:${result.layer.id}`;
  }
  if (result.kind === 'blocked') return null;

  for (const binding of result.bindings) {
    const outcome = binding.handler(event);
    if (outcome === false) continue;
    if (binding.options.preventDefault !== false) event.preventDefault?.();
    return binding.id;
  }
  return null;
}

/* ---------------------------------- */
/* MANAGER                            */
/* ---------------------------------- */

const EVENT_TYPES = ['keydown', 'keyup', 'paste'];

export function createShortcutManager(target = typeof window !== 'undefined' ? window : null) {
  const bindings = new Map();
  const layers = new Map();
  const areas = new Map();
  let seq = 0;
  let lastPointerTarget = null;
  let attached = false;

  const containsEl = (el, node) => Boolean(el && node && typeof el.contains === 'function' && el.contains(node));

  const focusedScopes = (event) => {
    const focused = new Set();
    const activeEl = typeof document !== 'undefined' ? document.activeElement : null;
    for (const { scope, getElement } of areas.values()) {
      const el = getElement();
      if (containsEl(el, event?.target) || containsEl(el, activeEl) || containsEl(el, lastPointerTarget)) {
        focused.add(scope);
      }
    }
    return focused;
  };

  const handleEvent = (event) => {
    dispatchShortcut({
      type: event.type,
      event,
      bindings: [...bindings.values()],
      layers: [...layers.values()],
      areaScopes: [...areas.values()].map((a) => a.scope),
      focusedScopes: focusedScopes(event),
    });
  };

  const onPointerOver = (event) => { lastPointerTarget = event.target; };
  const onPointerLeaveWindow = (event) => { if (!event.relatedTarget) lastPointerTarget = null; };

  const sync = () => {
    if (!target) return;
    const needed = bindings.size + layers.size > 0;
    if (needed && !attached) {
      EVENT_TYPES.forEach((type) => target.addEventListener(type, handleEvent));
      target.addEventListener('pointerover', onPointerOver, { passive: true });
      target.addEventListener('pointerout', onPointerLeaveWindow, { passive: true });
      attached = true;
    } else if (!needed && attached) {
      EVENT_TYPES.forEach((type) => target.removeEventListener(type, handleEvent));
      target.removeEventListener('pointerover', onPointerOver);
      target.removeEventListener('pointerout', onPointerLeaveWindow);
      attached = false;
      lastPointerTarget = null;
    }
  };

  return {
    /** Registers a binding; returns its unregister function. */
    register(scope, combo, handler, options = {}) {
      const combos = Array.isArray(combo) ? combo : [combo];
      const ids = combos.map((c) => {
        const isPaste = String(c).toLowerCase() === 'paste';
        const id = `b${++seq}`;
        bindings.set(id, {
          id,
          seq,
          scope,
          combo: parseCombo(c),
          type: isPaste ? 'paste' : (options.event || 'keydown'),
          handler,
          options,
        });
        return id;
      });
      sync();
      return () => {
        ids.forEach((id) => bindings.delete(id));
        sync();
      };
    },

    /** Opens a capturing layer (modal, dialog, menu); returns its close function. */
    pushLayer(onEscape) {
      const id = `l${++seq}`;
      layers.set(id, { id, seq, onEscape: onEscape || null });
      sync();
      return () => {
        layers.delete(id);
        sync();
      };
    },

    /** Marks an element as the area of a scope (pointer / focus inside = focused). */
    registerArea(scope, getElement) {
      const id = `a${++seq}`;
      areas.set(id, { scope, getElement });
      return () => areas.delete(id);
    },

    /** For tests and debugging. */
    dispatch: handleEvent,
    get size() {
      return { bindings: bindings.size, layers: layers.size, areas: areas.size, attached };
    },
  };
}

export const shortcutManager = createShortcutManager();
