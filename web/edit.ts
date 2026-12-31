/*! Copyright (c) 2016 Tony Kuzub, contributor and maintainer (i@like.audio). Licensed under the Apache License, Version 2.0 (http://www.apache.org/licenses/LICENSE-2.0). Ward-Beck Systems is a trademark (Ward-Beck.com - Ward-Beck.ca). */
/**
 * The hand edits of the tracks, run inside store.edit. Each operation changes the Track list it is given and nothing
 * else. A range is from (inside) to to (outside); to may be Infinity (the whole rest of the take). The first event of
 * a track is its start preset: it stays first, and its value holds before it. A level event with `over` ramps in a
 * straight line from `was` to `value`. Note tracks hold separate notes, so they get no held values at range edges.
 * A refused edit throws an Error whose message is lettering for the face.
 */
import type { AutomationEvent, TakeFile, Track, Value } from './model';
import { trackKey } from './model.ts';

export interface Report {
  /** Tracks that are different afterwards. */
  tracks: number;
  /** Values that stopped at a minimum or a maximum. */
  clipped: number;
  /** Points taken away by thinning. */
  removed: number;
  /** Track keys that could not be found. */
  missing: string[];
}

interface Segment { start: Value; length: number; events: AutomationEvent[] }

const report = (): Report => ({ tracks: 0, clipped: 0, removed: 0, missing: [] });
const round = (value: number): number => Math.round(value * 1e6) / 1e6;
const stateful = (track: Track): boolean => track.kind !== 'note';

function checkRange(from: number, to: number, finite = false): void {
  if (!Number.isFinite(from) || from < 0 || Number.isNaN(to)) throw new Error('BAD TIME');
  if (to <= from) throw new Error('TO NOT AFTER FROM');
  if (finite && !Number.isFinite(to)) throw new Error('NEEDS FROM AND TO');
}

function selected(tracks: readonly Track[], keys: readonly string[]): Track[] {
  if (!keys.length) throw new Error('NO TRACK SELECTED');
  return keys.map((key) => {
    const track = tracks.find((each) => each.key === key);
    if (!track) throw new Error(`NO TRACK ${key}`);
    return track;
  });
}

/** Runs one change on each track and counts the tracks that came out different. */
function eachTrack(list: readonly Track[], result: Report, change: (track: Track) => void): Report {
  for (const track of list) {
    const before = JSON.stringify(track.events);
    change(track);
    if (JSON.stringify(track.events) !== before) result.tracks++;
  }
  return result;
}

let lastNumber = 0;
/** Event numbers above every number in the list. */
function numbered(tracks: readonly Track[]): void {
  lastNumber = 0;
  for (const track of tracks) for (const event of track.events) lastNumber = Math.max(lastNumber, event.number);
}

const made = (time: number, value: Value, pass: number): AutomationEvent =>
  ({ number: ++lastNumber, pass, time, value, was: value, from: 'editor' });

export function valueAt(track: Track, time: number): Value {
  let position = 0;
  while (position + 1 < track.events.length && track.events[position + 1].time <= time) position++;
  const event = track.events[position];
  if (position > 0 && track.kind === 'level' && event.over && time < event.time + event.over
    && typeof event.value === 'number' && typeof event.was === 'number') {
    return round(event.was + (event.value - event.was) * Math.max(0, time - event.time) / event.over);
  }
  return event.value;
}

/** A ramp that crosses the time becomes two ramps that meet there. */
function splitRamp(track: Track, time: number): void {
  if (track.kind !== 'level') return;
  let position = 0;
  while (position + 1 < track.events.length && track.events[position + 1].time < time) position++;
  const event = track.events[position];
  const end = event.time + (event.over ?? 0);
  if (position === 0 || end <= time) return;
  const middle = valueAt(track, time);
  const target = event.value;
  event.value = middle;
  event.over = round(time - event.time);
  if (track.events[position + 1]?.time === time) return;
  const rest: AutomationEvent = { ...event, number: ++lastNumber, time, value: target, was: middle, over: round(end - time) };
  track.events.splice(position + 1, 0, made(time, middle, event.pass), rest);
}

