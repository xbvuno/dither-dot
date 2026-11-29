import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import usePopupStore, { notify } from '../popupStore';

describe('popupStore', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    usePopupStore.getState().hidePopup();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('shows and auto-hides a popup after duration', () => {
    notify('Saved!', 'success', 1000);
    expect(usePopupStore.getState().visible).toBe(true);
    expect(usePopupStore.getState().message).toBe('Saved!');
    expect(usePopupStore.getState().type).toBe('success');

    vi.advanceTimersByTime(1000);
    expect(usePopupStore.getState().visible).toBe(false);
  });

  it('cancels previous timer when a new popup is shown', () => {
    notify('First', 'info', 500);
    vi.advanceTimersByTime(300);
    notify('Second', 'error', 1000);

    vi.advanceTimersByTime(300);
    expect(usePopupStore.getState().visible).toBe(true);
    expect(usePopupStore.getState().message).toBe('Second');

    vi.advanceTimersByTime(700);
    expect(usePopupStore.getState().visible).toBe(false);
  });
});
