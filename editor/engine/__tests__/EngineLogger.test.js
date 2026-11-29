import { describe, it, expect } from 'vitest';
import { getEngineCategoryColor, EngineLogger } from '../EngineLogger';

describe('EngineLogger', () => {
  it('maps known categories and falls back for unknown categories', () => {
    expect(getEngineCategoryColor('pipeline')).toBe('#2563eb');
    expect(getEngineCategoryColor('PALETTE')).toBe('#4f46e5');
    expect(getEngineCategoryColor('unknown-cat')).toBe('#1d4ed8');
  });

  it('toggles debugEnabled via setLogging', () => {
    const logger = new EngineLogger(false);
    expect(logger.debugEnabled).toBe(false);
    expect(logger.setLogging(true)).toBe(true);
    expect(logger.debugEnabled).toBe(true);
    expect(logger.setLogging()).toBe(false);
  });
});