/** Makes sure the value is set at the time, ahead of anything that already starts there. */
function holdAt(track: Track, time: number, value: Value, pass: number): void {
  let position = 1;
  while (position < track.events.length && track.events[position].time < time) position++;
  const there = track.events[position];
  if (there && there.time === time && !there.over) return;
  track.events.splice(position, 0, made(time, value, pass));
}

/** Takes out points that change nothing, and sets every `was` to the value before it. */
function tidy(track: Track): void {
  const preset = track.events[0];
  preset.was = preset.value;
  const kept = [preset];
  for (let position = 1; position < track.events.length; position++) {
    const event = track.events[position];
    const before = kept[kept.length - 1];
    if (stateful(track)) {
      const next = track.events[position + 1];
      if (next && next.time === event.time && !next.over) continue;
      const stillRamping = kept.length > 1 && before.over !== undefined && event.time < before.time + before.over;
      if (event.value === before.value && !stillRamping) continue;
      event.was = before.value;
    }
    kept.push(event);
  }
  track.events = kept;
}

/** The range of a track as a piece that can be put anywhere. */
function cutOut(source: Track, from: number, to: number): Segment {
  const track = structuredClone(source);
  splitRamp(track, from);
  splitRamp(track, to);
  return {
    start: valueAt(track, from),
    length: to - from,
    events: track.events.slice(1).filter((event) => event.time >= from && event.time < to)
      .map((event) => ({ ...event, time: round(event.time - from) }))
  };
}

/** Puts a piece over a track at a time. What was there goes; after the piece the track is as before. */
function lay(track: Track, at: number, segment: Segment, pass: number, result: Report): void {
  const end = at + segment.length;
  const limit = (value: Value): Value => {
    if (typeof value !== 'number' || track.kind !== 'level') return value;
    const held = Math.min(track.maximum ?? Infinity, Math.max(track.minimum ?? -Infinity, value));
    if (held !== value) result.clipped++;
    return held;
  };
  const fresh = segment.events.map((event) => ({
    ...event, number: ++lastNumber, time: round(at + event.time), value: limit(event.value), was: limit(event.was)
  }));
  splitRamp(track, at);
  if (Number.isFinite(end)) splitRamp(track, end);
  const after = Number.isFinite(end) ? valueAt(track, end) : null;
  const preset = track.events[0];
  track.events = [preset, ...track.events.slice(1).filter((event) => event.time < at || event.time >= end)];
  if (stateful(track)) {
    if (Number.isFinite(end)) holdAt(track, end, after, pass);
    const start = limit(segment.start);
    if (at <= 0) {
      preset.time = 0;
      preset.value = start;
    } else {
      preset.time = Math.min(preset.time, at);
    }
  }
  let position = 1;
  while (position < track.events.length && track.events[position].time < at) position++;
  const head = stateful(track) && at > 0 ? [made(at, limit(segment.start), pass)] : [];
  track.events.splice(position, 0, ...head, ...fresh);
  if (!stateful(track)) track.events = [preset, ...track.events.slice(1).sort((one, other) => one.time - other.time)];
  tidy(track);
}

/** A block of automation that was copied or cut: one piece for each track. */
export interface Clip {
  /** True when a range of time was copied; false when the whole tracks were. */
  ranged: boolean;
  pieces: { source: Track; segment: Segment }[];
}

/** Copies the range of the tracks. Without a range (to not after from), the whole tracks. */
export function copyClip(tracks: readonly Track[], keys: readonly string[], from: number, to: number): Clip {
  const ranged = to > from;
  numbered(tracks);
  return {
    ranged,
    pieces: selected(tracks, keys).map((track) =>
      ({ source: structuredClone(track), segment: cutOut(track, ranged ? from : 0, ranged ? to : Infinity) }))
  };
}

