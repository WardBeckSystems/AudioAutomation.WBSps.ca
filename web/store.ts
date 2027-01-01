/*! Copyright (c) 2016 Tony Kuzub, contributor and maintainer (i@like.audio). Licensed under the Apache License, Version 2.0 (http://www.apache.org/licenses/LICENSE-2.0). Ward-Beck Systems is a trademark (Ward-Beck.com - Ward-Beck.ca). */
/**
 * The take: tracks and their events, record passes, undo and redo, and the journal that brings it back after a reload.
 *
 * Track objects and event arrays are copied before they are written whenever an undo step or the read list of a pass
 * still holds them; event objects are never changed, only replaced.
 */
import { trackKey } from './model.ts';
import { offsetValue, rampedValue, trimAt } from './take.ts';
import type { AutomationEvent, Change, Store, TakeFile, Track, Value } from './model';

/** The store, with one thing the shared contract lacks. */
export interface PassStore extends Store {
  /** A released TOUCH control: the next write of this track in the open pass starts a new stretch, so the recording
   *  between the release and that write stays. */
  endStretch(key: string): void;
}

type Meta = Omit<TakeFile, 'format' | 'version' | 'tracks' | 'passStarts'> & { passStarts: Record<number, number> };
interface TrackChange { key: string; before?: Track; after?: Track }
interface Step {
  label: string;
  changes: TrackChange[];
  orderBefore: string[];
  orderAfter: string[];
  metaBefore: Partial<Meta>;
  metaAfter: Partial<Meta>;
}
interface Pass {
  number: number;
  /** The read list: each written track as it was (undefined: the pass started it). */
  originals: Map<string, Track | undefined>;
  stretches: Map<string, { to: number }>;
  trimStretches: Map<string, { to: number }>;
  orderBefore: string[];
  /** The markers as the pass found them; adding one makes a new list. */
  markersBefore: Meta['markers'];
  /** This pass noted the start of the take; `frameRate` was the take's before. */
  noted?: { frameRate: number };
}

const DATABASE = 'wbs-automation';
/** Events in one journal record, so that a growing track rewrites only its end. */
const CHUNK = 1000;
const QUIET_MILLISECONDS = 800;
const LONGEST_WAIT_MILLISECONDS = 4000;
const UNDO_LIMIT = 200;

const emptyMeta = (): Meta => ({ project: '', title: '', comment: '', started: null, frameRate: 30, passes: 0, passStarts: {}, markers: [], sets: {} });
/** A take of an older file has no start of each pass. */
const copyMeta = (meta: Omit<Meta, 'passStarts'> & Pick<TakeFile, 'passStarts'>): Meta => ({
  project: meta.project, title: meta.title, comment: meta.comment, started: meta.started, frameRate: meta.frameRate,
  passes: meta.passes,
  passStarts: { ...meta.passStarts },
  markers: meta.markers.map((marker) => ({ ...marker })),
  sets: Object.fromEntries(Object.entries(meta.sets).map(([name, members]) => [name, [...members]])),
  ...(meta.recording ? { recording: { ...meta.recording } } : {})
});

/** How many events are at or before a time (binary search). */
function countUpTo(events: readonly AutomationEvent[], time: number): number {
  let low = 0;
  let high = events.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (events[middle].time <= time) low = middle + 1;
    else high = middle;
  }
  return low;
}

function sameFields(first: object, second: object): boolean {
  const names = Object.keys(first);
  return names.length === Object.keys(second).length
    && names.every((name) => (first as Record<string, unknown>)[name] === (second as Record<string, unknown>)[name]);
}

