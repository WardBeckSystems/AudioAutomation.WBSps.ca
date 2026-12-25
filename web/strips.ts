/*! Copyright (c) 2016 Tony Kuzub, contributor and maintainer (i@like.audio). Licensed under the Apache License, Version 2.0 (http://www.apache.org/licenses/LICENSE-2.0). Ward-Beck Systems is a trademark (Ward-Beck.com - Ward-Beck.ca). */
/**
 * The link to the automation keys of the console's channel strips (TOUCH, LATCH, OFF, SAFE). The browser's storage
 * carries them: a press on a strip sets the editor, and a change in the editor lights the strip.
 */
import type { Mode, Player, Store } from './model';

/** The same key as Faders.WBSps.ca/web/automation-keys.ts. */
const STORAGE = 'xtm.automation.channels.v1';
const CHOICES: readonly string[] = ['touch', 'latch', 'off', 'safe'];

export function linkStrips(store: Store, player: Player, storage: Pick<Storage, 'getItem' | 'setItem'>): () => void {
  const read = (): Record<string, string> => {
    try { return JSON.parse(storage.getItem(STORAGE) ?? '{}') as Record<string, string>; } catch { return {}; }
  };
  /** What was last put on each track from a strip, and what the editor last said of each channel. */
  const applied = new Map<string, string>();
  const shown = new Map<string, string>();
  return () => {
    const wanted = read();
    const told = { ...wanted };
    for (const track of store.tracks()) {
      const { device, id, control } = track.address;
      if (device !== 'console') continue;
      const want = wanted[id];
      if (want && CHOICES.includes(want) && applied.get(track.key) !== want) {
        applied.set(track.key, want);
        if (want === 'safe') player.safes.add(track.key);
        else {
          player.safes.delete(track.key);
          player.setMode([track.key], 'every', want as Mode);
        }
        if (control === 'fader') shown.set(id, want);
      } else if (control === 'fader') {
        /* A change made in the editor. */
        const now = player.safes.has(track.key) ? 'safe' : player.mode(track.key);
        if (shown.has(id) && shown.get(id) !== now) {
          told[id] = now;
          applied.set(track.key, now);
        }
        shown.set(id, now);
      }
    }
    const next = JSON.stringify(told);
    if (next !== JSON.stringify(wanted)) storage.setItem(STORAGE, next);
  };
}
