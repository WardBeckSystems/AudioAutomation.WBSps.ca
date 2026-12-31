/*! Copyright (c) 2016 Tony Kuzub, contributor and maintainer (i@like.audio). Licensed under the Apache License, Version 2.0 (http://www.apache.org/licenses/LICENSE-2.0). Ward-Beck Systems is a trademark (Ward-Beck.com - Ward-Beck.ca). */
/**
 * The link to the automation keys of the console's channel strips (OFF, READ, TOUCH, LATCH, WRITE, SAFE). The browser's
 * storage carries them: a press on a strip sets the editor, and a change in the editor lights the strip. The channels
 * that are being written are told there too, so that their strips are marked.
 */
import type { Mode, Player, Store, Track } from './model';
import { GROUPS_OF_MODE, modeGroupOf } from './model.ts';

/** The same keys as SUB MODULE - Faders.WBSps.ca/web/automation-keys.ts. A choice is stored under the channel's id (every kind of
 *  control) or under id and kind (`CH001:small-fader`), which then stands for that kind alone. */
const STORAGE = 'xtm.automation.channels.v1';
const WRITING = 'xtm.automation.writing.v1';
/** The entries of the browser's storage that the link reads and writes. Why: main.ts carries them to the other windows (across-windows.ts). */
export const STRIP_ENTRIES: readonly string[] = [STORAGE, WRITING];
const CHOICES: readonly string[] = ['off', 'read', 'touch', 'latch', 'write', 'safe', 'trim-read', 'trim-write', 'trim-latch', 'trim-touch'];
/** Beside a choice, under its name and this: the choice is what an editor says of one control, not a press. It sets no
 *  other control, in no window. It holds while it is equal to the choice; a press on the strip takes it away. */
const REPORTED = ':reported';
/** Modes that write all the time: never armed again from storage, and reported when they are chosen in the editor. */
const ARMING: Readonly<Record<string, string>> = { 'write': 'touch', 'trim-write': 'trim-touch' };

export function linkStrips(store: Store, player: Player, storage: Pick<Storage, 'getItem' | 'setItem'>): () => void {
  const read = (): Record<string, string> => {
    try { return JSON.parse(storage.getItem(STORAGE) ?? '{}') as Record<string, string>; } catch { return {}; }
  };
  /** What was last put on each track from a strip, and what the editor last said of each stored choice. */
  const applied = new Map<string, string>();
  const shown = new Map<string, string>();
  let toldWriting = false;

  // A WRITE left in the storage by an earlier editor is not armed again.
  const stored = read();
  if (Object.values(stored).some((mode) => mode in ARMING)) {
    storage.setItem(STORAGE, JSON.stringify(Object.fromEntries(Object.entries(stored).map(([id, mode]) => [id, ARMING[mode] ?? mode]))));
  }

  return () => {
    const wanted = read();
    const told = { ...wanted };
    const isReported = (slot: string): boolean => wanted[slot] !== undefined && wanted[`${slot}${REPORTED}`] === wanted[slot];
    /** Tells the strip what the editor made of a choice; `alone`: it is of one control and sets no other. */
    const tell = (slot: string, mode: string, alone: boolean): void => {
      told[slot] = mode;
      if (alone) told[`${slot}${REPORTED}`] = mode;
      else delete told[`${slot}${REPORTED}`];
    };
    const tracks = store.tracks().filter((track) => track.address.device === 'console');
    const kindSlot = (track: Track): string => `${track.address.id}:${modeGroupOf(track)}`;
    /** The stored choice that stands for a track: its kind's own, else the channel's. */
    const slotOf = (track: Track): string => (Object.hasOwn(wanted, kindSlot(track)) ? kindSlot(track) : track.address.id);
    /** The control whose mode the strip shows for a choice: the fader for a channel, the first control for a kind. */
    const speaks = (track: Track): boolean => slotOf(track) === track.address.id
      ? track.address.control === 'fader'
      : tracks.find((other) => slotOf(other) === slotOf(track)) === track;
    /** Whether a READ or WRITE of the editor is of one control: always for a channel's choice, which the fader speaks for.
     *  For a kind it is of the kind when every control of that kind is in it. */
    const isOfOneControl = (slot: string, mode: string): boolean => (mode === 'read' || mode in ARMING)
      && !(slot.includes(':') && tracks.every((track) => kindSlot(track) !== slot || player.mode(track.key) === mode));
    /* WRITE fell back at the end of a run: the strips say so, and the other controls are left as the player put them. A
       choice stays in WRITE while any control that its key put there is still in WRITE, so a change of one of them in
       the editor, the fader too, leaves the mark lit and the controls that come later still get it. */
    const armed = tracks.filter((track) => (wanted[slotOf(track)] ?? '') in ARMING && applied.get(track.key) === wanted[slotOf(track)]);
    const stillArmed = new Set(armed.filter((track) => player.mode(track.key) === wanted[slotOf(track)]).map(slotOf));
    const fallen = new Set(armed.map(slotOf).filter((slot) => !stillArmed.has(slot)));
    // A stored value that is no longer the one an editor reported was pressed on the strip.
    for (const name of Object.keys(wanted)) if (name.endsWith(REPORTED) && !isReported(name.slice(0, -REPORTED.length))) delete told[name];
    for (const slot of fallen) {
      const speaker = tracks.find((track) => slotOf(track) === slot && speaks(track));
      const now = speaker ? player.mode(speaker.key) : ARMING[wanted[slot]!]!;
      tell(slot, now, isReported(slot));
      shown.set(slot, now);
      for (const track of tracks) {
        if (slotOf(track) !== slot) continue;
        applied.set(track.key, now);
        shown.set(track.key, player.safes.has(track.key) ? 'safe' : player.mode(track.key));
      }
    }
    for (const track of tracks) {
      const slot = slotOf(track);
      if (fallen.has(slot)) continue;
      const want = wanted[slot];
      if (want && CHOICES.includes(want) && (!isReported(slot) || speaks(track)) && applied.get(track.key) !== want) {
        applied.set(track.key, want);
        if (want === 'safe') player.safes.add(track.key);
        else {
          player.safes.delete(track.key);
          // A kind with no TOUCH takes LATCH for it, as it does at the start.
          const group = modeGroupOf(track);
          const mode = want === 'touch' && !GROUPS_OF_MODE.touch.includes(group) ? 'latch'
            : want === 'trim-touch' && !GROUPS_OF_MODE['trim-touch'].includes(group) ? 'trim-latch' : want as Mode;
          player.setMode([track.key], 'every', mode);
        }
        if (speaks(track)) shown.set(slot, want);
        shown.set(track.key, player.safes.has(track.key) ? 'safe' : player.mode(track.key));
      } else {
        /* A change made in the editor. */
        const now = player.safes.has(track.key) ? 'safe' : player.mode(track.key);
        if (speaks(track)) {
          if (shown.has(slot) && shown.get(slot) !== now && (now === 'safe' || !stillArmed.has(slot))) {
            tell(slot, now, isOfOneControl(slot, now));
            applied.set(track.key, now);
          }
          shown.set(slot, now);
        } else if (slot === track.address.id && shown.has(track.key) && shown.get(track.key) !== now && now !== 'safe'
          && tracks.find((other) => kindSlot(other) === kindSlot(track)) === track && modeGroupOf(track) !== 'fader') {
          // Another kind than the fader was changed in the editor: the strip gets a choice of that kind's own.
          tell(kindSlot(track), now, isOfOneControl(kindSlot(track), now));
          applied.set(track.key, now);
        }
        shown.set(track.key, now);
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
