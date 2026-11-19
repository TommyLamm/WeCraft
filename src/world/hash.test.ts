import { describe, expect, it } from 'vitest';
import { hash32, hashUnit, mulberry32 } from './hash';

describe('hash32', () => {
  it('is deterministic and uint32', () => {
    const a = hash32(1337, 3, -7, 42);
    expect(a).toBe(hash32(1337, 3, -7, 42));
    expect(Number.isInteger(a)).toBe(true);
    expect(a).toBeGreaterThanOrEqual(0);
    expect(a).toBeLessThan(2 ** 32);
  });
  it('separates coordinates/seed/salt', () => {
    expect(hash32(1, 2, 3, 4)).not.toBe(hash32(1, 2, 3, 5));
    expect(hash32(1, 2, 3, 4)).not.toBe(hash32(-1, 2, 3, 4));
  });
  it('never throws on non-finite input', () => {
    expect(Number.isFinite(hash32(NaN, Infinity, -Infinity, 1))).toBe(true);
  });
});
describe('hashUnit', () => {
  it('stays in [0, 1)', () => {
    for (let i = 0; i < 100; i++) {
      const v = hashUnit(1337, i, -i, 9);
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThan(1);
    }
  });
});
describe('mulberry32', () => {
  it('is deterministic and in [0, 1)', () => {
    const a = mulberry32(7); const b = mulberry32(7);
    for (let i = 0; i < 20; i++) {
      const v = a();
      expect(v).toBe(b());
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThan(1);
    }
  });
});
