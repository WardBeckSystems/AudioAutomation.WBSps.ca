/*! Copyright (c) 2016 Tony Kuzub, contributor and maintainer (i@like.audio). Licensed under the Apache License, Version 2.0 (http://www.apache.org/licenses/LICENSE-2.0). Ward-Beck Systems is a trademark (Ward-Beck.com - Ward-Beck.ca). */
/**
 * The command journal of the Audio Tap (GET /api/journal, Tap host/src/journal.rs; XTM (Ward-Beck XTM console) issue
 * 347) as a take, to be read and played back like one that this page recorded.
 *
 * The journal holds each command as it came: a path and a body. A command of the console, a rack module, the router, the
 * matrix or a parameter becomes a move of the same control that this page records itself, so it plays back. Each other
 * command (intercom, recorder, snapshot …) becomes an event of the track `JOURNAL.<route>`, with its body as text: it is
 * there to be read and is never sent. The first keyframe of the journal gives each track its value at the start.
 *
 * A fade of a snapshot recall is one ramp on each fader that it moves: the Tap writes it as one command with `was`,
 * `value` and `over_seconds`. A journal of an older Tap holds each step of the fade (twenty a second); those steps are
 * joined here into the same one ramp. A command that comes while a ramp still runs ends the ramp there.
 *
 * What a module did by itself (`by_itself` in the body: a ducker that went down) is listed like the other commands that
 * are only read.
 *
 * The later keyframes (one for each audio file, and each ten minutes) put right what no command told: where a control
 * stands elsewhere than its last command left it, the track gets an event from `keyframe`. So the state at any time comes
 * from the nearest keyframe at or before it and the commands after that. An older journal has only the first one.
 *
 * A press of the A / B key of an equaliser (`{id, use}`) names no setting. pair-lines.ts follows both settings through the
 * journal and adds the settings that changed, so the tracks of the module's controls stay true (XTM issue 445).
 */
import { trackKey } from './model.ts';
import type { Address, AutomationEvent, ControlKind, TakeFile, Track, Value } from './model';
import { deskControls, moduleControls } from './sources/console.ts';
import type { Control, Desk, Modules } from './sources/console';
import { JOIN, readMatrix, readRouter, RETURN_ID } from './sources/routing.ts';
import type { MatrixReply, RouterReply } from './sources/routing';
import { parameterAddress } from './sources/statebase.ts';
import type { Parameter } from './sources/statebase';
import { withPairSettings } from './pair-lines.ts';

export interface JournalLine {
  tai: string; path?: string; body?: unknown; from?: string;
  /** For what a snapshot recall or an undo set: the route that made the command. */
  cause?: string;
}
/** One part of a keyframe: its reading began at `tai` and ended at `read_until`. */
export interface KeyframeLine { number?: number; tai: string; read_until?: string; state?: Record<string, unknown> | null }
export interface JournalAnswer {
  file: string | null;
  /** The header of the journal: when it was opened. */
  opened?: JournalLine | null;
  /** The keyframe: the answer of each route at the start. */
  state?: Record<string, unknown> | null;
  /** The later keyframes: as the Tap lists them, without their state; `readJournal` puts the whole lines here. */
  keyframes?: KeyframeLine[];
  /** How many commands came too fast for the Tap and are missing. */
  lost?: number;
  events: JournalLine[];
}

/** Seconds that TAI (International Atomic Time) is ahead of UTC (Coordinated Universal Time). */
const ATOMIC_OFFSET = 37;

type Fields = Record<string, unknown>;
/** What one command does to one control. */
interface Move { address: Address; kind: ControlKind; value: Value; label?: string; unit?: string; minimum?: number; maximum?: number }

/** The body keys that name whose setting a command is: a command with one is only for a control that has it too. */
const OWNERS = ['ch', 'group', 'aux_master', 'id', 'aux'];
/** The time, in seconds, that a command may take until its value is seen: a keyframe does not overrule a younger one. */
const CARRY_OUT = 1;
/** The Tap gives a parameter to two decimal places, so a smaller difference is no change. */
const ROUNDING = 0.0051;
/** The time between two steps of a fade of the Tap (apps/snapshot/src/recall.rs STEP), in seconds. */
const FADE_STEP = 0.05;
/** Steps of one fade are no further apart than this, in seconds: a busy Tap can be late with some. */
const LONGEST_STEP = 0.25;
/** The fewest steps in a row that count as a fade. */
const FEWEST_STEPS = 3;
const PROBE_NUMBER = 918273;
const PROBE_TEXT = 'probe';

const isObject = (value: unknown): value is Fields => value !== null && typeof value === 'object' && !Array.isArray(value);