const channelOf = (track: Track): string => `${track.address.device} ${track.address.id}`;

/**
 * Lays a copied block at a time. One piece goes on every chosen track of its kind. Otherwise the channels of the chosen
 * tracks take the channels of the block in turn, control for control; a control that has no track yet gets one.
 */
export function pasteClip(tracks: Track[], clip: Clip, keys: readonly string[], at: number, pass = 1): Report {
  if (!Number.isFinite(at) || at < 0) throw new Error('BAD TIME');
  if (!clip.pieces.length) throw new Error('NOTHING COPIED');
  const chosen = selected(tracks, keys);
  numbered(tracks);
  const result = report();
  const put = (track: Track, segment: Segment) => eachTrack([track], result, (each) => lay(each, at, segment, pass, result));
  const [first] = clip.pieces;
  if (clip.pieces.length === 1 && chosen.every((track) => track.kind === first!.source.kind)) {
    for (const track of chosen) put(track, first!.segment);
    return result;
  }
  const groups = [...new Set(clip.pieces.map((piece) => channelOf(piece.source)))]
    .map((channel) => clip.pieces.filter((piece) => channelOf(piece.source) === channel));
  const channels = [...new Set(chosen.map(channelOf))].map((channel) => chosen.find((track) => channelOf(track) === channel)!);
  let placed = 0;
  channels.forEach((channel, place) => {
    for (const { source, segment } of groups[place % groups.length]!) {
      if (source.address.device !== channel.address.device) continue;
      const address = { ...source.address, id: channel.address.id };
      let track = tracks.find((each) => each.key === trackKey(address));
      if (track && track.kind !== source.kind) continue;
      if (!track) {
        track = { ...structuredClone(source), key: trackKey(address), address, label: channel.label, events: [{ ...source.events[0]!, number: ++lastNumber, time: 0 }] };
        tracks.push(track);
        result.tracks++;
      }
      put(track, segment);
      placed++;
    }
  });
  if (!placed) throw new Error('NOTHING FITS THERE');
  return result;
}

/** Adds an amount to the levels of the range; switches and choices are left as they are. */
export function trim(tracks: Track[], keys: readonly string[], from: number, to: number, amount: number, pass = 1): Report {
  checkRange(from, to);
  if (!Number.isFinite(amount)) throw new Error('BAD AMOUNT');
  const levels = selected(tracks, keys).filter((track) => track.kind === 'level');
  if (!levels.length) throw new Error('NO LEVEL TRACK');
  numbered(tracks);
  const result = report();
  if (amount === 0) return result;
  return eachTrack(levels, result, (track) => {
    splitRamp(track, from);
    if (Number.isFinite(to)) {
      splitRamp(track, to);
      holdAt(track, to, valueAt(track, to), pass);
    }
    if (from > 0) {
      const start = valueAt(track, from);
      track.events[0].time = Math.min(track.events[0].time, from);
      holdAt(track, from, start, pass);
    }
    track.events.forEach((event, position) => {
      const inside = position === 0 ? from <= 0 : event.time >= from && event.time < to;
      if (!inside || typeof event.value !== 'number') return;
      const wanted = round(event.value + amount);
      event.value = Math.min(track.maximum ?? Infinity, Math.max(track.minimum ?? -Infinity, wanted));
      if (event.value !== wanted) result.clipped++;
    });
    tidy(track);
  });
}

/** What a trim would give, on copies: the tracks given are not touched. */
export function previewTrim(tracks: readonly Track[], keys: readonly string[], from: number, to: number, amount: number): Report & { preview: Track[] } {
  const preview = structuredClone(tracks) as Track[];
  const result = trim(preview, keys, from, to, amount);
  return { ...result, preview: preview.filter((track) => keys.includes(track.key)) };
}

