import { describe, expect, it } from 'vitest';
import { hasKeepsake, KEEPSAKE_KEY, rememberKeepsake, type KeepsakeStorage } from './keepsake';

/** A storage in memory. */
function memory(): KeepsakeStorage & { readonly all: Map<string, string> } {
  const all = new Map<string, string>();
  return {
    all,
    getItem: (key) => all.get(key) ?? null,
    setItem: (key, value) => {
      all.set(key, value);
    },
  };
}

const blocked = (): KeepsakeStorage => {
  throw new Error('blocked');
};

describe('the keepsake', () => {
  it('is one small value, remembered once the box was put on the windowsill', () => {
    const store = memory();
    expect(hasKeepsake(() => store)).toBe(false);
    expect(rememberKeepsake(() => store)).toBe(true);
    expect(hasKeepsake(() => store)).toBe(true);
    expect([...store.all]).toEqual([[KEEPSAKE_KEY, '1']]);
  });

  it('is written once, however often it is remembered', () => {
    const store = memory();
    let writes = 0;
    const counting: KeepsakeStorage = {
      getItem: (key) => store.getItem(key),
      setItem: (key, value) => {
        writes += 1;
        store.setItem(key, value);
      },
    };
    expect([rememberKeepsake(() => counting), rememberKeepsake(() => counting)]).toEqual([
      true,
      true,
    ]);
    expect(writes).toBe(1);
  });

  it('survives a store that reads but cannot write (a private window)', () => {
    const readOnly: KeepsakeStorage = {
      getItem: () => null,
      setItem: () => {
        throw new DOMException('full', 'QuotaExceededError');
      },
    };
    expect(hasKeepsake(() => readOnly)).toBe(false);
    expect(rememberKeepsake(() => readOnly)).toBe(false);
  });

  it('is simply not there where the storage cannot be used', () => {
    expect(hasKeepsake(blocked)).toBe(false);
    expect(rememberKeepsake(blocked)).toBe(false);
    const full: KeepsakeStorage = {
      getItem: () => {
        throw new Error('no');
      },
      setItem: () => {
        throw new Error('full');
      },
    };
    expect(hasKeepsake(() => full)).toBe(false);
    expect(rememberKeepsake(() => full)).toBe(false);
  });
});
