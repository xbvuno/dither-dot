import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import { asBoolean, createPersistOptions } from '../persistUtils';

const PERSIST_SCHEMA = {
  enabled: asBoolean,
};

const useWatermarkStore = create(persist((set) => ({
  enabled: true,
  setEnabled: (enabled) => set({ enabled: Boolean(enabled) }),
  toggleEnabled: () => set((state) => ({ enabled: !state.enabled })),
}), createPersistOptions({
  name: 'dither-dot:watermark',
  version: 1,
  schema: PERSIST_SCHEMA,
})));

export default useWatermarkStore;
