import { create } from "zustand";
import { persist } from "zustand/middleware";
import { asBoolean, createPersistOptions } from "../persistUtils";

/* ---------------------------------- */
/* PAGE IDs                           */
/* ---------------------------------- */

export const PAGE = {
    IMPORT: 'import',
    PINNED: 'pinned',
    RESIZING: 'resizing',
    ADJUSTMENTS: 'adjustments',
    PALETTE: 'palette',
    DITHER: 'dither',
    SETTINGS: 'settings',
    EXPORT: 'export',
};

/* ---------------------------------- */
/* STORE                              */
/* ---------------------------------- */

const usePageStore = create(
    persist(
        (set) => ({
            currentPage: PAGE.IMPORT,
            exportOpen: false,

            setPage: (page) => {
                if (page === PAGE.EXPORT) {
                    set((s) => ({ exportOpen: !s.exportOpen }));
                    return;
                }
                set({ currentPage: page });
            },

            setExportOpen: (open) => set({ exportOpen: Boolean(open) }),
            toggleExportOpen: () => set((s) => ({ exportOpen: !s.exportOpen })),
        }),
        createPersistOptions({
            name: 'dither-dot:page-state',
            version: 1,
            schema: { exportOpen: asBoolean },
        })
    )
);

export default usePageStore;
