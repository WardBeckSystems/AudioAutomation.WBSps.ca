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
 *   grow with the tick rate. It is written to the trim layer beside the moves (take.ts); the moves stay as they were.
 *   A write in another mode takes the layer away where it writes, so that what was written is what plays.
 * - `offsetType` 'absolute': the control goes back to the recording. 'relative': TRIM TOUCH keeps the offset until
 *   stop, and every trim offset written is carried on to the end of the take.
 */
import { GROUPS_OF_MODE, MODE_GROUPS, modeGroupOf, trackKey } from './model.ts';
import { offsetValue, rampedValue, trimAt } from './take.ts';
import type { AutomationEvent, Change, Clock, Mode, ModeGroup, Player, Source, Store, TrimPoint, Value } from './model';

export type AutomationPlayer = Player;

const QUIET_SECONDS = 0.5;
/** How long a value that was sent may come back from a source and be taken as our own. */
const ECHO_SECONDS = 2;
/** A step of the clock longer than this, or any step backward, is a locate. */
const LOCATE_SECONDS = 2;
/** Points of one touch that are no further apart than this are joined by a straight line in playback. */
const GLIDE_SECONDS = 0.5;
const hasTouch = (group: ModeGroup): boolean => GROUPS_OF_MODE.touch.includes(group);
/** A pointer that never came up again (its window went away) lets go after this long, in milliseconds. */
const LONGEST_HAND_MILLISECONDS = 60000;

/** One control that is being written in the open pass. */
interface Writer { upTo: number; gesture: number }
/** A released control on its way back to the recording. */
interface Ramp { from: Value; start: number }

const same = (first: Value | undefined, second: Value | undefined): boolean =>
  typeof first === 'number' && typeof second === 'number' ? Math.abs(first - second) < 0.05 : first === second;

