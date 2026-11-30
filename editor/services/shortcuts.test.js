import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  SCOPE,
  PRIORITY_OVER_FOCUS,
  parseCombo,
  matchesCombo,
  isEditableTarget,
  createShortcutManager,
} from './shortcuts';

// Synthetic events: vitest runs in node (no jsdom), so events are plain objects
// shaped like KeyboardEvent / ClipboardEvent.
const BODY = { tagName: 'BODY' };
const key = (k, extra = {}) => ({
  type: 'keydown',
  key: k,
  code: k === ' ' ? 'Space' : '',
  target: BODY,
  ctrlKey: false,
  metaKey: false,
  altKey: false,
  shiftKey: false,
  repeat: false,
  preventDefault: vi.fn(),
  ...extra,
});
const paste = (extra = {}) => ({ type: 'paste', target: BODY, preventDefault: vi.fn(), ...extra });

const element = (children = []) => ({ tagName: 'DIV', contains: (node) => children.includes(node) });

function makeManager() {
  const listeners = {};
  const target = {
    addEventListener: (type, fn) => { listeners[type] = fn; },
    removeEventListener: (type) => { delete listeners[type]; },
  };
  return { manager: createShortcutManager(target), listeners };
}

describe('combo parsing and matching', () => {
  it('normalizes keys and modifiers', () => {
    expect(parseCombo('mod+C')).toMatchObject({ key: 'c', mod: true });
    expect(parseCombo('Space')).toMatchObject({ key: 'space' });
    expect(parseCombo('esc')).toMatchObject({ key: 'escape' });
  });

  it('matches Space by key or code', () => {
    expect(matchesCombo(parseCombo('space'), key(' '))).toBe(true);
    expect(matchesCombo(parseCombo('space'), key('Unidentified', { code: 'Space' }))).toBe(true);
  });

  it('mod accepts Ctrl or Cmd and requires one of them', () => {
    const combo = parseCombo('mod+v');
    expect(matchesCombo(combo, key('v', { ctrlKey: true }))).toBe(true);
    expect(matchesCombo(combo, key('V', { metaKey: true }))).toBe(true);
    expect(matchesCombo(combo, key('v'))).toBe(false);
  });

  it('unlisted Ctrl / Alt block a match unless anyModifiers; Shift is ignored', () => {
    const combo = parseCombo('arrowleft');
    expect(matchesCombo(combo, key('ArrowLeft', { shiftKey: true }))).toBe(true);
    expect(matchesCombo(combo, key('ArrowLeft', { ctrlKey: true }))).toBe(false);
    expect(matchesCombo(combo, key('ArrowLeft', { altKey: true }))).toBe(false);
    expect(matchesCombo(parseCombo('e'), key('e', { ctrlKey: true }), true)).toBe(true);
  });

  it('detects text fields', () => {
    expect(isEditableTarget({ tagName: 'input' })).toBe(true);
    expect(isEditableTarget({ tagName: 'TEXTAREA' })).toBe(true);
    expect(isEditableTarget({ tagName: 'DIV', isContentEditable: true })).toBe(true);
    expect(isEditableTarget(BODY)).toBe(false);
    expect(isEditableTarget(null)).toBe(false);
  });
});

