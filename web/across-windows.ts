/*! Copyright (c) 2016 Tony Kuzub, contributor and maintainer (i@like.audio). Licensed under the Apache License, Version 2.0 (http://www.apache.org/licenses/LICENSE-2.0). Ward-Beck Systems is a trademark (Ward-Beck.com - Ward-Beck.ca). */
/**
 * The storage of the strip link, carried to the other windows of the console while they share no storage.
 *
 * Why: until the user chooses ALLOW MEMORY, the console keeps everything in the storage of the session (the XTM (Ward-Beck XTM console)'s
 * html/boot/storage-guard.js), and each window has a session of its own. An editor in a window of its own then heard
 * nothing of the strips, and the strips nothing of it (tools issue 112). A window gets the session of the window that
 * opened it as it was at that moment; from then on each write goes to the others on a channel between the windows,
 * which keeps nothing on the disk. With ALLOW MEMORY the windows share one storage and the channel is not used.
 * Used by: main.ts. The strips do the same in SUB MODULE - Faders.WBSps.ca/web/automation-keys.ts.
 */

/** The name of the channel between the windows: the same as in SUB MODULE - Faders.WBSps.ca/web/automation-keys.ts. */
export const WINDOW_CHANNEL = 'xtm.automation';
/** The key of the user's answer about memory, and the answer that lets the windows share one storage (the XTM's storage guard). */
const CONSENT = 'wbs_storage_consent', ALLOWED = 'allowed';

/** The part of a channel between windows that is used here. */
export interface WindowChannel {
  postMessage(message: unknown): void;
  addEventListener(type: 'message', listener: (event: { data: unknown }) => void): void;
}

/** True while each window of this console keeps a storage of its own: the guard runs and the user has not chosen ALLOW MEMORY. */
export const windowsApart = (): boolean =>
  typeof (globalThis as { wbsSessionOnly?: unknown }).wbsSessionOnly === 'function' && localStorage.getItem(CONSENT) !== ALLOWED;

/** Gives the channel between the windows of this console, or null where the browser has none. */
export const windowChannel = (): WindowChannel | null => (typeof BroadcastChannel === 'function' ? new BroadcastChannel(WINDOW_CHANNEL) : null);

/**
 * Gives `storage` for the entries `names`: while `apart` is true, a write also goes to the other windows, and a write of
 * another window is put into `storage`. A value that is already there is not written again, and is not sent back.
 */
export function acrossWindows(storage: Pick<Storage, 'getItem' | 'setItem'>, names: readonly string[], channel: WindowChannel | null, apart: () => boolean): Pick<Storage, 'getItem' | 'setItem'> {
  channel?.addEventListener('message', (event) => {
    const { name, value } = (event.data ?? {}) as { name?: unknown; value?: unknown };
    if (!apart() || typeof name !== 'string' || typeof value !== 'string' || !names.includes(name) || storage.getItem(name) === value) return;
    storage.setItem(name, value);
  });
  return {
    getItem: (name) => storage.getItem(name),
    setItem: (name, value) => {
      storage.setItem(name, value);
      if (names.includes(name) && apart()) channel?.postMessage({ name, value });
    }
  };
}
