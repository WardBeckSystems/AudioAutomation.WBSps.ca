/*! Copyright (c) 2016 Tony Kuzub, contributor and maintainer (i@like.audio). Licensed under the Apache License, Version 2.0 (http://www.apache.org/licenses/LICENSE-2.0). Ward-Beck Systems is a trademark (Ward-Beck.com - Ward-Beck.ca). */
/**
 * The player: decides for every change that comes in whether it is written, held or only shown, and drives the
 * controls from the take.
 *
 * - Nothing is written unless `recording` is on. Switching it on starts the take clock and opens a pass, so every
 *   move has its own time. While it is on, a change that arrives with the clock stopped starts the clock first.
 * - A change from a person means the control is touched until QUIET_SECONDS of quiet (or until `touch(key, false)`
 *   when the touch was given by hand).
 * - Until a mode is set, a group is in TOUCH, or in LATCH where it has no TOUCH (soft switch). WRITE goes
 *   back to TOUCH at the end of a pass, or to READ for the groups without TOUCH.
 * - A track started in the open pass has no earlier recording: a released control stays where the hand left it.
 * - A release is written at the time of the release; the return time is only how the control travels there.
 * - Trim modes: the offset is the hand position less the recording at that time, never a sum of steps, so it cannot
 *   grow with the tick rate. Points are written at the times of the recorded events, not at the times of the ticks.
 *   An offset that was written into the take is set back to zero, so it is never applied a second time.
 * - `offsetType` 'absolute': the control goes back to the recording. 'relative': TRIM TOUCH keeps the offset until
 *   stop, and every trim offset written is carried on to the end of the take.
 */
import { modeGroupOf, trackKey } from './model.ts';
import type { AutomationEvent, Change, Clock, Mode, ModeGroup, Player, Source, Store, Value } from './model';

export type AutomationPlayer = Player;

const QUIET_SECONDS = 0.5;
/** How long a value that was sent may come back from a source and be taken as our own. */
const ECHO_SECONDS = 2;
/** A step of the clock longer than this, or any step backward, is a locate. */
const LOCATE_SECONDS = 2;
/** Points of one touch that are no further apart than this are joined by a straight line in playback. */
const GLIDE_SECONDS = 0.5;
const EVERY_GROUP: readonly ModeGroup[] = ['fader', 'cut', 'soft-switch'];
const hasTouch = (group: ModeGroup): boolean => group !== 'soft-switch';

/** One control that is being written in the open pass. */
interface Writer { upTo: number; gesture: number }
/** A released control on its way back to the recording. */
interface Ramp { from: Value; start: number }

const same = (first: Value | undefined, second: Value | undefined): boolean =>
  typeof first === 'number' && typeof second === 'number' ? Math.abs(first - second) < 0.05 : first === second;