/** Takes the moves of the range away: the value before the range holds through it. */
export function clearRange(tracks: Track[], keys: readonly string[], from: number, to: number, pass = 1): Report {
  checkRange(from, to);
  const list = selected(tracks, keys);
  numbered(tracks);
  return eachTrack(list, report(), (track) => {
    splitRamp(track, from);
    if (Number.isFinite(to)) splitRamp(track, to);
    const after = Number.isFinite(to) ? valueAt(track, to) : null;
    track.events = track.events.filter((event, position) => position === 0 || event.time < from || event.time >= to);
    if (stateful(track) && Number.isFinite(to)) holdAt(track, to, after, pass);
    tidy(track);
  });
}

/** Keeps only the range: the start preset becomes the value at its start. */
export function extract(tracks: Track[], keys: readonly string[], from: number, to: number): Report {
  checkRange(from, to);
  const list = selected(tracks, keys);
  numbered(tracks);
  return eachTrack(list, report(), (track) => {
    splitRamp(track, from);
    if (Number.isFinite(to)) splitRamp(track, to);
    const preset = track.events[0];
    if (stateful(track)) {
      preset.value = valueAt(track, from);
      preset.time = Math.min(preset.time, from);
    }
    track.events = [preset, ...track.events.slice(1).filter((event) => event.time >= from && event.time < to)];
    tidy(track);
  });
}

/** The range of one track laid over the same range of the others. */
export function copy(tracks: Track[], source: string, targets: readonly string[], from: number, to: number, pass = 1): Report {
  checkRange(from, to);
  const [original] = selected(tracks, [source]);
  const list = selected(tracks, targets.filter((key) => key !== source));
  if (list.some((track) => track.kind !== original.kind)) throw new Error('KINDS DIFFER');
  numbered(tracks);
  const segment = cutOut(original, from, to);
  const result = report();
  return eachTrack(list, result, (track) => lay(track, from, segment, pass, result));
}

/** Two tracks change places in the range. */
export function swap(tracks: Track[], keys: readonly string[], from: number, to: number, pass = 1): Report {
  checkRange(from, to);
  if (keys.length !== 2) throw new Error('SELECT TWO TRACKS');
  const [one, other] = selected(tracks, keys);
  if (one.kind !== other.kind) throw new Error('KINDS DIFFER');
  numbered(tracks);
  const first = cutOut(one, from, to);
  const second = cutOut(other, from, to);
  const result = report();
  return eachTrack([one, other], result, (track) => lay(track, from, track === one ? second : first, pass, result));
}

/** The range of the same tracks out of another take. A track this take does not have is added. */
export function merge(tracks: Track[], other: TakeFile, keys: readonly string[], from: number, to: number, pass = 1): Report {
  checkRange(from, to);
  if (!keys.length) throw new Error('NO TRACK SELECTED');
  const result = report();
  const found: { track: Track | undefined; source: Track }[] = [];
  for (const key of keys) {
    const source = other.tracks.find((each) => each.key === key);
    const track = tracks.find((each) => each.key === key);
    if (!source) result.missing.push(key);
    else if (track && track.kind !== source.kind) throw new Error('KINDS DIFFER');
    else found.push({ track, source });
  }
  if (!found.length) throw new Error('NOT IN THAT TAKE');
  numbered(tracks);
  for (const { track, source } of found) {
    const segment = cutOut(source, from, to);
    if (track) {
      eachTrack([track], result, (each) => lay(each, from, segment, pass, result));
      continue;
    }
    // A new track: its own preset holds up to the range, and after it.
    const added: Track = { ...structuredClone(source), events: [{ ...source.events[0], number: ++lastNumber, time: 0 }] };
    lay(added, from, segment, pass, result);
    tracks.push(added);
    result.tracks++;
  }
  return result;
}

/** The range again at another time, over what is there (a repeated chorus). */
export function splice(tracks: Track[], keys: readonly string[], from: number, to: number, target: number, pass = 1): Report {
  checkRange(from, to, true);
  if (!Number.isFinite(target) || target < 0) throw new Error('BAD TARGET');
  const list = selected(tracks, keys);
  numbered(tracks);
  const result = report();
  return eachTrack(list, result, (track) => lay(track, target, cutOut(track, from, to), pass, result));
}

