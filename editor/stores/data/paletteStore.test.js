import { describe, it, expect, beforeEach } from 'vitest';

if (!globalThis.localStorage) {
  const store = new Map();
  globalThis.localStorage = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k),
    clear: () => store.clear(),
  };
}

const { default: usePaletteStore, EXTRACT_METHOD } = await import('./paletteStore');

function mergeInto(persisted) {
  const { merge } = usePaletteStore.persist.getOptions();
  return merge(persisted, usePaletteStore.getInitialState());
}

describe('paletteStore', () => {
  beforeEach(() => {
    usePaletteStore.setState(usePaletteStore.getInitialState(), true);
  });

  it('removeColor keeps at least two visible colors', () => {
    usePaletteStore.getState().applyPaletteByHexes(['#000000', '#ffffff', '#ff0000'], 'Three');
    const [a, b] = usePaletteStore.getState().colors;
    usePaletteStore.getState().removeColor(a.id);
    expect(usePaletteStore.getState().colors.filter((c) => !c.hidden)).toHaveLength(2);
    usePaletteStore.getState().removeColor(b.id);
    expect(usePaletteStore.getState().colors.filter((c) => !c.hidden)).toHaveLength(2);
  });

  it('custom edits keep lastAppliedPalette in sync in the same update', () => {
    usePaletteStore.getState().applyPaletteByHexes(['#000000', '#ffffff'], 'Duo');
    const first = usePaletteStore.getState().colors[0];
    usePaletteStore.getState().setColor(first.id, '#123456');
    expect(usePaletteStore.getState().lastAppliedPalette).toEqual({ name: 'Duo', colors: ['#123456', '#ffffff'] });
    usePaletteStore.getState().setCustomPaletteName('Renamed');
    expect(usePaletteStore.getState().lastAppliedPalette.name).toBe('Renamed');
  });

  it('does not touch lastAppliedPalette outside custom mode', () => {
    usePaletteStore.setState({ method: EXTRACT_METHOD.OCTREE, lastAppliedPalette: null });
    usePaletteStore.getState().setCustomPaletteName('X');
    expect(usePaletteStore.getState().lastAppliedPalette).toBeNull();
  });

  it('persisted state is validated field by field', () => {
    const initial = usePaletteStore.getInitialState();
    const merged = mergeInto({
      colorCount: 'many',
      method: 'magic',
      colors: [null, { id: 1, hex: null }, { id: 2, hex: '#fff' }],
      userPalettes: [{ id: 'user-1', name: 'Mine', colors: ['#000', '#fff'] }, 'junk', { id: 'user-2', colors: [] }],
      lastAppliedPalette: { name: 'x', colors: 'nope' },
      selectedLibraryPaletteId: 'missing',
    });
    expect(merged.colorCount).toBe(initial.colorCount);
    expect(merged.method).toBe(initial.method);
    expect(merged.colors).toEqual(initial.colors);
    expect(merged.userPalettes).toEqual([{ id: 'user-1', name: 'Mine', colors: ['#000000', '#ffffff'] }]);
    expect(merged.lastAppliedPalette).toBe(initial.lastAppliedPalette);
    expect(merged.selectedLibraryPaletteId).toBeNull();
    expect(typeof merged.generatePalette).toBe('function');
  });

  it('rebuilds an unusable palette from the selected library entry', () => {
    const merged = mergeInto({ colors: [], selectedLibraryPaletteId: 'builtin-gameboy' });
    expect(merged.method).toBe(EXTRACT_METHOD.CUSTOM);
    expect(merged.colors.map((c) => c.hex)).toEqual(['#0f380f', '#306230', '#8bac0f', '#9bbc0f']);
    expect(merged.colorCount).toBe(4);
  });

  it('survives garbage persisted state', () => {
    for (const junk of [undefined, null, 'x', 1, [], { colors: 'x', userPalettes: {} }]) {
      expect(() => mergeInto(junk)).not.toThrow();
      expect(mergeInto(junk).userPalettes).toEqual([]);
    }
  });
});
