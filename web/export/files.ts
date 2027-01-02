/*! Copyright (c) 2016 Tony Kuzub, contributor and maintainer (i@like.audio). Licensed under the Apache License, Version 2.0 (http://www.apache.org/licenses/LICENSE-2.0). Ward-Beck Systems is a trademark (Ward-Beck.com - Ward-Beck.ca). */
/**
 * A take to and from files.
 *
 * The master is the EDL (edit decision list) in JSON (JavaScript Object Notation) Lines, `.edl.jsonl`: one header line,
 * one keyframe (the state at second 0), then events and markers in time order. It is the only form read back.
 * Exported only: CSV (comma-separated values), OpenTimelineIO markers, a Standard MIDI (Musical Instrument Digital
 * Interface) File and an EDL as text.
 *
 * An imported file is not trusted: every field is checked and only known fields are copied.
 */
import { DROP_FRAME_RATE, NON_DROP_FRAME_RATE, formatTimeCode } from '../clock.ts';
import { trackKey } from '../model.ts';
import type { AutomationEvent, ControlKind, Device, Marker, TakeFile, Track, Value } from '../model';
import { readUuid } from '../review-notes.ts';
import { foldedTake, startOfPass, timeFromStart } from '../take.ts';
import { faderPosition, midiEventOf, NOTE_PORT, OTHER_PORT } from './midi-map.ts';

export type ExportKind = 'edl' | 'csv' | 'otio' | 'midi' | 'text';
export interface ExportedFile { name: string; type: string; data: string | Uint8Array<ArrayBuffer> }

const DEVICES: readonly Device[] = ['console', 'routing', 'intercom', 'turret', 'keys', 'processing', 'notes', 'lab', 'system'];
const KINDS: readonly ControlKind[] = ['level', 'switch', 'choice', 'note'];
/** Seconds that TAI (International Atomic Time) is ahead of UTC (Coordinated Universal Time). */
const ATOMIC_OFFSET = 37;
const LARGEST_TEXT = 64 * 1024 * 1024;
const LARGEST_STRING = 2000;

const two = (value: number): string => String(value).padStart(2, '0');

type FrameTime = { hours: number; minutes: number; seconds: number; frames: number; hundredths: number };

/**
 * The frame that a time is in, counted as SMPTE ST 12-1 and the editor's own display count it: drop frame at 29.97, and
 * at 29.97 without drop frame when the time is take time (no time of day). The labels lag the clock there by design.
 */
function countedFrameAt(seconds: number, frameRate: number): FrameTime {
  const [hours, minutes, wholeSeconds, frames] = formatTimeCode(seconds % 86400, frameRate).split(/[:;]/).map(Number) as [number, number, number, number];
  const position = (seconds % 86400) * NON_DROP_FRAME_RATE;
  const hundredths = Math.max(0, Math.min(99, Math.floor((position - Math.floor(position + 1e-6)) * 100)));
  return { hours, minutes, seconds: wholeSeconds, frames, hundredths };
}

/** The frame that a time is in: what the time codes of the files and the offset of the .mid file both name. */
function frameAt(seconds: number, frameRate: number, ofDay: boolean): FrameTime {
  const total = Math.max(0, seconds);
  if (frameRate === DROP_FRAME_RATE || (!ofDay && frameRate === NON_DROP_FRAME_RATE)) return countedFrameAt(total, frameRate);
  const whole = Math.floor(total);
  const minutes = Math.floor(whole / 60) % 60;
  const position = (total - whole) * frameRate;
  // The small addition keeps a time made from a frame number inside that frame; it never reaches the next second.
  const frames = Math.min(Math.ceil(frameRate) - 1, Math.floor(position + 1e-4));
  const hundredths = Math.max(0, Math.min(99, Math.floor((position - Math.floor(position + 1e-4)) * 100)));
  return { hours: Math.floor(whole / 3600) % 24, minutes, seconds: whole % 60, frames, hundredths };
}