/** The places of the leaves of a body, each with its value. */
function leaves(body: unknown, place: string[] = []): [string[], unknown][] {
  return isObject(body) ? Object.entries(body).flatMap(([name, child]) => leaves(child, [...place, name])) : [[place, body]];
}
const at = (body: unknown, place: string[]): unknown => place.reduce<unknown>((node, name) => (isObject(node) ? node[name] : undefined), body);

/**
 * Gives the value that a command sets on a control, else undefined. The control says how it is set (`body`), so the
 * command is read the same way backwards: the leaf of the body that changes with the value holds it, and the other
 * leaves name the control.
 */
function reading(control: Control): (body: Fields) => Value | undefined {
  const probe = control.kind === 'switch' ? true : control.kind === 'level' || typeof control.value === 'number' ? PROBE_NUMBER : PROBE_TEXT;
  const fixed = leaves(control.body(probe));
  const other = control.kind === 'switch' ? control.body(false) : null;
  const place = fixed.find(([path, value]) => (other ? at(other, path) !== value : value === probe))?.[0];
  if (!place) return () => undefined;
  const inverted = control.kind === 'switch' && at(control.body(true), place) === false;
  const names = fixed.filter(([path]) => path !== place);
  return (body) => {
    if (OWNERS.some((owner) => owner in body && !names.some(([path]) => path[0] === owner))) return undefined;
    if (names.some(([path, value]) => at(body, path) !== value)) return undefined;
    const value = at(body, place);
    if (control.kind === 'switch') return typeof value === 'boolean' ? value !== inverted : undefined;
    return typeof value === 'number' || typeof value === 'string' ? value : undefined;
  };
}

/** What a command of the router or the matrix does. */
function routingMove(path: string, body: Fields): Move | null {
  const address = (id: string, control: string): Address => ({ device: 'routing', id, control });
  const two = (number: unknown) => String(number).padStart(2, '0');
  if (path === '/api/router' && Array.isArray(body['inputs'])) {
    for (const [name, identifier] of Object.entries(RETURN_ID)) {
      const number = body[name];
      if (typeof number === 'number') return { address: address(identifier(number), 'source'), kind: 'choice', value: body['inputs'].join(JOIN) };
    }
  }
  if (path !== '/api/matrix') return null;
  if (typeof body['in'] === 'number' && typeof body['flow'] === 'string') {
    return { address: address(`MTXIN${two(body['in'])}`, 'source'), kind: 'choice', value: body['flow'] };
  }
  const place = body['xp'];
  if (!Array.isArray(place)) return null;
  const [input, output] = place;
  const part = 'on' in body ? 'on' : 'db' in body ? 'level' : 'delay';
  const value = body[part === 'level' ? 'db' : part === 'delay' ? 'ms' : 'on'];
  if (typeof value !== 'number' && typeof value !== 'boolean') return null;
  return {
    address: address(`MTX${two(output)}`, `input${two(input)}.${part}`), kind: part === 'on' ? 'switch' : 'level', value,
    ...(part === 'on' ? {} : part === 'level' ? { unit: 'dB', minimum: -80, maximum: 10 } : { unit: 'milliseconds', minimum: 0, maximum: 1000 })
  };
}

const thousandths = (value: number): number => Math.round(value * 1000) / 1000;

/** The seconds that a command says its move takes (a fade of a recall), or undefined. */
function rampSeconds(line: JournalLine): number | undefined {
  if (line.path !== '/api/params' || !isObject(line.body)) return undefined;
  const { 'over_seconds': seconds, was } = line.body;
  return typeof seconds === 'number' && seconds > 0 && typeof was === 'number' ? seconds : undefined;
}

/** Whether the last event is a ramp that has not reached its end at `time`. */
const ramping = (last: AutomationEvent | undefined, time: number): last is AutomationEvent & { over: number; value: number; was: number } =>
  !!last && last.over !== undefined && typeof last.value === 'number' && typeof last.was === 'number' && time < last.time + last.over;

/**
 * Ends a ramp that still runs at `time`, where it is then: something else moves the control from there. Gives the value
 * that the control has at that time.
 */
export function endRamp(events: AutomationEvent[], time: number): Value {
  const last = events.at(-1)!;
  if (!ramping(last, time)) return last.value;
  const length = Math.max(0, time - last.time);
  last.value = thousandths(last.was + (last.value - last.was) * length / last.over);
  if (length > 0) last.over = thousandths(length);
  else delete (last as AutomationEvent).over;
  return last.value;
}

/**
 * Joins the steps of each fade into one ramp: events in a row of one level, from the same recall, no further apart than
 * LONGEST_STEP. The ramp starts one step before the first one (the Tap writes the first step that long after the
 * recall), and never before the event that it follows.
 */