export function createPlayer(store: Store, clock: Clock, sources: readonly Source[]): AutomationPlayer {
  const defaults = new Map<ModeGroup, Mode>(EVERY_GROUP.map((group) => [group, hasTouch(group) ? 'touch' : 'latch']));
  const chosen = new Map<string, Mode>();
  /** The last change seen of each control: its address, kind, limits and lettering. */
  const seen = new Map<string, Change>();
  /** What each control is now, as far as is known. */
  const known = new Map<string, Value>();
  const sent = new Map<string, { value: Value; until: number }[]>();
  /** Controls that a hand is on; `timer` is missing when the hand was told to us by `touch`. */
  const held = new Map<string, { gesture: number; timer?: ReturnType<typeof setTimeout> }>();
  const writers = new Map<string, Writer>();
  const ramps = new Map<string, Ramp>();
  const offsets = new Map<string, number>();
  /** Keys whose offset went into the open pass. */
  const trimWritten = new Set<string>();
  /** The recording as it was when the pass opened. Trim and return are measured from this, never from the new list. */
  let before = new Map<string, AutomationEvent[]>();
  const listeners = new Set<() => void>();
  let recording = false;
  let returnSeconds = 1;
  let talkArmed = false;
  let inPass = false;
  let gestures = 0;
  let lastTime = clock.time;
  let wasRunning = clock.running;
  /** True while this file is moving the clock itself. */
  let moving = false;

  const tell = (): void => listeners.forEach((listener) => listener());
  /** The safes, telling the subscribers when they change. */
  class Safes extends Set<string> {
    add(key: string): this { if (!this.has(key)) { super.add(key); tell(); } return this; }
    delete(key: string): boolean { const found = super.delete(key); if (found) tell(); return found; }
    clear(): void { if (this.size) { super.clear(); tell(); } }
  }

  const description = (key: string): Change | undefined => {
    const track = store.track(key);
    const last = seen.get(key);
    if (last) return last;
    if (!track) return undefined;
    const { address, kind, label, unit, minimum, maximum, momentary } = track;
    return { address, kind, label, unit, minimum, maximum, momentary, value: null, from: 'page' };
  };
  const groupOf = (key: string): ModeGroup | undefined => {
    let found = description(key);
    // A mode can be set for a control that has no track and that no run has looked at yet: the sources know it.
    if (!found) {
      learn();
      found = description(key);
    }
    return found && modeGroupOf(found);
  };
  const mode = (key: string): Mode => chosen.get(key) ?? defaults.get(groupOf(key) ?? 'fader')!;
  /** The mode without the word trim. */
  const action = (key: string): string => mode(key).replace('trim-', '');
  /** A track that the open pass started: there is no earlier recording of it. */
  const startedInPass = (key: string): boolean => inPass && !before.has(key);
  const trimmed = (key: string): boolean =>
    mode(key).startsWith('trim-') && description(key)?.kind === 'level' && !startedInPass(key);

  /** The recorded value at a time. */
  const recorded = (key: string, time: number): Value | undefined => {
    if (!inPass) return store.valueAt(key, time);
    const events = before.get(key);
    if (!events) return undefined;
    let value = events[0]?.value;
    for (const event of events) {
      if (event.time > time) break;
      value = event.value;
    }
    return value;
  };

  const limited = (key: string, value: number): number => {
    const { minimum = -Infinity, maximum = Infinity } = description(key) ?? {};
    return Math.round(Math.min(maximum, Math.max(minimum, value)) * 1000) / 1000;
  };
  /** A recorded value with the trim offset of this control on it. */
  const withOffset = (key: string, value: Value | undefined): Value | undefined =>
    trimmed(key) && typeof value === 'number' ? limited(key, value + (offsets.get(key) ?? 0)) : value;

  const write = (key: string, value: Value | undefined, time: number, gesture?: number): void => {
    const change = description(key);
    if (!change || value === undefined) return;
    store.record({ ...change, value, was: recorded(key, time) ?? change.was }, time, gesture);
  };

  /** What a writing control says at a time: the hand, or the recording with the trim offset. */
  const writtenValue = (key: string, time: number): Value | undefined =>
    trimmed(key) ? withOffset(key, recorded(key, time) ?? known.get(key)) : known.get(key);

  /** Writes a writing control up to a time: at each recorded time in the span, the hand or recording plus offset. */
  const flush = (key: string, time: number): void => {
    const writer = writers.get(key);
    if (!writer || time < writer.upTo) return;
    for (const event of before.get(key) ?? []) {
      if (event.time <= writer.upTo || event.time > time) continue;
      write(key, trimmed(key) ? withOffset(key, event.value) : known.get(key), event.time, writer.gesture);
    }
    writer.upTo = time;
  };

  const startWriting = (key: string, gesture: number): void => {
    if (!inPass || writers.has(key) || description(key)?.kind === 'note') return;
    ramps.delete(key);
    writers.set(key, { upTo: clock.time, gesture });
    if (trimmed(key)) trimWritten.add(key);
    write(key, writtenValue(key, clock.time), clock.time, gesture);
  };

  const send = (key: string, value: Value): void => {
    const change = description(key);
    if (!change) return;
    const { address } = change;
    const entry = { value, until: Date.now() + ECHO_SECONDS * 1000 };
    sent.set(key, [...(sent.get(key) ?? []).filter((old) => old.until > Date.now()), entry]);
    const previous = known.get(key);
    known.set(key, value);
    const refused = (): void => {
      sent.set(key, (sent.get(key) ?? []).filter((old) => old !== entry));
      if (previous !== undefined && known.get(key) === value) known.set(key, previous);
    };
    const drivers = sources.filter((source) => (source.devices ?? [source.device]).includes(address.device));
    void (async () => {
      for (const source of drivers) if (await source.apply(address, value)) return;
      refused();
    })().catch(refused);
  };

  /** Whether playback may move this control now. */
  const drivable = (key: string): boolean => {
    const change = description(key);
    if (!change || change.kind === 'note' || held.has(key) || player.safes.has(key)) return false;
    if (change.momentary && !talkArmed) return false;
    if (mode(key) === 'off' || mode(key) === 'write') return false;
    return !writers.has(key) || trimmed(key);
  };

  const drive = (key: string, value: Value | undefined): void => {
    if (value !== undefined && drivable(key) && !same(known.get(key), value)) send(key, value);
  };

  /**
   * A level on its way between two points of one touch. Why: the points are taken ten times a second, and playback that
   * jumped from one to the next moved the fader in visible steps.
   */
  const glided = (key: string, time: number, value: Value | undefined): Value | undefined => {
    const events = inPass ? before.get(key) : store.track(key)?.events;
    if (typeof value !== 'number' || !events || description(key)?.kind !== 'level') return value;
    const later = events.findIndex((event) => event.time > time);
    if (later < 2) return value;
    const here = events[later - 1]!;
    const next = events[later]!;
    if (typeof next.value !== 'number' || next.over || next.gesture === undefined || next.gesture !== here.gesture || next.time - here.time > GLIDE_SECONDS) return value;
    return limited(key, value + (next.value - value) * Math.max(0, time - here.time) / (next.time - here.time));
  };

  /** Moves every control to where the take says it is. */
  const follow = (): void => {
    if (player.following) return;
    const time = clock.time;
    for (const { key } of store.tracks()) {
      const ramp = ramps.get(key);
      if (!ramp) {
        drive(key, withOffset(key, glided(key, time, recorded(key, time))));
        continue;
      }
      const progress = returnSeconds > 0 ? (time - ramp.start) / returnSeconds : 1;
      const target = recorded(key, time);
      if (progress >= 1) ramps.delete(key);
      drive(key, progress < 1 && typeof target === 'number' && typeof ramp.from === 'number'
        ? limited(key, ramp.from + (target - ramp.from) * Math.max(0, progress))
        : target);
    }
  };

  /** A hand has left a control, or its mode no longer writes it. */
  const letGo = (key: string): void => {
    if (inPass) flush(key, clock.time);
    const wrote = writers.delete(key);
    if (trimmed(key) && action(key) === 'touch') offsets.delete(key);
    if (wrote) {
      // A track with no earlier recording keeps the value of the hand.
      write(key, recorded(key, clock.time), clock.time);
      store.endStretch(key);
    }
    const from = known.get(key);
    if (from === undefined || mode(key) === 'off' || startedInPass(key)) return;
    if (clock.running && returnSeconds > 0) ramps.set(key, { from, start: clock.time });
  };

  const release = (key: string): void => {
    const hand = held.get(key);
    if (!hand) return;
    clearTimeout(hand.timer);
    held.delete(key);
    const keeps = action(key) === 'write' || action(key) === 'latch' ||
      (trimmed(key) && player.offsetType === 'relative' && writers.has(key));
    // TRIM READ keeps its offset and TRIM WRITE goes on writing: neither goes back.
    if (!keeps && !(trimmed(key) && action(key) === 'read')) letGo(key);
    if (clock.running) follow();
    tell();
  };

  /** Drops what belonged to a pass that is over. */
  const forgetPass = (): void => {
    inPass = false;
    writers.clear();
    ramps.clear();
    for (const key of trimWritten) offsets.delete(key);
    trimWritten.clear();
    before = new Map();
  };

  /** Takes in what each control is now, so that playback sends only what differs. */
  const learn = (): void => {
    for (const source of sources) {
      for (const change of source.present()) {
        const key = trackKey(change.address);
        if (!seen.has(key)) seen.set(key, change);
        if (!known.has(key)) known.set(key, change.value);
      }
    }
  };

  /** Tells the take the time of day of its second 0, as soon as the clock knows it. */
  const noteStart = (): void => {
    if (!inPass || !recording || !clock.running) return;
    const started = clock.zeroTimeOfDay;
    if (typeof started === 'number') store.setStart(started, clock.frameRate);
  };

  const openPass = (): void => {
    // An edit or an undo of the takes ends the pass of the store.
    if (inPass && !store.passOpen) forgetPass();
    if (inPass) return;
    before = new Map(store.tracks().map((track) => [track.key, track.events.map((event) => ({ ...event }))]));
    store.beginPass();
    inPass = true;
    learn();
    lastTime = clock.time;
    if (recording) for (const { key } of store.tracks()) if (action(key) === 'write') startWriting(key, ++gestures);
  };

  const closePass = (keep: boolean, end: number): void => {
    if (inPass && !store.passOpen) forgetPass();
    if (!inPass) return;
    if (keep) {
      for (const [key, writer] of writers) {
        flush(key, end);
        // Gives null when nothing changed, but takes the old events out up to the stop.
        write(key, writtenValue(key, end), end, writer.gesture);
      }
      if (player.offsetType === 'relative') {
        for (const key of trimWritten) {
          for (const event of before.get(key) ?? []) if (event.time > end) write(key, withOffset(key, event.value), event.time);
        }
      }
      store.commitPass();
    } else store.abortPass();
    forgetPass();
    writeFallsBack();
  };

  /** A run is over: WRITE goes back to TOUCH, or to READ where there is no TOUCH. */
  const writeFallsBack = (): void => {
    for (const [group, value] of defaults) if (value === 'write') defaults.set(group, hasTouch(group) ? 'touch' : 'read');
    for (const [key, value] of chosen) {
      if (value === 'write') chosen.set(key, hasTouch(groupOf(key) ?? 'fader') ? 'touch' : 'read');
    }
  };

  const tick = (): void => {
    if (moving) return;
    const time = clock.time;
    const running = clock.running;
    const located = time < lastTime || time - lastTime > LOCATE_SECONDS || (!running && !wasRunning && time !== lastTime);
    if (inPass && (!running || located)) closePass(true, located ? lastTime : time);
    const started = running && !wasRunning;
    if (!running && wasRunning && !recording) writeFallsBack();
    wasRunning = running;
    lastTime = time;
    if (located || started) ramps.clear();
    if (running && recording) openPass();
    if (running) {
      noteStart();
      for (const key of writers.keys()) flush(key, time);
      follow();
    } else if (located) follow();
    tell();
  };
  clock.subscribe(tick);

  const moveClock = (move: () => void): void => {
    moving = true;
    try { move(); } finally { moving = false; }
    wasRunning = clock.running;
    lastTime = clock.time;
  };

  const player: AutomationPlayer = {
    get recording() { return recording; },
    set recording(value: boolean) {
      if (value === recording) return;
      recording = value;
      if (value) {
        if (inPass) closePass(true, clock.time);
        player.run();
      } else closePass(true, clock.time);
      tell();
    },
    get returnSeconds() { return returnSeconds; },
    set returnSeconds(value: number) {
      if (value === returnSeconds) return;
      returnSeconds = value;
      tell();
    },
    get talkArmed() { return talkArmed; },
    set talkArmed(value: boolean) {
      if (value === talkArmed) return;
      talkArmed = value;
      tell();
    },
    offsetType: 'absolute',
    following: false,
    safes: new Safes(),
    mode,
    writing: (key) => writers.has(key),

    setMode(keys, group, value) {
      if (keys === 'all') {
        const groups = group === 'every' ? EVERY_GROUP : [group];
        for (const each of groups) defaults.set(each, value);
        for (const key of [...chosen.keys()]) if (group === 'every' || groupOf(key) === group) chosen.delete(key);
      } else {
        for (const key of keys) if (group === 'every' || groupOf(key) === group) chosen.set(key, value);
      }
      const affected = keys === 'all' ? store.tracks().map((track) => track.key) : keys;
      for (const key of affected) {
        if (group !== 'every' && groupOf(key) !== group) continue;
        if (!mode(key).startsWith('trim-')) offsets.delete(key);
        const writes = action(key) === 'write' ||
          (held.has(key) && (action(key) === 'touch' || action(key) === 'latch'));
        if (inPass && recording && writes) startWriting(key, held.get(key)?.gesture ?? ++gestures);
        else if (writers.has(key) && action(key) !== 'latch') letGo(key);
      }
      if (clock.running) follow();
      tell();
    },

    incoming(change) {
      const key = trackKey(change.address);
      seen.set(key, change);
      /* A window that follows only keeps itself informed. */
      if (change.from === 'playback' || player.following) {
        known.set(key, change.value);
        return;
      }
      const echoes = (sent.get(key) ?? []).filter((entry) => entry.until > Date.now());
      const echo = echoes.findIndex((entry) => same(entry.value, change.value));
      if (echo >= 0) {
        sent.set(key, echoes.slice(echo + 1));
        return;
      }
      const previous = known.get(key) ?? change.was;
      if (known.has(key) && known.get(key) === change.value) return;
      sent.delete(key);
      if (previous !== undefined) known.set(key, previous);
      if (recording && !clock.running) player.run();
      else if (recording) openPass();

      // The thing itself may have happened before this report of it.
      const time = Math.max(0, clock.time - (change.delay ?? 0));
      if (change.kind === 'note' || change.from === 'note-finder') {
        known.set(key, change.value);
        if (inPass && recording && mode(key) !== 'off') store.record(change, time);
        return;
      }

      let hand = held.get(key);
      if (!hand) held.set(key, hand = { gesture: ++gestures, timer: setTimeout(() => release(key), QUIET_SECONDS * 1000) });
      else if (hand.timer !== undefined) {
        clearTimeout(hand.timer);
        hand.timer = setTimeout(() => release(key), QUIET_SECONDS * 1000);
      }
      ramps.delete(key);
      flush(key, time);
      known.set(key, change.value);
      if (trimmed(key) && typeof change.value === 'number') {
        const base = recorded(key, time) ?? previous;
        if (typeof base === 'number') offsets.set(key, change.value - base);
      }
      if (inPass && recording && action(key) !== 'off' && action(key) !== 'read') {
        if (!writers.has(key)) {
          writers.set(key, { upTo: time, gesture: hand.gesture });
          if (trimmed(key)) trimWritten.add(key);
        }
        const value = trimmed(key) ? withOffset(key, recorded(key, time) ?? previous) : change.value;
        store.record({ ...change, value: value ?? change.value, was: change.was ?? previous }, time, hand.gesture);
      }
      tell();
    },

    touch(key, down) {
      if (!down) {
        release(key);
        return;
      }
      const hand = held.get(key);
      if (hand) {
        clearTimeout(hand.timer);
        delete hand.timer;
      } else held.set(key, { gesture: ++gestures });
      ramps.delete(key);
      if (recording && (action(key) === 'touch' || action(key) === 'latch')) startWriting(key, held.get(key)!.gesture);
      tell();
    },

    run() {
      if (recording) openPass();
      else learn();
      if (!clock.running) moveClock(() => clock.play());
      noteStart();
      follow();
      tell();
    },

    halt() {
      if (!inPass && clock.running) writeFallsBack();
      closePass(true, clock.time);
      if (clock.running) moveClock(() => clock.stop());
      tell();
    },

    abort() {
      if (!inPass && clock.running) writeFallsBack();
      closePass(false, clock.time);
      if (clock.running) moveClock(() => clock.stop());
      follow();
      tell();
    },

    subscribe(listener) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    }
  };
  return player;
}
