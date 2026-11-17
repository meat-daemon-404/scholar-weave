import { describe, expect, it } from 'vitest';
import {
  DEFAULT_DURATION_TERMS,
  DEFAULT_TERM_MAX_CREDITS,
  RULESET_ENGINE_VERSION,
  formatTermLabel,
  isAutumnTerm,
  isSpringTerm,
} from '../src/index';

describe('kernel foundation constants & term helpers', () => {
  it('exposes ruleset engine version and default program parameters', () => {
    expect(RULESET_ENGINE_VERSION).toBe('kernel-v1.0.0');
    expect(DEFAULT_TERM_MAX_CREDITS).toBe(28);
    expect(DEFAULT_DURATION_TERMS).toBe(8);
  });

  it('distinguishes autumn (odd) and spring (even) term ordinals', () => {
    expect(isAutumnTerm(1)).toBe(true);
    expect(isSpringTerm(1)).toBe(false);
    expect(isAutumnTerm(4)).toBe(false);
    expect(isSpringTerm(4)).toBe(true);
    expect(isAutumnTerm(0)).toBe(false);
  });

  it('formats term labels cleanly', () => {
    expect(formatTermLabel(1)).toBe('第 1 学期（大一上）');
    expect(formatTermLabel(4)).toBe('第 4 学期（大二下）');
  });
});