/** Hours:minutes:seconds:frames; time of day in UTC when the start of the take is known. */
export function timeCode(seconds: number, frameRate: number, started: number | null = null): string {
  const at = frameAt(seconds + (started ?? 0), frameRate, started !== null);
  return `${two(at.hours)}:${two(at.minutes)}:${two(at.seconds)}:${two(at.frames)}`;
}

/** The file name of a take, without extension: project, title and version, safe on every system. */
export function fileBase(take: Pick<TakeFile, 'project' | 'title'>, version?: number): string {
  const clean = (text: string): string => text.replace(/[\u0000-\u001f\u007f<>:"/\\|?*]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80);
  const words = [clean(take.project), clean(take.title)].filter(Boolean).join(' - ').replace(/^\.+/, '') || 'take';
  return version ? `${words} v${version}` : words;
}

interface Row { track: Track; event: AutomationEvent }

/** Every event of every track, in time order. */
function rows(take: TakeFile): Row[] {
  return take.tracks.flatMap((track) => track.events.map((event) => ({ track, event })))
    .sort((first, second) => first.event.time - second.event.time || first.event.number - second.event.number);
}

export function toDecisionList(take: TakeFile): string {
  const lines: object[] = [{
    type: 'header', format: take.format, version: take.version, project: take.project, title: take.title,
    comment: take.comment, started: take.started, passStarts: take.passStarts, frameRate: take.frameRate, passes: take.passes, sets: take.sets, recording: take.recording,
    tracks: take.tracks.map(({ address, kind, label, unit, minimum, maximum, momentary }) =>
      ({ device: address.device, id: address.id, control: address.control, kind, label, unit, minimum, maximum, momentary }))
  }, {
    type: 'keyframe', time: 0,
    state: take.tracks.filter((track) => track.events.length).map((track) =>
      ({ device: track.address.device, id: track.address.id, control: track.address.control, value: track.events[0].value }))
  }];
  for (const { track, event } of rows(take)) {
    const start = startOfPass(take, event.pass);
    lines.push({
      type: 'event', 'n': event.number, pass: event.pass, time: event.time,
      tc: timeCode(event.time, take.frameRate, start),
      tai: start === null ? undefined : (start + event.time + ATOMIC_OFFSET).toFixed(6),
      device: track.address.device, id: track.address.id, control: track.address.control,
      value: event.value, was: event.was, unit: track.unit, over: event.over, gesture: event.gesture, from: event.from
    });
  }
  for (const marker of take.markers) lines.push({ type: 'marker', time: marker.time, label: marker.label, started: marker.started, over: marker.over, note: marker.note });
  for (const track of take.tracks) {
    const { device, id, control } = track.address;
    for (const point of track.trim ?? []) lines.push({ type: 'trim', device, id, control, time: point.time, offset: point.offset, pass: point.pass });
  }
  return lines.map((line) => JSON.stringify(line)).join('\n') + '\n';
}

type Fields = Record<string, unknown>;

type Check<Result> = (value: unknown, what: string) => Result;

/** Reads a marker line; what it does not say stays away. */
function markerOf(found: Fields, text: Check<string>, amount: Check<number>): Marker {
  const marker: Marker = { time: amount(found.time, 'time'), label: text(found.label, 'label') };
  if (found.started !== undefined) marker.started = amount(found.started, 'started');
  if (found.over !== undefined) marker.over = amount(found.over, 'over');
  if (found.note !== undefined) marker.note = text(found.note, 'note');
  return marker;
}

/** Reads an EDL file. Throws an Error that names the line when anything is not as it must be. */
export function fromDecisionList(source: string): TakeFile {
  if (source.length > LARGEST_TEXT) throw new Error('the file is too large');
  let line = 0;
  const fail = (what: string): never => { throw new Error(`line ${line}: ${what}`); };
  const fields = (value: unknown, what: string): Fields =>
    value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Fields : fail(`${what} is not an object`);
  const list = (value: unknown, what: string): unknown[] => Array.isArray(value) ? value : fail(`${what} is not a list`);
  const text = (value: unknown, what: string): string =>
    typeof value === 'string' && value.length <= LARGEST_STRING ? value : fail(`${what} is not a short text`);
  const amount = (value: unknown, what: string): number =>
    typeof value === 'number' && Number.isFinite(value) ? value : fail(`${what} is not a number`);
  const count = (value: unknown, what: string): number => {
    const found = amount(value, what);
    return Number.isInteger(found) && found >= 0 ? found : fail(`${what} is not a whole number`);
  };
  const controlValue = (value: unknown, what: string): Value => {
    if (value === null || typeof value === 'boolean') return value;
    return typeof value === 'string' ? text(value, what) : amount(value, what);
  };
  const keyOf = (found: Fields): string => {
    const device = DEVICES.find((each) => each === found.device) ?? fail('unknown device');
    const id = text(found.id, 'id'), control = text(found.control, 'control');
    if (!id || !control || id.includes('/') || control.includes('/')) fail('bad id or control');
    return trackKey({ device, id, control });
  };

  let take: TakeFile | null = null;
  const tracks = new Map<string, Track>();
  for (const row of source.split('\n')) {
    line += 1;
    if (!row.trim()) continue;
    let parsed: unknown;
    try { parsed = JSON.parse(row); } catch { fail('not JSON'); }
    const found = fields(parsed, 'the line');
    if (!take) {
      if (found.type !== 'header' || found.format !== 'wbs-automation') fail('not a wbs-automation EDL');
      if (found.version !== 1) fail('a format version this editor does not know');
      const frameRate = amount(found.frameRate, 'frameRate');
      if (frameRate <= 0 || frameRate > 240) fail('frameRate is out of range');
      const sets = Object.entries(fields(found.sets ?? {}, 'sets')).filter(([name]) => name !== '__proto__')
        .map(([name, members]) => [name, list(members, 'a set').map((member) => text(member, 'a set member'))] as const);
      take = {
        format: 'wbs-automation', version: 1, project: text(found.project, 'project'), title: text(found.title, 'title'),
        comment: text(found.comment, 'comment'), started: found.started === null ? null : amount(found.started, 'started'),
        frameRate, passes: count(found.passes, 'passes'), tracks: [], markers: [], sets: Object.fromEntries(sets)
      };
      if (found.passStarts !== undefined) {
        take.passStarts = Object.fromEntries(Object.entries(fields(found.passStarts, 'passStarts'))
          .map(([pass, start]) => [count(Number(pass), 'a pass of passStarts'), amount(start, 'passStarts')]));
      }
      if (found.recording !== undefined) {
        const { uuid, start } = fields(found.recording, 'recording');
        take.recording = { uuid: readUuid(text(uuid, 'the uuid of recording')) ?? fail('the recording has no UUID'), start: amount(start, 'the start of recording') };
      }
      for (const entry of list(found.tracks, 'tracks')) {
        const each = fields(entry, 'a track');
        const key = keyOf(each);
        if (tracks.has(key)) fail('a track is named twice');
        const track: Track = {
          key, address: { device: each.device as Device, id: each.id as string, control: each.control as string },
          kind: KINDS.find((kind) => kind === each.kind) ?? fail('unknown kind'), label: text(each.label, 'label'), events: []
        };
        if (each.unit !== undefined) track.unit = text(each.unit, 'unit');
        if (each.minimum !== undefined) track.minimum = amount(each.minimum, 'minimum');
        if (each.maximum !== undefined) track.maximum = amount(each.maximum, 'maximum');
        // A talk or microphone key stays momentary whatever the file says: playback must not open it unarmed.
        const talks = track.kind === 'switch' && /(^|[/._-])(talk|talkback|mic|microphone|slate|ptt)($|[/._-])/i.test(track.address.control);
        if (talks || each.momentary !== undefined) track.momentary = talks || each.momentary === true;
        tracks.set(key, track);
      }
    } else if (found.type === 'event') {
      const track = tracks.get(keyOf(found)) ?? fail('an event of a track the header does not name');
      const event: AutomationEvent = {
        number: count(found['n'], 'n'), pass: count(found.pass, 'pass'), time: amount(found.time, 'time'),
        value: controlValue(found.value, 'value'), was: controlValue(found.was, 'was'), from: text(found.from, 'from')
      };
      if (found.over !== undefined) event.over = amount(found.over, 'over');
      if (found.gesture !== undefined) event.gesture = count(found.gesture, 'gesture');
      track.events.push(event);
    } else if (found.type === 'marker') {
      take.markers.push(markerOf(found, text, amount));
    } else if (found.type === 'trim') {
      const track = tracks.get(keyOf(found)) ?? fail('a trim point of a track the header does not name');
      (track.trim ??= []).push({ time: amount(found.time, 'time'), offset: amount(found.offset, 'offset'), pass: count(found.pass, 'pass') });
    } else if (found.type !== 'keyframe') {
      fail('unknown line type');
    }
  }
  if (!take) throw new Error('the file is empty');
  take.tracks = [...tracks.values()].filter((track) => track.events.length);
  for (const track of take.tracks) {
    track.events.sort((first, second) => first.time - second.time || first.number - second.number);
    track.trim?.sort((first, second) => first.time - second.time);
  }
  take.markers.sort((first, second) => first.time - second.time);
  return take;
}

/** A cell that begins like a spreadsheet formula gets an apostrophe in front. */
function cell(value: Value | undefined): string {
  if (value === undefined || value === null) return '';
  let text = String(value);
  if (typeof value === 'string' && /^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

export function toCsv(given: TakeFile): string {
  const take = foldedTake(given);
  const head = ['number', 'pass', 'seconds', 'timecode', 'device', 'id', 'control', 'label', 'was', 'value', 'unit', 'over', 'gesture', 'from'];
  const body = rows(take).map(({ track, event }) => [
    event.number, event.pass, event.time, timeCode(event.time, take.frameRate, startOfPass(take, event.pass)), track.address.device,
    track.address.id, track.address.control, track.label, event.was, event.value, track.unit, event.over, event.gesture, event.from
  ].map(cell).join(','));
  return [head.join(','), ...body].join('\r\n') + '\r\n';
}

/** OpenTimelineIO: one empty track as long as the take, with the markers on the stack. */
export function toOtio(take: TakeFile): string {
  const rate = take.frameRate;
  const rational = (seconds: number) => ({ OTIO_SCHEMA: 'RationalTime.1', rate, value: Math.round(seconds * rate) });
  const range = (start: number, duration: number) =>
    ({ OTIO_SCHEMA: 'TimeRange.1', start_time: rational(start), duration: rational(duration) });
  const end = Math.max(1, ...rows(take).map(({ event }) => event.time + (event.over ?? 0)), ...take.markers.map((marker) => marker.time + (marker.over ?? 0) + 1 / rate));
  return JSON.stringify({
    OTIO_SCHEMA: 'Timeline.1', name: fileBase(take), global_start_time: rational(take.started === null ? 0 : take.started % 86400),
    metadata: { wbs: { project: take.project, title: take.title, comment: take.comment } },
    tracks: {
      OTIO_SCHEMA: 'Stack.1', name: 'tracks',
      markers: take.markers.map((marker) => ({
        OTIO_SCHEMA: 'Marker.2', name: marker.label, color: 'RED', marked_range: range(marker.time, marker.over ?? 0), metadata: {}
      })),
      children: [{
        OTIO_SCHEMA: 'Track.1', name: 'automation', kind: 'Audio',
        children: [{ OTIO_SCHEMA: 'Gap.1', name: '', source_range: range(0, end) }]
      }]
    }
  }, null, 2) + '\n';
}

const TICKS_PER_QUARTER = 480;
/** Controller numbers that mean something else: bank, data entry, parameter numbers and channel modes. */
const RESERVED = new Set([0, 6, 32, 38, 96, 97, 98, 99, 100, 101, 120, 121, 122, 123, 124, 125, 126, 127]);
const CONTROLLERS = Array.from({ length: 128 }, (_, number) => number).filter((number) => !RESERVED.has(number));
const encoder = new TextEncoder();

/** A variable length quantity: seven bits to a byte, the high bit set on all but the last. */
function variableLength(value: number): number[] {
  const bytes = [value & 0x7f];
  for (let rest = Math.floor(value / 128); rest > 0; rest = Math.floor(rest / 128)) bytes.unshift((rest & 0x7f) | 0x80);
  return bytes;
}

interface Message { tick: number; order: number; bytes: number[] }
const meta = (type: number, data: number[]): number[] => [0xff, type, ...variableLength(data.length), ...data];
const words = (type: number, text: string): number[] => meta(type, [...encoder.encode(text)]);
const bigEndian = (value: number, size: number): number[] =>
  Array.from({ length: size }, (_, place) => Math.floor(value / 256 ** (size - 1 - place)) % 256);

function chunk(messages: Message[]): number[] {
  messages.sort((first, second) => first.tick - second.tick || first.order - second.order);
  const data: number[] = [];
  let last = 0;
  for (const message of messages) {
    data.push(...variableLength(message.tick - last));
    for (const byte of message.bytes) data.push(byte);
    last = message.tick;
  }
  data.push(0, ...meta(0x2f, []));
  const all = [...encoder.encode('MTrk'), ...bigEndian(data.length, 4)];
  for (const byte of data) all.push(byte);
  return all;
}

/**
 * The SMPTE (Society of Motion Picture and Television Engineers) offset of a MIDI file: the time of day of its first
 * tick, as hours (with the frame rate in the two bits above), minutes, seconds, frames and hundredths of a frame. It
 * names the same frame as the time codes of the EDL.
 */
function smpteOffset(started: number, frameRate: number): number[] {
  const rateBits = frameRate === 24 ? 0 : frameRate === 25 ? 1 : frameRate === 29.97 ? 2 : 3;
  const framesEachSecond = rateBits === 0 ? 24 : rateBits === 1 ? 25 : 30;
  // A rate that MIDI has no code for (an imported take) is counted at the rate of the code written.
  const at = frameAt(started, Math.ceil(frameRate) === framesEachSecond ? frameRate : framesEachSecond, true);
  return [rateBits << 5 | at.hours, at.minutes, at.seconds, at.frames, at.hundredths];
}

/**
 * Format 1: a first track of tempo and markers; then a track for each control. The console's faders are pitch wheels
 * (14 bits) and its keys and knobs fixed control changes (midi-map.ts). Found notes and every other control are on
 * ports of their own. The EDL stays the master.
 *
 * Ticks count from the take's start of day, and each event stands where its own pass put it in the day, so that the
 * file lines up with the audio files whatever was stopped or located between the passes.
 */
export function toMidi(given: TakeFile): Uint8Array<ArrayBuffer> {
  const take = foldedTake(given);
  const placed = (event: AutomationEvent): number => timeFromStart(take, event.pass, event.time);
  const markerAt = (marker: TakeFile['markers'][number]): number =>
    marker.started === undefined || take.started === null ? marker.time : Math.max(0, marker.time + marker.started - take.started);
  const isTempo = (track: Track): boolean => track.address.device === 'notes' && /^(tempo|bpm)$/i.test(track.address.control);
  const tempos = take.tracks.filter(isTempo).flatMap((track) => track.events)
    .filter((event) => typeof event.value === 'number' && event.value >= 4 && event.value <= 999)
    .map((event) => ({ time: Math.max(0, placed(event)), beats: event.value as number }))
    .sort((first, second) => first.time - second.time);
  // The tempo map: each part starts at a time and a tick and runs at its own beats per minute (120 until told).
  const parts = [{ time: 0, tick: 0, beats: 120 }];
  const tickAt = (seconds: number): number => {
    const time = Math.max(0, seconds);
    let part = parts[0];
    for (const each of parts) if (each.time <= time) part = each;
    return Math.round(part.tick + (time - part.time) * part.beats / 60 * TICKS_PER_QUARTER);
  };
  for (const tempo of tempos) parts.push({ time: tempo.time, tick: tickAt(tempo.time), beats: tempo.beats });

  const first: Message[] = [{ tick: 0, order: 0, bytes: words(0x03, fileBase(take)) }];
  if (take.started !== null) first.push({ tick: 0, order: 0, bytes: meta(0x54, smpteOffset(take.started, take.frameRate)) });
  for (const part of parts) first.push({ tick: part.tick, order: 1, bytes: meta(0x51, bigEndian(Math.round(60e6 / part.beats), 3)) });
  for (const marker of take.markers) first.push({ tick: tickAt(markerAt(marker)), order: 2, bytes: words(0x06, marker.label) });
  const chunks = [chunk(first)];

  let used = 0;
  for (const track of take.tracks) {
    if (isTempo(track)) continue;
    const messages: Message[] = [{ tick: 0, order: 0, bytes: words(0x03, `${track.key} ${track.label}`.trim()) }];
    const mapped = midiEventOf(track);
    const port = (number: number): Message => ({ tick: 0, order: 0, bytes: meta(0x21, [number]) });
    if (track.kind === 'note') {
      messages.push(port(NOTE_PORT));
      track.events.forEach((event, place) => {
        const note = event.value;
        if (typeof note !== 'number' || !Number.isInteger(note) || note < 0 || note > 127) return;
        const next = track.events[place + 1]?.time;
        const lasts = event.over ?? (next === undefined ? 0.1 : next - event.time);
        const end = placed(event) + lasts;
        const start = tickAt(placed(event));
        messages.push({ tick: start, order: 2, bytes: [0x90, note, 90] }, { tick: Math.max(start + 1, tickAt(end)), order: 1, bytes: [0x80, note, 0] });
      });
    } else {
      const minimum = track.minimum ?? -90, maximum = track.maximum ?? 10;
      const scaled = (value: Value): number | null => {
        if (typeof value === 'boolean') return value ? 127 : 0;
        if (typeof value !== 'number' || maximum <= minimum) return null;
        return Math.round(Math.min(1, Math.max(0, (value - minimum) / (maximum - minimum))) * 127);
      };
      const pitch = mapped?.control === 'pitch';
      /* The event's value: 14 bits of cap travel for a pitch wheel, 7 bits for a control change. */
      const sent = (value: Value): number | null => {
        if (pitch) return typeof value === 'number' ? Math.round(faderPosition(value) * 16383) : null;
        const plain = scaled(value);
        return plain === null ? null : mapped?.inverted ? 127 - plain : plain;
      };
      if (!track.events.some((event) => sent(event.value) !== null)) continue;
      if (!mapped && used >= 16 * CONTROLLERS.length) continue;
      const channel = mapped ? mapped.channel : Math.floor(used / CONTROLLERS.length);
      const controller = mapped ? mapped.control : CONTROLLERS[used % CONTROLLERS.length]!;
      if (!mapped) used += 1;
      messages.push(port(mapped ? mapped.port : OTHER_PORT),
        { tick: 0, order: 0, bytes: words(0x01, `port ${(mapped ? mapped.port : OTHER_PORT) + 1} channel ${channel + 1} ${pitch ? 'pitch wheel' : `CC ${controller}`}`) });
      const bytesOf = (value: number): number[] =>
        controller === 'pitch' ? [0xe0 | channel, value & 0x7f, value >> 7] : [0xb0 | channel, controller, value];
      for (const event of track.events) {
        const target = sent(event.value);
        if (target === null) continue;
        const from = sent(event.was);
        // A move with a duration is written as a ramp.
        const steps = event.over && from !== null ? Math.min(127, Math.max(1, Math.abs(target - from))) : 1;
        for (let step = 1; step <= steps; step += 1) {
          const value = steps === 1 ? target : Math.round(from! + (target - from!) * step / steps);
          const time = placed(event) + (steps === 1 ? event.over ?? 0 : event.over! * step / steps);
          messages.push({ tick: tickAt(time), order: 1, bytes: bytesOf(value) });
        }
      }
    }
    if (messages.length > 2) chunks.push(chunk(messages));
  }
  const head = [...encoder.encode('MThd'), ...bigEndian(6, 4), 0, 1, ...bigEndian(chunks.length, 2), ...bigEndian(TICKS_PER_QUARTER, 2)];
  const all = new Uint8Array(head.length + chunks.reduce((sum, each) => sum + each.length, 0));
  let offset = 0;
  for (const each of [head, ...chunks]) { all.set(each, offset); offset += each.length; }
  return all;
}

/** The EDL for a person to read: number, time code, id, control, was > value, label. A ramp says how long it takes: `OVER 2 s`. */
export function toText(given: TakeFile): string {
  const take = foldedTake(given);
  const plain = (text: string): string => text.replace(/[\u0000-\u001f\u007f]+/g, ' ');
  const show = (value: Value, device?: Device): string =>
    typeof value === 'boolean' ? (value ? 'ON' : 'OFF') : typeof value === 'number' && device === 'lab' ? String(Number(value.toPrecision(6))) : typeof value === 'number' ? String(Math.round(value * 100) / 100) : plain(value ?? '-');
  const lines = [`TITLE: ${plain(take.title)}`, `PROJECT: ${plain(take.project)}`, `COMMENT: ${plain(take.comment)}`, `FRAME RATE: ${take.frameRate}`, ''];
  const body: { time: number; line: string }[] = rows(take).map(({ track, event }) => ({
    time: event.time,
    line: [
      String(event.number).padStart(6, '0'), timeCode(event.time, take.frameRate, startOfPass(take, event.pass)), plain(track.address.id).padEnd(8),
      plain(track.address.control).toUpperCase().padEnd(10), `${show(event.was, track.address.device)} > ${show(event.value, track.address.device)} ${plain(track.unit ?? '')}${track.kind === 'level' && event.over ? ` OVER ${show(event.over)} s` : ''}`.trim(),
      track.label ? `"${plain(track.label)}"` : ''
    ].join('  ').trimEnd()
  }));
  for (const marker of take.markers) {
    body.push({ time: marker.time, line: `MARKER  ${timeCode(marker.time, take.frameRate, marker.started ?? take.started)}  ${plain(marker.label)}${marker.over ? `  (${marker.over.toFixed(3)} s)` : ''}` });
  }
  body.sort((first, second) => first.time - second.time);
  return [...lines, ...body.map((entry) => entry.line)].join('\n') + '\n';
}

export function exportFile(kind: ExportKind, take: TakeFile, version?: number): ExportedFile {
  const base = fileBase(take, version);
  switch (kind) {
    case 'edl': return { name: `${base}.edl.jsonl`, type: 'application/jsonl', data: toDecisionList(take) };
    case 'csv': return { name: `${base}.csv`, type: 'text/csv', data: toCsv(take) };
    case 'otio': return { name: `${base}.otio`, type: 'application/json', data: toOtio(take) };
    case 'midi': return { name: `${base}.mid`, type: 'audio/midi', data: toMidi(take) };
    case 'text': return { name: `${base}.edl.txt`, type: 'text/plain', data: toText(take) };
  }
}