export function joinFadeSteps(events: AutomationEvent[]): AutomationEvent[] {
  const joined: AutomationEvent[] = [];
  let run: AutomationEvent[] = [];
  const close = (): void => {
    if (run.length < FEWEST_STEPS) joined.push(...run);
    else {
      const first = run[0]!, last = run.at(-1)!;
      const time = thousandths(Math.max(joined.at(-1)?.time ?? 0, first.time - FADE_STEP));
      joined.push({ ...first, time, value: last.value, over: thousandths(last.time - time) });
    }
    run = [];
  };
  for (const event of events) {
    const before = run.at(-1);
    const step = event.pass > 0 && event.over === undefined && typeof event.value === 'number' && / \(\/api\/snapshot\)$/.test(event.from);
    if (before && !(step && event.from === before.from && event.time - before.time <= LONGEST_STEP)) close();
    if (step) run.push(event);
    else joined.push(event);
  }
  close();
  return joined;
}

const same = (first: Value, second: Value): boolean =>
  first === second || (typeof first === 'number' && typeof second === 'number' && Math.abs(first - second) < ROUNDING);

/** The controls of the console and the rack modules in a state, and where the router and the matrix stand. */
function controlsOf(state: Record<string, unknown>): { controls: Control[]; routes: ReturnType<typeof readRouter> } {
  const desk = (state['/api/faders'] ?? {}) as Desk;
  return {
    controls: [...deskControls(desk).values(), ...moduleControls(desk, (state['/api/racks'] ?? {}) as Modules).values()],
    routes: [
      ...(state['/api/matrix'] ? readMatrix(state['/api/matrix'] as MatrixReply) : []),
      ...(state['/api/router'] ? readRouter(state['/api/router'] as RouterReply) : [])
    ]
  };
}

const parametersOf = (state: Record<string, unknown>): Parameter[] => (state['/api/params'] as { params?: Parameter[] } | undefined)?.params ?? [];

/** The command that a POST /api/params makes at the module of its parameter, when the keyframe tells it. */
function commandOfParameter(parameter: Parameter, value: Value): { path: string; body: unknown } | null {
  const set = parameter.set as { path?: string; body?: string } | undefined;
  if (!set?.path || !set.body) return null;
  try {
    return { path: set.path, body: JSON.parse(set.body.replaceAll('$v', () => JSON.stringify(value))) };
  } catch { return null; }
}