describe('shortcut resolution', () => {
  let manager;
  let listeners;
  beforeEach(() => {
    ({ manager, listeners } = makeManager());
  });

  it('attaches one listener per event type only while something is registered', () => {
    const off = manager.register(SCOPE.GLOBAL, 'e', () => {});
    const off2 = manager.register(SCOPE.TIMELINE, 'space', () => {});
    expect(Object.keys(listeners).sort()).toEqual(['keydown', 'keyup', 'paste', 'pointerout', 'pointerover']);
    off();
    off2();
    expect(Object.keys(listeners)).toEqual([]);
  });

  it('an open layer captures: Escape closes the topmost, other shortcuts are blocked', () => {
    const play = vi.fn();
    const closeModal = vi.fn();
    const closeMenu = vi.fn();
    manager.register(SCOPE.TIMELINE, 'space', play);
    manager.pushLayer(closeModal);
    const closeTop = manager.pushLayer(closeMenu);

    manager.dispatch(key(' '));
    expect(play).not.toHaveBeenCalled();

    const esc = key('Escape');
    manager.dispatch(esc);
    expect(closeMenu).toHaveBeenCalledTimes(1);
    expect(closeModal).not.toHaveBeenCalled();
    expect(esc.preventDefault).toHaveBeenCalled();

    closeTop();
    manager.dispatch(key('Escape'));
    expect(closeModal).toHaveBeenCalledTimes(1);
  });

  it('a layer blocks paste too, but lets ignoreModal key releases through', () => {
    const importPaste = vi.fn();
    const release = vi.fn();
    manager.register(SCOPE.IMPORT, 'paste', importPaste);
    manager.register(SCOPE.GLOBAL, 'c', release, { event: 'keyup', ignoreModal: true });
    manager.pushLayer(null);

    manager.dispatch(paste());
    manager.dispatch({ ...key('c'), type: 'keyup' });
    expect(importPaste).not.toHaveBeenCalled();
    expect(release).toHaveBeenCalledTimes(1);
  });

  it('ignores text fields except Escape for layers', () => {
    const deselect = vi.fn();
    const close = vi.fn();
    manager.register(SCOPE.TIMELINE, 'escape', deselect);
    manager.register(SCOPE.TIMELINE, 'space', deselect);
    const input = { tagName: 'INPUT' };

    manager.dispatch(key(' ', { target: input }));
    manager.dispatch(key('Escape', { target: input }));
    expect(deselect).not.toHaveBeenCalled();

    manager.pushLayer(close);
    manager.dispatch(key('Escape', { target: input }));
    expect(close).toHaveBeenCalledTimes(1);
  });

  it('Space snaps when the camera is active, even with the pointer on the timeline', () => {
    const play = vi.fn();
    const snap = vi.fn();
    const inTimeline = { tagName: 'BUTTON' };
    manager.registerArea(SCOPE.TIMELINE, () => element([inTimeline]));
    manager.register(SCOPE.TIMELINE, 'space', play);
    const offCamera = manager.register(SCOPE.CAMERA, 'space', snap, { anyModifiers: true, priority: PRIORITY_OVER_FOCUS });

    manager.dispatch(key(' ', { target: inTimeline }));
    expect(snap).toHaveBeenCalledTimes(1);
    expect(play).not.toHaveBeenCalled();

    offCamera();
    manager.dispatch(key(' '));
    expect(play).toHaveBeenCalledTimes(1);
  });

  it('Ctrl+V: timeline paste only when the timeline is the active area', () => {
    const pasteFrames = vi.fn();
    const pasteImage = vi.fn();
    const inTimeline = { tagName: 'DIV' };
    manager.registerArea(SCOPE.TIMELINE, () => element([inTimeline]));
    manager.register(SCOPE.TIMELINE, 'mod+v', pasteFrames, { requireActive: true });
    manager.register(SCOPE.IMPORT, 'paste', pasteImage);

    // Import page claims: the keydown is not consumed, so the paste event fires.
    const down = key('v', { ctrlKey: true });
    manager.dispatch(down);
    expect(pasteFrames).not.toHaveBeenCalled();
    expect(down.preventDefault).not.toHaveBeenCalled();
    manager.dispatch(paste());
    expect(pasteImage).toHaveBeenCalledTimes(1);

    // Pointer / focus inside the timeline makes it the active area.
    const focused = key('v', { ctrlKey: true, target: inTimeline });
    manager.dispatch(focused);
    expect(pasteFrames).toHaveBeenCalledTimes(1);
    expect(focused.preventDefault).toHaveBeenCalled();
  });

  it('the timeline is the fallback area when no other area claims', () => {
    const copy = vi.fn();
    manager.register(SCOPE.TIMELINE, 'mod+c', copy, { requireActive: true });
    manager.register(SCOPE.GLOBAL, 'c', vi.fn());
    manager.dispatch(key('c', { metaKey: true }));
    expect(copy).toHaveBeenCalledTimes(1);
  });

  it('a handler returning false passes the event to the next candidate without preventDefault', () => {
    const order = [];
    manager.register(SCOPE.GLOBAL, 'delete', () => { order.push('global'); }, { anyModifiers: true });
    manager.register(SCOPE.TIMELINE, 'delete', () => { order.push('timeline'); return false; }, { anyModifiers: true });

    const evt = key('Delete');
    manager.dispatch(evt);
    expect(order).toEqual(['timeline', 'global']);
    expect(evt.preventDefault).toHaveBeenCalledTimes(1);

    order.length = 0;
    const lone = makeManager().manager;
    const evt2 = key('Delete');
    lone.register(SCOPE.TIMELINE, 'delete', () => false);
    lone.dispatch(evt2);
    expect(evt2.preventDefault).not.toHaveBeenCalled();
  });

  it('preventDefault: false leaves the default action alone', () => {
    const evt = key('c');
    manager.register(SCOPE.GLOBAL, 'c', () => {}, { preventDefault: false });
    manager.dispatch(evt);
    expect(evt.preventDefault).not.toHaveBeenCalled();
  });

  it('equal rank: the most recently registered binding wins', () => {
    const first = vi.fn();
    const second = vi.fn();
    manager.register(SCOPE.GLOBAL, 'e', first);
    manager.register(SCOPE.GLOBAL, 'e', second);
    manager.dispatch(key('e'));
    expect(second).toHaveBeenCalled();
    expect(first).not.toHaveBeenCalled();
  });
});
