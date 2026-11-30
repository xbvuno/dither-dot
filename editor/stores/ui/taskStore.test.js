import { describe, it, expect, beforeEach } from 'vitest';
import useTaskStore, { TASK, beginTask, endTask, runTask, hasTask } from './taskStore';

describe('taskStore', () => {
  beforeEach(() => {
    useTaskStore.setState({ tasks: {} });
  });

  it('a flow can only close its own task', () => {
    const a = beginTask(TASK.IMPORT);
    const b = beginTask(TASK.IMPORT);
    endTask(a);
    expect(hasTask(useTaskStore.getState(), TASK.IMPORT)).toBe(true);
    endTask(b);
    expect(hasTask(useTaskStore.getState(), TASK.IMPORT)).toBe(false);
  });

  it('ending twice or ending an unknown id is harmless', () => {
    const a = beginTask(TASK.DECODE);
    endTask(a);
    endTask(a);
    endTask(999999);
    endTask(null);
    expect(useTaskStore.getState().tasks).toEqual({});
  });

  it('runTask closes the task even when the function throws', async () => {
    await expect(runTask(TASK.IMPORT, async () => {
      expect(hasTask(useTaskStore.getState(), TASK.IMPORT)).toBe(true);
      throw new Error('boom');
    })).rejects.toThrow('boom');
    expect(hasTask(useTaskStore.getState(), TASK.IMPORT)).toBe(false);
  });

  it('filters by kind', () => {
    beginTask(TASK.EXPORT);
    const state = useTaskStore.getState();
    expect(hasTask(state, TASK.EXPORT)).toBe(true);
    expect(hasTask(state, TASK.IMPORT, TASK.DECODE)).toBe(false);
  });
});