/** The range moves to start at another time; where it was, the value before it holds. */
export function shift(tracks: Track[], keys: readonly string[], from: number, to: number, target: number, pass = 1): Report {
  checkRange(from, to, true);
  if (!Number.isFinite(target) || target < 0) throw new Error('BAD TARGET');
  const list = selected(tracks, keys);
  const result = report();
  if (target === from) return result;
  numbered(tracks);
  return eachTrack(list, result, (track) => {
    const segment = cutOut(track, from, to);
    clearRange([track], [track.key], from, to, pass);
    numbered(tracks);
    lay(track, target, segment, pass, result);
  });
}

/** The razor: the time of the range is removed and everything later comes earlier. */
export function cutTime(tracks: Track[], keys: readonly string[], from: number, to: number, pass = 1): Report {
  checkRange(from, to, true);
  const list = selected(tracks, keys);
  numbered(tracks);
  const length = to - from;
  return eachTrack(list, report(), (track) => {
    splitRamp(track, from);
    splitRamp(track, to);
    const after = valueAt(track, to);
    const [preset, ...rest] = track.events;
    if (preset.time > from) preset.time = Math.max(from, round(preset.time - length));
    track.events = [preset, ...rest.filter((event) => event.time < from || event.time >= to)
      .map((event) => (event.time >= to ? { ...event, time: round(event.time - length) } : event))];
    if (stateful(track)) {
      if (from <= 0) preset.value = after;
      else holdAt(track, from, after, pass);
    }
    tidy(track);
  });
}

/** The razor the other way: an empty stretch is put in, and the value holds through it. */
export function insertTime(tracks: Track[], keys: readonly string[], at: number, length: number): Report {
  if (!Number.isFinite(at) || at < 0 || !Number.isFinite(length) || length <= 0) throw new Error('BAD TIME');
  const list = selected(tracks, keys);
  numbered(tracks);
  return eachTrack(list, report(), (track) => {
    splitRamp(track, at);
    track.events = track.events.map((event, position) =>
      position > 0 && event.time >= at ? { ...event, time: round(event.time + length) } : event);
    tidy(track);
  });
}

/** Markers follow the razor when the whole mix is cut (a positive length puts time in, a negative one takes it out). */
export function moveMarkers(take: TakeFile, at: number, length: number): void {
  take.markers = take.markers
    .filter((marker) => length > 0 || marker.time < at || marker.time >= at - length)
    .map((marker) => (marker.time >= at ? { ...marker, time: round(marker.time + length) } : marker));
  // The recording and its notes go along when the cut is before it. A cut inside it does not cut the recording.
  if (take.recording && take.recording.start >= at) take.recording.start = Math.max(at, round(take.recording.start + length));
}

/**
 * Fewer points on the levels: inside one gesture, points closer than `spacing` seconds to the last kept one go.
 * The first and the last point of a gesture always stay; ramps, switches and notes are never thinned.
 */
export function thin(tracks: Track[], keys: readonly string[], from: number, to: number, spacing = 0.1): Report {
  checkRange(from, to);
  const list = selected(tracks, keys).filter((track) => track.kind === 'level');
  if (!list.length) throw new Error('NO LEVEL TRACK');
  const result = report();
  return eachTrack(list, result, (track) => {
    let kept = track.events[0];
    const events = track.events.filter((event, position) => {
      const next = track.events[position + 1];
      const drop = position > 0 && event.time >= from && event.time < to && !event.over
        && kept !== track.events[0] && kept.gesture === event.gesture && next !== undefined && next.gesture === event.gesture
        && event.time - kept.time < spacing;
      if (!drop) kept = event;
      else result.removed++;
      return !drop;
    });
    track.events = events;
    tidy(track);
  });
}
