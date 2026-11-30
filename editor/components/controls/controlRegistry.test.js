import { describe, it, expect } from 'vitest';
import { PIN_ID, PINNED_SECTIONS } from '../../constants/pinnedRegistry';
import { CONTROL_REGISTRY, getPinnedControl } from './controlRegistry';
import { BOUND_PIN_IDS } from './sliderBindings';

const ALL_PIN_IDS = Object.values(PIN_ID);
const sorted = (ids) => [...ids].sort();

describe('control registry', () => {
  it('has a component for every PIN_ID and nothing else', () => {
    expect(sorted(Object.keys(CONTROL_REGISTRY))).toEqual(sorted(ALL_PIN_IDS));
    for (const id of ALL_PIN_IDS) {
      expect(typeof CONTROL_REGISTRY[id], id).toBe('function');
    }
  });

  it('has a slider binding for every PIN_ID and nothing else', () => {
    expect(sorted(BOUND_PIN_IDS)).toEqual(sorted(ALL_PIN_IDS));
  });

  it('places every PIN_ID in exactly one Pinned page section', () => {
    const sectioned = PINNED_SECTIONS.flatMap((section) => section.pinIds);
    expect(new Set(sectioned).size).toBe(sectioned.length);
    expect(sorted(sectioned)).toEqual(sorted(ALL_PIN_IDS));
    expect(new Set(PINNED_SECTIONS.map((s) => s.id)).size).toBe(PINNED_SECTIONS.length);
  });

  it('ignores unknown or removed ids', () => {
    expect(getPinnedControl('adjustments:colors:removed')).toBeNull();
    expect(getPinnedControl('toString')).toBeNull();
    expect(getPinnedControl(undefined)).toBeNull();
  });
});