export function createPlayer(store: Store, clock: Clock, sources: readonly Source[]): AutomationPlayer {
  const defaults = new Map<ModeGroup, Mode>(MODE_GROUPS.map((group) => [group, hasTouch(group) ? 'touch' : 'latch']));
  const chosen = new Map<string, Mode>();
  /** The last change seen of each control: its address, kind, limits and lettering. */
  const seen = new Map<string, Change>();
  /** What each control is now, as far as is known. */
  const known = new Map<string, Value>();
  const sent = new Map<string, { value: Value; until: number }[]>();
  /** Controls that a hand is on; `timer` is missing when the hand was told to us by `touch`. */
  const held = new Map<string, { gesture: number; timer?: ReturnType<typeof setTimeout>; pointer?: boolean }>();
  /** A pointer is down on a fader or knob of a console window; the timer lets go when it never comes up. */
  let pointer: ReturnType<typeof setTimeout> | undefined;
  let recallSafe: Player['recallSafe'] = () => false;
  const writers = new Map<string, Writer>();
  const ramps = new Map<string, Ramp>();
  const offsets = new Map<string, number>();
  /** Keys whose offset went into the open pass. */
  const trimWritten = new Set<string>();
  /** The trim layers as they were when the pass opened. */
  let layers = new Map<string, TrimPoint[]>();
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
    const level = description(key)?.kind === 'level';
    for (const [position, event] of events.entries()) {
      if (event.time > time) break;
      value = level && position > 0 ? rampedValue(event, time) : event.value;
    }
    return value;
  };

  const limited = (key: string, value: number): number => {
    const { minimum = -Infinity, maximum = Infinity } = description(key) ?? {};
    return Math.round(Math.min(maximum, Math.max(minimum, value)) * 1000) / 1000;
  };
  /** The trim layer's offset at a time, as it was before the open pass. */
  const layerAt = (key: string, time: number): number => trimAt(inPass ? layers.get(key) : store.track(key)?.trim, time);
  /** A recorded value with the trim offset of this control on it: the hand's in a trim mode, else the layer's. */
  const withOffset = (key: string, value: Value | undefined, time: number): Value | undefined =>
    offsetValue(description(key) ?? {}, value, (trimmed(key) ? offsets.get(key) : undefined) ?? layerAt(key, time));
  /** The offset that a trim mode writes now. */
  const offsetNow = (key: string, time: number): number => offsets.get(key) ?? layerAt(key, time);

  const write = (key: string, value: Value | undefined, time: number, gesture?: number): void => {
    const change = description(key);
    if (!change || value === undefined) return;
    store.record({ ...change, value, was: recorded(key, time) ?? change.was }, time, gesture);
  };

  /** Writes a writing control up to a time: the hand on the moves, or in a trim mode the offset on the layer. */
  const flush = (key: string, time: number): void => {
    const writer = writers.get(key);
    if (!writer || time < writer.upTo) return;
    if (trimmed(key)) store.recordTrim(key, offsetNow(key, time), time);
    else {
      for (const event of before.get(key) ?? []) {
        if (event.time <= writer.upTo || event.time > time) continue;
        write(key, known.get(key), event.time, writer.gesture);
      }
      if (layers.has(key)) store.recordTrim(key, 0, time);
    }
    writer.upTo = time;
  };

  /** The first write of a writer, at the time it starts. */
  const writeNow = (key: string, time: number, gesture: number): void => {
    if (trimmed(key)) store.recordTrim(key, offsetNow(key, time), time);
    else {
      write(key, known.get(key), time, gesture);
      if (layers.has(key)) store.recordTrim(key, 0, time);
    }
  };

  const startWriting = (key: string, gesture: number): void => {
    if (!inPass || writers.has(key) || description(key)?.kind === 'note') return;
    ramps.delete(key);
    writers.set(key, { upTo: clock.time, gesture });
    if (trimmed(key)) trimWritten.add(key);
    writeNow(key, clock.time, gesture);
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
    // A command of the journal of the Audio Tap that names no control is there to be read (web/tap-journal.ts).
    if (change.address.id.startsWith('JOURNAL.')) return false;
    if (change.momentary && !talkArmed) return false;
    if (recallSafe(change.address)) return false;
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
        drive(key, withOffset(key, glided(key, time, recorded(key, time)), time));
        continue;
      }
      const progress = returnSeconds > 0 ? (time - ramp.start) / returnSeconds : 1;
      const target = withOffset(key, recorded(key, time), time);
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
    const trims = trimmed(key);
    if (trims && action(key) === 'touch') offsets.delete(key);
    if (wrote) {
      // A track with no earlier recording keeps the value of the hand; a trim goes back to the layer as it was.
      if (trims) store.recordTrim(key, offsetNow(key, clock.time), clock.time);
      else write(key, recorded(key, clock.time), clock.time);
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
    layers = new Map();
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
    layers = new Map(store.tracks().filter((track) => track.trim).map((track) => [track.key, track.trim!.slice()]));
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
        if (!trimmed(key)) write(key, known.get(key), end, writer.gesture);
      }
      if (player.offsetType === 'relative') {
        for (const key of trimWritten) {
          // The difference that the hand made is carried on to the later points of the layer; its last value holds.
          const carried = offsetNow(key, end) - layerAt(key, end);
          store.recordTrim(key, offsetNow(key, end), end);
          for (const point of layers.get(key) ?? []) if (point.time > end) store.recordTrim(key, point.offset + carried, point.time);
        }
      } else {
        for (const key of trimWritten) store.recordTrim(key, layerAt(key, end), end);
      }
      // No note hangs after the pass: what sounds ends here.
      for (const track of store.tracks()) {
        const last = track.events[track.events.length - 1];
        if (track.kind === 'note' && last && last.pass > 0 && last.value !== null && last.time <= end) {
          write(track.key, null, end);
        }
      }
      store.commitPass();
    } else store.abortPass();
    forgetPass();
    writeFallsBack();
  };

  /** A run is over: WRITE goes back to TOUCH, or to READ where there is no TOUCH. */
  const writeFallsBack = (): void => {
    const after = (value: Mode, group: ModeGroup): Mode =>
      value === 'write' ? (hasTouch(group) ? 'touch' : 'read')
        : value === 'trim-write' ? (GROUPS_OF_MODE['trim-touch'].includes(group) ? 'trim-touch' : 'trim-read')
        : value;
    for (const [group, value] of defaults) defaults.set(group, after(value, group));
    for (const [key, value] of chosen) chosen.set(key, after(value, groupOf(key) ?? 'fader'));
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
    get recallSafe() { return recallSafe; },
    set recallSafe(test: Player['recallSafe']) { recallSafe = test; },
    hand(down) {
      clearTimeout(pointer);
      pointer = down ? setTimeout(() => player.hand(false), LONGEST_HAND_MILLISECONDS) : undefined;
      if (down) return;
      for (const [key, hand] of [...held]) if (hand.pointer) release(key);
    },
    offsetType: 'absolute',
    following: false,
    safes: new Safes(),
    mode,
    writing: (key) => writers.has(key),

    setMode(keys, group, value) {
      const allowed = GROUPS_OF_MODE[value];
      if (keys === 'all') {
        // A mode that a kind does not have is not given to it.
        const groups = (group === 'every' ? MODE_GROUPS : [group]).filter((each) => allowed.includes(each));
        for (const each of groups) defaults.set(each, value);
        for (const key of [...chosen.keys()]) if (groups.includes(groupOf(key) ?? 'fader')) chosen.delete(key);
      } else {
        for (const key of keys) {
          const kind = groupOf(key);
          if ((group === 'every' || kind === group) && (!kind || allowed.includes(kind))) chosen.set(key, value);
        }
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
      /* An instrument measures all the time: that starts no take. */
      if (change.isReading && !clock.running) {
        known.set(key, change.value);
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
      if (change.kind === 'note' || change.from === 'note-finder' || change.isReading) {
        known.set(key, change.value);
        if (inPass && recording && mode(key) !== 'off') store.record(change, time);
        return;
      }

      let hand = held.get(key);
      if (!hand && pointer !== undefined) held.set(key, hand = { gesture: ++gestures, pointer: true });
      else if (!hand) held.set(key, hand = { gesture: ++gestures, timer: setTimeout(() => release(key), QUIET_SECONDS * 1000) });
      else if (hand.timer !== undefined) {
        clearTimeout(hand.timer);
        hand.timer = setTimeout(() => release(key), QUIET_SECONDS * 1000);
      }
      ramps.delete(key);
      flush(key, time);
      known.set(key, change.value);
      if (trimmed(key) && typeof change.value === 'number') {
        const base = recorded(key, time) ?? previous;
        if (typeof base === 'number') offsets.set(key, Math.round((change.value - base) * 1000) / 1000);
      }
      if (inPass && recording && action(key) !== 'off' && action(key) !== 'read') {
        if (!writers.has(key)) {
          writers.set(key, { upTo: time, gesture: hand.gesture });
          if (trimmed(key)) trimWritten.add(key);
        }
        if (trimmed(key)) store.recordTrim(key, offsetNow(key, time), time);
        else {
          store.record({ ...change, was: change.was ?? previous }, time, hand.gesture);
          if (layers.has(key)) store.recordTrim(key, 0, time);
        }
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