export function takeOfJournal(answer: JournalAnswer, frameRate: number): TakeFile {
  const state = answer.state ?? {};
  const start = controlsOf(state);
  const controls = start.controls.map((control) => ({ control, read: reading(control) }));
  const parameters = new Map(parametersOf(state).map((parameter) => [parameter.path, parameter]));

  /** The value of each control at the start. */
  const first = new Map<string, Value>([...start.controls, ...start.routes].map((found) => [trackKey(found.address), found.value]));

  /** The moves of the console, the rack modules, the router and the matrix. */
  function consoleMoves(path: string, body: Fields): Move[] {
    const found: Move[] = [];
    if (path === '/api/faders' || path === '/api/racks') {
      for (const { control, read } of controls) {
        const value = control.path === path ? read(body) : undefined;
        if (value !== undefined) found.push({ ...control, value });
      }
    }
    const routed = found.length ? null : routingMove(path, body);
    return routed ? [routed] : found;
  }

  function movesOf({ path = '', body }: JournalLine): Move[] {
    if (isObject(body)) {
      const moves = consoleMoves(path, body);
      if (moves.length) return moves;
      const parameter = path === '/api/params' ? parameters.get(String(body['path'])) : undefined;
      const value = body['value'];
      if (parameter && (typeof value === 'number' || typeof value === 'boolean' || typeof value === 'string')) {
        // A fader that is set as a parameter (a control surface, Ember+) is the same fader: it moves on its one track.
        const command = commandOfParameter(parameter, value);
        const moved = command && isObject(command.body) ? consoleMoves(command.path, command.body) : [];
        if (moved.length) return moved;
        const address = parameterAddress(parameter);
        if (!first.has(trackKey(address))) first.set(trackKey(address), parameter.value as Value);
        const kind: ControlKind = parameter.kind === 'number' ? 'level' : parameter.kind === 'bool' ? 'switch' : 'choice';
        return [{ address, kind, value, label: parameter.label, unit: parameter.unit || undefined }];
      }
    }
    const route = path.replace(/^\/api\//, '').replace(/\//g, '.').toUpperCase();
    return [{ address: { device: 'system', id: `JOURNAL.${route}`, control: 'command' }, kind: 'choice', value: JSON.stringify(body ?? null) }];
  }

  const opened = answer.opened ?? answer.events[0];
  const started = opened ? Number(opened.tai) - ATOMIC_OFFSET : null;
  // A command from just before the journal opened stands at the start.
  const timeOf = (tai: string): number => (started === null ? 0 : Math.max(0, Math.round((Number(tai) - ATOMIC_OFFSET - started) * 1000) / 1000));
  const byTime = (one: { tai: string }, other: { tai: string }): number => Number(one.tai) - Number(other.tai);
  const tracks = new Map<string, Track>();
  let number = 0;

  function trackOf({ address, kind, label, unit, minimum, maximum }: Omit<Move, 'value'>): Track {
    const key = trackKey(address);
    let track = tracks.get(key);
    if (!track) {
      const preset = first.get(key) ?? null;
      track = { key, address, kind, label: label ?? '', unit, minimum, maximum, events: [{ number: ++number, pass: 0, time: 0, value: preset, was: preset, from: 'keyframe' }] };
      tracks.set(key, track);
    }
    return track;
  }

  // Commands of two processes of the Tap can stand in the journal a little out of order. A press of the A / B key of
  // an equaliser gets a line with the settings that changed with it (pair-lines.ts).
  for (const line of withPairSettings(answer.events, state).sort(byTime)) {
    const from = `${line.from ?? 'tap'}${line.cause ? ` (${line.cause})` : ''}`;
    const over = rampSeconds(line);
    for (const move of movesOf(line)) {
      const { events } = trackOf(move);
      const time = timeOf(line.tai);
      const was = endRamp(events, time);
      const ramp = over !== undefined && move.kind === 'level' && typeof move.value === 'number';
      events.push({ number: ++number, pass: 1, time, value: move.value, was: ramp ? (line.body as Fields)['was'] as number : was, from, ...(ramp ? { over } : {}) });
    }
  }
  // A journal of an older Tap holds each step of a fade.
  for (const track of tracks.values()) if (track.kind === 'level') track.events = joinFadeSteps(track.events);

  /** Puts a control where a keyframe found it, unless a command around the reading of the keyframe tells it already. */
  function correct(found: Omit<Move, 'value'>, value: Value, time: number, until: number): void {
    const events = tracks.get(trackKey(found.address))?.events;
    const place = events ? events.filter((event) => event.time <= time).length - 1 : -1;
    const before = events?.[place] ? events[place]!.value : first.get(trackKey(found.address));
    // A control that the start does not know may have stood there all the time. One on its way along a ramp is where
    // the ramp has it, which the keyframe cannot put right.
    if (before === undefined || same(before, value) || ramping(events?.[place], time)) return;
    if (events?.some((event) => event.pass > 0 && event.time > time - CARRY_OUT && event.time <= until)) return;
    const track = trackOf(found);
    const at = events ? place + 1 : track.events.length;
    track.events.splice(at, 0, { number: ++number, pass: 1, time, value, was: before, from: 'keyframe' });
    if (track.events[at + 1]) track.events[at + 1]!.was = value;
  }

  for (const keyframe of [...answer.keyframes ?? []].sort(byTime)) {
    const { tai, 'read_until': until = tai, state: later } = keyframe;
    if (!later) continue;
    const { controls: found, routes } = controlsOf(later);
    for (const one of [...found, ...routes]) correct(one, one.value, timeOf(tai), timeOf(until));
    // A parameter can show a control that has a track of its own already, so only the ones that a command named count.
    for (const parameter of parametersOf(later)) {
      const track = tracks.get(trackKey(parameterAddress(parameter)));
      if (track) correct(track, parameter.value as Value, timeOf(tai), timeOf(until));
    }
  }
  const name = answer.file?.split(/[/\\]/).pop()?.replace(/\.edl\.jsonl$/, '') ?? '';
  return {
    format: 'wbs-automation', version: 1, project: 'Audio Tap journal', title: name, comment: 'The commands that the Audio Tap heard',
    started, passStarts: started === null ? {} : { 1: started }, frameRate, passes: tracks.size ? 1 : 0, tracks: [...tracks.values()], markers: [], sets: {}
  };
}

/** Reads the whole journal from the Tap: 500 events at a time, then each later keyframe. */
export async function readJournal(tap: string, ask: typeof fetch = fetch): Promise<JournalAnswer> {
  const get = async <Answer>(query: string): Promise<Answer> => {
    const response = await ask(`${tap}/api/journal?${query}`, { cache: 'no-store', signal: AbortSignal.timeout(20000) });
    if (!response.ok) throw new Error(`the Audio Tap answered ${response.status}`);
    return await response.json() as Answer;
  };
  const whole = await get<JournalAnswer>('after=0');
  let events = whole.events;
  while (events.length === 500) {
    events = (await get<JournalAnswer>(`after=${(events.at(-1) as JournalLine & { 'n': number })['n']}`)).events;
    whole.events = whole.events.concat(events);
  }
  const numbers = new Set((whole.keyframes ?? []).map((keyframe) => keyframe.number));
  whole.keyframes = [];
  for (const number of numbers) {
    whole.keyframes.push(...(await get<{ keyframe?: KeyframeLine[] }>(`keyframe=${number}`)).keyframe ?? []);
  }
  return whole;
}