export function createStore(): PassStore {
  let meta = emptyMeta();
  let list: Track[] = [];
  const byKey = new Map<string, Track>();
  /** Tracks nothing else holds: they may be written in place. */
  let owned = new WeakSet<Track>();
  let nextNumber = 1;
  let pass: Pass | null = null;
  let undoSteps: Step[] = [];
  let redoSteps: Step[] = [];
  const listeners = new Set<() => void>();
  let noticePending = false;
  const journal = createJournal(
    () => meta,
    () => list.map((track) => track.key),
    (key) => byKey.get(key));

  function notify(): void {
    journal.schedule();
    if (noticePending) return;
    noticePending = true;
    const send = () => {
      noticePending = false;
      listeners.forEach((listener) => listener());
    };
    // A hidden page gets no animation frames.
    if (typeof requestAnimationFrame === 'function' && !document.hidden) requestAnimationFrame(send);
    else queueMicrotask(send);
  }

  function place(tracks: Track[]): void {
    list = tracks;
    byKey.clear();
    for (const track of list) byKey.set(track.key, track);
  }

  function writable(track: Track): Track {
    if (owned.has(track)) return track;
    const copy = { ...track, events: track.events.slice(), ...(track.trim ? { trim: track.trim.slice() } : {}) };
    list[list.indexOf(track)] = copy;
    byKey.set(copy.key, copy);
    owned.add(copy);
    return copy;
  }

  function record(change: Change, time: number, gesture?: number): AutomationEvent | null {
    const key = trackKey(change.address);
    const at = Math.max(0, time);
    const { value } = change;
    let track = byKey.get(key);
    let started = false;
    if (!track) {
      if (change.was !== undefined && change.was === value && change.over === undefined) return null;
      // With nothing known about before, a note starts from silence and a control from where it is.
      const before: Value = change.was !== undefined ? change.was : change.kind === 'note' || change.momentary ? null : value;
      track = {
        key, address: { ...change.address }, kind: change.kind, label: change.label ?? '',
        events: [{ number: nextNumber++, pass: 0, time: 0, value: before, was: before, from: change.from }]
      };
      if (change.unit !== undefined) track.unit = change.unit;
      if (change.minimum !== undefined) track.minimum = change.minimum;
      if (change.maximum !== undefined) track.maximum = change.maximum;
      if (change.momentary !== undefined) track.momentary = change.momentary;
      if (pass) pass.originals.set(key, undefined);
      list.push(track);
      byKey.set(key, track);
      owned.add(track);
      journal.touch(key, 0);
      started = true;
    } else if (pass && !pass.originals.has(key)) {
      pass.originals.set(key, track);
      owned.delete(track);
    }

    let erased = false;
    let stretch = pass?.stretches.get(key);
    if (pass) {
      // A first write, or one behind the last (the tape was wound back), starts a new stretch.
      const fresh = !stretch || at < stretch.to;
      const events = track.events;
      let first = countUpTo(events, fresh ? at : stretch!.to);
      if (fresh) while (first > 1 && events[first - 1].time === at && events[first - 1].pass !== pass.number) first--;
      first = Math.max(1, first);
      const end = countUpTo(events, at);
      if (end > first) {
        track = writable(track);
        track.events.splice(first, end - first);
        journal.touch(key, first);
        erased = true;
      }
      if (!stretch) pass.stretches.set(key, stretch = { to: at });
      stretch.to = at;
    }

    const index = Math.max(1, countUpTo(track.events, at));
    const before = track.events[index - 1];
    const overEnded = change.over !== undefined && before.over !== undefined && at >= before.time + before.over;
    const unchanged = !started && before.value === value && !overEnded;

    let event: AutomationEvent | null = null;
    if (!unchanged) {
      track = writable(track);
      event = { number: nextNumber++, pass: pass?.number ?? 0, time: at, value, was: before.value, from: change.from };
      if (change.over !== undefined) event.over = change.over;
      if (gesture !== undefined) event.gesture = gesture;
      if (index === track.events.length) track.events.push(event);
      else track.events.splice(index, 0, event);
      journal.touch(key, index);
    }
    // The event after the written place now follows a different value.
    const follower = event ? index + 1 : index;
    const next = track.events[follower];
    const now = event ? value : before.value;
    if (next && (event || erased) && next.was !== now) {
      track = writable(track);
      track.events[follower] = { ...next, was: now };
      journal.touch(key, follower);
    }
    if (change.label !== undefined && change.label !== track.label) {
      track = writable(track);
      track.label = change.label;
      journal.touch(key, track.events.length);
    }
    if (event || erased || started) {
      redoSteps = [];
      notify();
    }
    return event;
  }

  function recordTrim(key: string, offset: number, time: number): void {
    let track = byKey.get(key);
    if (!pass || !track) return;
    const at = Math.max(0, time);
    const amount = Math.round(offset * 1000) / 1000;
    let stretch = pass.trimStretches.get(key);
    const points = track.trim ?? [];
    // A first write, or one behind the last, starts a new stretch: only a point at this very time gives way.
    const from = !stretch || at < stretch.to ? points.filter((point) => point.time < at).length : points.filter((point) => point.time <= stretch!.to).length;
    const to = points.filter((point) => point.time <= at).length;
    const before = trimAt(points.slice(0, from), at);
    if (!stretch) pass.trimStretches.set(key, stretch = { to: at });
    stretch.to = at;
    const added = before === amount ? [] : [{ time: at, offset: amount, pass: pass.number }];
    if (to - from === 0 && !added.length) return;
    if (to - from === 1 && added.length && points[from]!.time === at && points[from]!.offset === amount) return;
    if (!pass.originals.has(key)) {
      pass.originals.set(key, track);
      owned.delete(track);
    }
    track = writable(track);
    const next = track.trim ?? [];
    next.splice(from, Math.max(0, to - from), ...added);
    if (next.length) track.trim = next;
    else delete track.trim;
    journal.touch(key, track.events.length);
    redoSteps = [];
    notify();
  }

  /** Keeps a step for undo, from the tracks before to the tracks now. */
  function keep(label: string, befores: Map<string, Track | undefined>, orderBefore: string[], metaBefore: Meta): boolean {
    const changes: TrackChange[] = [];
    for (const [key, before] of befores) {
      const after = byKey.get(key);
      if (before === after) continue;
      changes.push({ key, before, after });
      // The step holds both: they are copied before the next write.
      if (before) owned.delete(before);
      if (after) owned.delete(after);
    }
    const step: Step = { label, changes, orderBefore, orderAfter: list.map((track) => track.key), metaBefore: {}, metaAfter: {} };
    let metaChanged = false;
    // Both sides: the recording is not in every take.
    for (const name of Object.keys({ ...metaBefore, ...meta }) as (keyof Meta)[]) {
      if (JSON.stringify(metaBefore[name]) === JSON.stringify(meta[name])) continue;
      Object.assign(step.metaBefore, { [name]: metaBefore[name] });
      Object.assign(step.metaAfter, { [name]: meta[name] });
      metaChanged = true;
    }
    if (!changes.length && !metaChanged) return false;
    undoSteps.push(step);
    if (undoSteps.length > UNDO_LIMIT) undoSteps.shift();
    redoSteps = [];
    return true;
  }

  function apply(step: Step, backwards: boolean): void {
    const tracks = new Map(byKey);
    for (const change of step.changes) {
      const track = backwards ? change.before : change.after;
      if (track) tracks.set(change.key, track);
      else tracks.delete(change.key);
      journal.touch(change.key, 0);
    }
    const order = new Set([...(backwards ? step.orderBefore : step.orderAfter), ...tracks.keys()]);
    place([...order].flatMap((key) => tracks.get(key) ?? []));
    meta = copyMeta({ ...meta, ...(backwards ? step.metaBefore : step.metaAfter) });
  }

  function beginPass(): number {
    if (pass) return pass.number;
    meta.passes++;
    pass = { number: meta.passes, originals: new Map(), stretches: new Map(), trimStretches: new Map(), orderBefore: list.map((track) => track.key), markersBefore: meta.markers };
    return pass.number;
  }

  function setStart(started: number, frameRate: number): void {
    if (!pass || !Number.isFinite(started) || meta.passStarts[pass.number] !== undefined) return;
    if (meta.started === null) {
      // A take that already holds moves keeps what it has: their times were counted from another second 0.
      if (pass.orderBefore.length) return;
      pass.noted = { frameRate: meta.frameRate };
      meta.started = started;
      meta.frameRate = frameRate;
    }
    meta.passStarts[pass.number] = started;
    notify();
  }

  /** A marker stays whatever becomes of its pass, and its time is counted from the start: the start stays with it. */
  const marked = (done: Pass): boolean => meta.markers !== done.markersBefore;

  /** Takes back the start that a pass noted, when the pass keeps nothing. */
  function forgetStart(done: Pass): void {
    if (!done.noted || marked(done)) return;
    meta.started = null;
    meta.frameRate = done.noted.frameRate;
  }

  function commitPass(): void {
    if (!pass) return;
    const done = pass;
    pass = null;
    if (![...done.originals].some(([key, original]) => byKey.get(key) !== original)) delete meta.passStarts[done.number];
    const metaBefore = copyMeta(meta);
    delete metaBefore.passStarts[done.number];
    // A pass that wrote nothing is not counted.
    if (!keep(`PASS ${done.number}`, done.originals, done.orderBefore, metaBefore)) {
      meta.passes--;
      forgetStart(done);
    } else {
      const step = undoSteps[undoSteps.length - 1];
      step.metaBefore.passes = done.number - 1;
      step.metaAfter.passes = done.number;
      if (done.noted && !marked(done)) {
        Object.assign(step.metaBefore, { started: null, frameRate: done.noted.frameRate });
        Object.assign(step.metaAfter, { started: meta.started, frameRate: meta.frameRate });
      }
    }
    notify();
  }

  function abortPass(): void {
    if (!pass) return;
    const done = pass;
    pass = null;
    for (const [key, original] of done.originals) {
      const current = byKey.get(key)!;
      if (original) list[list.indexOf(current)] = original;
      else list.splice(list.indexOf(current), 1);
      journal.touch(key, 0);
    }
    place(list);
    meta.passes = done.number - 1;
    delete meta.passStarts[done.number];
    forgetStart(done);
    notify();
  }

  function edit(label: string, mutate: (tracks: Track[], take: TakeFile) => void): void {
    commitPass();
    const orderBefore = list.map((track) => track.key);
    const metaBefore = copyMeta(meta);
    const befores = new Map<string, Track | undefined>(byKey);
    const sources = new Map<AutomationEvent, AutomationEvent>();
    const copies = list.map((track) => ({
      ...track,
      address: { ...track.address },
      ...(track.trim ? { trim: track.trim.map((point) => ({ ...point })) } : {}),
      events: track.events.map((event) => {
        const copy = { ...event };
        sources.set(copy, event);
        return copy;
      })
    }));
    const take: TakeFile = { format: 'wbs-automation', version: 1, ...copyMeta(meta), tracks: copies };
    mutate(copies, take);

    const result = new Map<string, Track>();
    for (const track of take.tracks === copies ? copies : take.tracks) {
      const same = result.get(track.key);
      if (same) same.events = same.events.concat(track.events);
      else result.set(track.key, track);
    }
    const numbers = new Set<number>();
    const tracks: Track[] = [];
    for (const [key, track] of result) {
      if (!track.events.length) continue;
      track.events.sort((first, second) => first.time - second.time);
      let value = track.events[0].was;
      const events = track.events.map((event, index) => {
        let next = event;
        if (index && next.was !== value) next = { ...next, was: value };
        if (!(next.number > 0) || numbers.has(next.number)) next = { ...next, number: nextNumber++ };
        nextNumber = Math.max(nextNumber, next.number + 1);
        numbers.add(next.number);
        value = next.value;
        const source = sources.get(event);
        return source && sameFields(next, source) ? source : next;
      });
      const before = befores.get(key);
      if (track.trim && !track.trim.length) delete track.trim;
      const untouched = before !== undefined
        && JSON.stringify(track.trim) === JSON.stringify(before.trim)
        && events.length === before.events.length && events.every((event, index) => event === before.events[index])
        && sameFields({ ...track, ...track.address, address: 0, events: 0, trim: 0 }, { ...before, ...before.address, address: 0, events: 0, trim: 0 });
      tracks.push(untouched ? before : { ...track, events });
      if (!untouched) journal.touch(key, 0);
    }
    place(tracks);
    for (const track of tracks) if (!befores.has(track.key)) befores.set(track.key, undefined);
    for (const key of befores.keys()) if (!byKey.has(key)) journal.touch(key, 0);
    meta = copyMeta(take);
    if (keep(label, befores, orderBefore, metaBefore)) notify();
  }

  function step(from: Step[], to: Step[], backwards: boolean): string | null {
    commitPass();
    const next = from.pop();
    if (!next) return null;
    apply(next, backwards);
    to.push(next);
    notify();
    return next.label;
  }

  function reset(tracks: Track[], next: Meta): void {
    for (const key of byKey.keys()) journal.touch(key, 0);
    pass = null;
    owned = new WeakSet();
    undoSteps = [];
    redoSteps = [];
    place(tracks);
    for (const track of list) {
      journal.touch(track.key, 0);
      for (const event of track.events) nextNumber = Math.max(nextNumber, event.number + 1);
    }
    meta = next;
  }

  const fromFile = (tracks: readonly Track[]): Track[] => tracks.map((track) => ({
    ...track,
    address: { ...track.address },
    events: track.events.slice().sort((first, second) => first.time - second.time),
    ...(track.trim?.length ? { trim: track.trim.map((point) => ({ ...point })).sort((first, second) => first.time - second.time) } : {})
  }));

  journal.restore((saved, tracks) => {
    // Changes that arrived while the journal was read follow on from the restored tracks.
    const arrived = list;
    const merged = new Map(fromFile(tracks).map((track) => [track.key, track]));
    for (const track of merged.values()) for (const event of track.events) nextNumber = Math.max(nextNumber, event.number + 1);
    for (const track of arrived) {
      const old = merged.get(track.key);
      if (!old) merged.set(track.key, track);
      else {
        old.events = old.events.concat(track.events.slice(1).map((event) => ({ ...event, number: nextNumber++ })))
          .sort((first, second) => first.time - second.time);
      }
    }
    const passes = Math.max(saved.passes, meta.passes);
    place([...merged.values()]);
    meta = { ...copyMeta(saved), passes };
    for (const track of arrived) journal.touch(track.key, 0);
    notify();
  });

  return {
    tracks: () => list,
    track: (key) => byKey.get(key),
    take: () => ({ format: 'wbs-automation', version: 1, ...copyMeta(meta), tracks: list.slice() }),
    load(file) {
      if (file?.format !== 'wbs-automation' || file.version !== 1 || !Array.isArray(file.tracks)) {
        throw new Error('NOT AN AUTOMATION TAKE');
      }
      journal.abandonRestore();
      reset(fromFile(file.tracks), copyMeta({ ...emptyMeta(), ...file }));
      notify();
    },
    record,
    recordTrim,
    playedAt(key, time) {
      const track = byKey.get(key);
      const value = this.valueAt(key, time);
      if (!track || value === undefined) return value;
      const points = pass?.originals.has(key) ? pass.originals.get(key)?.trim : track.trim;
      return offsetValue(track, value, trimAt(points, time));
    },
    valueAt(key, time) {
      let events = byKey.get(key)?.events;
      // Playback follows the read list while a pass builds the write list.
      if (events && pass?.originals.has(key)) events = pass.originals.get(key)?.events ?? events.slice(0, 1);
      if (!events?.length) return undefined;
      const position = Math.max(0, countUpTo(events, time) - 1);
      // A level on its way along a ramp (a fade of a recall) is where the ramp has it.
      return position > 0 && byKey.get(key)!.kind === 'level' ? rampedValue(events[position], time) : events[position].value;
    },
    beginPass,
    setStart,
    commitPass,
    abortPass,
    get passOpen() { return pass !== null; },
    endStretch(key) { pass?.stretches.delete(key); },
    addMarker(marker) {
      meta.markers = [...meta.markers, { ...marker, ...(pass && meta.passStarts[pass.number] !== undefined ? { started: meta.passStarts[pass.number] } : {}) }].sort((first, second) => first.time - second.time);
      notify();
    },
    flush: () => journal.flush(),
    edit,
    undo: () => step(undoSteps, redoSteps, true),
    redo: () => step(redoSteps, undoSteps, false),
    clear() {
      journal.abandonRestore();
      edit('CLEAR', (tracks, take) => {
        tracks.length = 0;
        take.markers = [];
        take.sets = {};
        take.passes = 0;
        take.passStarts = {};
        take.started = null;
        delete take.recording;
      });
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    }
  };
}

