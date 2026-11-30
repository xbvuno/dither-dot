import { create } from 'zustand';

/**
 * Task store: the single owner of "something is loading" state.
 *
 * Instead of shared booleans that any flow can flip (and that the first flow
 * to finish switches off while another is still running), every async flow
 * opens its own task and can only close that task. A spinner is visible while
 * at least one task of the kinds it cares about is open.
 */
export const TASK = {
  /** The engine is loading a new source texture. */
  SOURCE_LOAD: 'source-load',
  /** A user import is reading / validating / preparing media. */
  IMPORT: 'import',
  /** Frames of an animation (GIF, video, sequence) are being decoded. */
  DECODE: 'decode',
  /** An export is being generated. */
  EXPORT: 'export',
};

let nextTaskId = 0;

const useTaskStore = create(() => ({
  tasks: {},
}));

/** Opens a task and returns its id. */
export function beginTask(kind, label = '') {
  const id = ++nextTaskId;
  useTaskStore.setState((state) => ({
    tasks: { ...state.tasks, [id]: { kind, label, startedAt: Date.now() } },
  }));
  return id;
}

/** Closes a task. Closing an unknown or already closed task is a no-op. */
export function endTask(id) {
  if (id == null) return;
  useTaskStore.setState((state) => {
    if (!state.tasks[id]) return state;
    const tasks = { ...state.tasks };
    delete tasks[id];
    return { tasks };
  });
}

/** Runs `fn` inside a task that is always closed, whatever happens. */
export async function runTask(kind, fn, label = '') {
  const id = beginTask(kind, label);
  try {
    return await fn();
  } finally {
    endTask(id);
  }
}

export function hasTask(state, ...kinds) {
  for (const task of Object.values(state.tasks)) {
    if (kinds.includes(task.kind)) return true;
  }
  return false;
}

/** Hook: true while a task of any of the given kinds is open. */
export function useHasTask(...kinds) {
  return useTaskStore((state) => hasTask(state, ...kinds));
}

export default useTaskStore;
