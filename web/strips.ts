/*! Copyright (c) 2016 Tony Kuzub, contributor and maintainer (i@like.audio). Licensed under the Apache License, Version 2.0 (http://www.apache.org/licenses/LICENSE-2.0). Ward-Beck Systems is a trademark (Ward-Beck.com - Ward-Beck.ca). */
/**
 * The link to the automation keys of the console's channel strips (OFF, READ, TOUCH, LATCH, WRITE, SAFE). The browser's
 * storage carries them: a press on a strip sets the editor, and a change in the editor lights the strip. The channels
 * that are being written are told there too, so that their strips are marked.
 */
import type { Mode, Player, Store } from './model';
import { modeGroupOf } from './model.ts';

/** The same keys as Faders.WBSps.ca/web/automation-keys.ts. */
const STORAGE = 'xtm.automation.channels.v1';
const WRITING = 'xtm.automation.writing.v1';
const CHOICES: readonly string[] = ['off', 'read', 'touch', 'latch', 'write', 'safe'];

export function linkStrips(store: Store, player: Player, storage: Pick<Storage, 'getItem' | 'setItem'>): () => void {
  const read = (): Record<string, string> => {
    try { return JSON.parse(storage.getItem(STORAGE) ?? '{}') as Record<string, string>; } catch { return {}; }
  };
  /** What was last put on each track from a strip, and what the editor last said of each channel. */
  const applied = new Map<string, string>();
  const shown = new Map<string, string>();
  let toldWriting = false;

  // A WRITE left in the storage by an earlier editor is not armed again.
  const stored = read();
  if (Object.values(stored).includes('write')) {
    storage.setItem(STORAGE, JSON.stringify(Object.fromEntries(Object.entries(stored).map(([id, mode]) => [id, mode === 'write' ? 'touch' : mode]))));
  }

  return () => {
    const wanted = read();
    const told = { ...wanted };
    const tracks = store.tracks().filter((track) => track.address.device === 'console');
    /* WRITE fell back at the end of a run: the strips say so, and the other controls of the channel are left as the
       player put them. The fader speaks for its channel; without one, all its controls do. Another control that the
       editor took out of WRITE leaves the strip in WRITE, and the controls that come later still get it. */
    const armed = tracks.filter((track) => applied.get(track.key) === 'write' && wanted[track.address.id] === 'write');
    const fallen = new Set(armed.map((track) => track.address.id).filter((id) => {
      const ofChannel = armed.filter((track) => track.address.id === id);
      const fader = ofChannel.find((track) => track.address.control === 'fader');
      return (fader ? [fader] : ofChannel).every((track) => player.mode(track.key) !== 'write');
    }));
    for (const id of fallen) {
      const fader = tracks.find((track) => track.address.id === id && track.address.control === 'fader');
      const now = fader ? player.mode(fader.key) : 'touch';
      told[id] = now;
      shown.set(id, now);
      for (const track of tracks) if (track.address.id === id) applied.set(track.key, now);
    }
    for (const track of tracks) {
      const { id, control } = track.address;
      if (fallen.has(id)) continue;
      const want = wanted[id];
      if (want && CHOICES.includes(want) && applied.get(track.key) !== want) {
        applied.set(track.key, want);
        if (want === 'safe') player.safes.add(track.key);
        else {
          player.safes.delete(track.key);
          // A soft switch has no TOUCH: LATCH stands for it, as it does at the start.
          const mode = want === 'touch' && modeGroupOf(track) === 'soft-switch' ? 'latch' : want as Mode;
          player.setMode([track.key], 'every', mode);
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

    const writing = [...new Set(tracks.filter((track) => player.writing(track.key)).map((track) => track.address.id))].sort();
    // Said again on each look while something is written, so that a strip can drop the mark of an editor that went away.
    // A window that never wrote says nothing: it must not clear the marks of the window that does.
    if (writing.length || toldWriting) storage.setItem(WRITING, JSON.stringify({ at: Date.now(), channels: writing }));
    toldWriting = writing.length > 0;
  };
}
