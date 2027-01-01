/*! Copyright (c) 2016 Tony Kuzub, contributor and maintainer (i@like.audio). Licensed under the Apache License, Version 2.0 (http://www.apache.org/licenses/LICENSE-2.0). Ward-Beck Systems is a trademark (Ward-Beck.com - Ward-Beck.ca). */
/**
 * What is worked out from a take, as plain functions: the time of day of each pass, and the trim layer.
 *
 * Time of day: take time holds at STOP and moves at a locate, while the time of day runs on. So each pass notes where
 * take second 0 lay on the clock while it ran, and an event is matched to the audio files by the start of its own pass.
 *
 * Ramps: a move that takes time (a fade of a snapshot recall) is one event with `over`; what plays on the way is worked
 * out here.
 *
 * Trim layer: offsets in decibels kept beside the recorded moves, each holding until the next. What plays is the move
 * plus the offset. Folding writes the sum into the moves and takes the layer away.
 */
import type { AutomationEvent, TakeFile, Track, TrimPoint, Value } from './model';

/** Time of day of take second 0 as pass `pass` saw it, in seconds since 1970 (null: not known). */
export const startOfPass = (take: Pick<TakeFile, 'started' | 'passStarts'>, pass: number): number | null =>
  take.passStarts?.[pass] ?? take.started;

/** Seconds from the take's start (time of day of its first pass) to when the event happened. */
export function timeFromStart(take: Pick<TakeFile, 'started' | 'passStarts'>, pass: number, time: number): number {
  const start = startOfPass(take, pass);
  return start === null || take.started === null ? time : Math.max(0, time + start - take.started);
}

/**
 * The value of a level at a time at or after its event: on the way from `was` to `value` while the ramp of the event
 * runs (`over` seconds from its time), else `value`.
 */
export function rampedValue(event: AutomationEvent, time: number): Value {
  const { over, value, was } = event;
  if (!over || typeof value !== 'number' || typeof was !== 'number' || time >= event.time + over) return value;
  return Math.round((was + (value - was) * Math.max(0, time - event.time) / over) * 1000) / 1000;
}

/** The trim offset that holds at a time; 0 before the first point and without a layer. */
export function trimAt(points: readonly TrimPoint[] | undefined, time: number): number {
  let offset = 0;
  for (const point of points ?? []) {
    if (point.time > time) break;
    offset = point.offset;
  }
  return offset;
}

/** A value with an offset on it, held inside the limits of its track. Anything but a number stays as it is. */
export function offsetValue<Given extends Value | undefined>(track: Pick<Track, 'minimum' | 'maximum'>, value: Given, offset: number): Given | number {
  if (!offset || typeof value !== 'number') return value;
  return Math.round(Math.min(track.maximum ?? Infinity, Math.max(track.minimum ?? -Infinity, value + offset)) * 1000) / 1000;
}

/** The track with its trim layer written into its moves. A track without a layer is given back unchanged. */
export function foldTrim(track: Track, nextNumber: () => number): Track {
  const points = track.trim;
  if (!points?.length || !track.events.length) return track;
  const events: AutomationEvent[] = track.events.map((event) => ({ ...event, value: offsetValue(track, event.value, trimAt(points, event.time)) }));
  for (const point of points) {
    if (track.events.some((event) => event.time === point.time)) continue;
    let held = track.events[0]!.value;
    for (const event of track.events) if (event.time <= point.time) held = event.value;
    events.push({ number: nextNumber(), pass: point.pass, time: point.time, value: offsetValue(track, held, point.offset), was: null, from: 'trim' });
  }
  events.sort((first, second) => first.time - second.time);
  const kept: AutomationEvent[] = [];
  for (const event of events) {
    const before = kept[kept.length - 1];
    if (before && before.value === event.value && event.over === undefined) continue;
    kept.push({ ...event, was: before ? before.value : event.value });
  }
  const { trim: folded, ...rest } = track;
  void folded;
  return { ...rest, events: kept };
}

/** The take with every trim layer folded in: what is played, for the exports that have no layer of their own. */
export function foldedTake(take: TakeFile): TakeFile {
  let number = 0;
  for (const track of take.tracks) for (const event of track.events) number = Math.max(number, event.number);
  return { ...take, tracks: take.tracks.map((track) => foldTrim(track, () => ++number)) };
}
