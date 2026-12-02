/**
 * What the game remembers across days: that Mrs Helenka has put the cardboard
 * box with two holes on the windowsill (scene 7), so it stands in the room as
 * a toy at the next start. One small value in the device's local storage; it
 * holds nothing about the child and never leaves the device. Where the
 * storage cannot be used (blocked, full, a private window) the game simply
 * remembers nothing.
 */

/** Local storage key; the same prefix as the page's session mark (src/pwa/handover.ts). */
export const KEEPSAKE_KEY = 'naval-i-misia:box';

/** The part of `localStorage` used here. */
export interface KeepsakeStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

/**
 * Whether the box was put on the windowsill on an earlier day. `storage` is a
 * function because reading `window.localStorage` can throw.
 */
export function hasKeepsake(storage: () => KeepsakeStorage): boolean {
  try {
    return storage().getItem(KEEPSAKE_KEY) !== null;
  } catch {
    return false;
  }
}

/**
 * Remembers the box, written once: one already remembered is left as it is.
 * Returns whether it is remembered (nothing depends on it).
 */
export function rememberKeepsake(storage: () => KeepsakeStorage): boolean {
  try {
    if (!hasKeepsake(storage)) {
      storage().setItem(KEEPSAKE_KEY, '1');
    }
    return true;
  } catch {
    return false;
  }
}