/**
 * The journal in IndexedDB (the browser's own database): one record for the take, one head for each track and its
 * events in chunks. Only what changed is written. Without IndexedDB (node) it does nothing.
 */
function createJournal(meta: () => Meta, order: () => string[], track: (key: string) => Track | undefined) {
  const available = typeof indexedDB !== 'undefined';
  /** Track key to the first event that must be written again. */
  let dirty = new Map<string, number>();
  let database: IDBDatabase | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let waitingSince = 0;
  let restoring = available;
  let abandoned = false;

  const finished = (transaction: IDBTransaction) => new Promise<void>((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onerror = transaction.onabort = () => reject(transaction.error);
  });
  const answer = <Result>(request: IDBRequest<Result>) => new Promise<Result>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });

  const open: Promise<IDBDatabase | null> = !available ? Promise.resolve(null) : new Promise((resolve) => {
    const request = indexedDB.open(DATABASE, 1);
    request.onupgradeneeded = () => {
      for (const name of ['take', 'heads', 'chunks']) request.result.createObjectStore(name);
    };
    request.onsuccess = () => resolve(database = request.result);
    request.onerror = () => resolve(null);
  });

  function write(): void {
    clearTimeout(timer);
    timer = undefined;
    waitingSince = 0;
    if (!database || restoring) return;
    const writing = dirty;
    dirty = new Map();
    try {
      const transaction = database.transaction(['take', 'heads', 'chunks'], 'readwrite');
      const heads = transaction.objectStore('heads');
      const chunks = transaction.objectStore('chunks');
      transaction.objectStore('take').put({ ...meta(), order: order() }, 'now');
      for (const [key, from] of writing) {
        const current = track(key);
        const count = current ? Math.ceil(current.events.length / CHUNK) : 0;
        if (current) {
          heads.put({ ...current, events: [] }, key);
          for (let number = Math.floor(from / CHUNK); number < count; number++) {
            chunks.put({ key, number, events: current.events.slice(number * CHUNK, (number + 1) * CHUNK) }, [key, number]);
          }
        } else heads.delete(key);
        chunks.delete(IDBKeyRange.bound([key, count], [key, Number.MAX_SAFE_INTEGER]));
      }
      finished(transaction).catch((error) => failed(writing, error));
    } catch (error) {
      failed(writing, error);
    }
  }

  function failed(writing: Map<string, number>, error: unknown): void {
    for (const [key, from] of writing) dirty.set(key, Math.min(from, dirty.get(key) ?? from));
    console.warn('THE TAKE COULD NOT BE JOURNALLED', error);
  }

  function schedule(): void {
    if (!available) return;
    const now = Date.now();
    waitingSince ||= now;
    clearTimeout(timer);
    timer = setTimeout(write, Math.max(0, Math.min(QUIET_MILLISECONDS, waitingSince + LONGEST_WAIT_MILLISECONDS - now)));
  }

  if (available && typeof addEventListener === 'function') addEventListener('pagehide', write);

  return {
    schedule,
    flush: write,
    touch(key: string, from: number): void {
      if (available) dirty.set(key, Math.min(from, dirty.get(key) ?? from));
    },
    abandonRestore(): void { abandoned = true; },
    restore(give: (saved: Meta, tracks: Track[]) => void): void {
      if (!available) return;
      void open.then(async (opened) => {
        if (!opened) return;
        const transaction = opened.transaction(['take', 'heads', 'chunks'], 'readonly');
        const [saved, heads, chunks] = await Promise.all([
          answer<(Meta & { order: string[] }) | undefined>(transaction.objectStore('take').get('now')),
          answer<Track[]>(transaction.objectStore('heads').getAll()),
          answer<{ key: string; number: number; events: AutomationEvent[] }[]>(transaction.objectStore('chunks').getAll())
        ]);
        restoring = false;
        if (!saved) return;
        if (abandoned) {
          // Another take replaced the journalled one before it was read: what it held is removed.
          for (const head of heads) if (!dirty.has(head.key)) dirty.set(head.key, 0);
          return;
        }
        const tracks = new Map(heads.map((head) => [head.key, { ...head, events: [] as AutomationEvent[] }]));
        for (const chunk of chunks.sort((first, second) => first.number - second.number)) {
          const target = tracks.get(chunk.key);
          if (target) target.events = target.events.concat(chunk.events);
        }
        give(saved, saved.order.flatMap((key) => tracks.get(key) ?? []));
      }).catch((error) => console.warn('THE JOURNAL COULD NOT BE READ', error))
        .finally(() => {
          restoring = false;
          if (dirty.size) schedule();
        });
    }
  };
}
