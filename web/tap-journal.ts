/*! Copyright (c) 2016 Tony Kuzub, contributor and maintainer (i@like.audio). Licensed under the Apache License, Version 2.0 (http://www.apache.org/licenses/LICENSE-2.0). Ward-Beck Systems is a trademark (Ward-Beck.com - Ward-Beck.ca). */
/**
 * The command journal of the Audio Tap (GET /api/journal, Tap host/src/journal.rs; XTM (Ward-Beck XTM console) issue
 * 347) as a take, to be read and played back like one that this page recorded.
 *
 * The journal holds each command as it came: a path and a body. A command of the console, a rack module, the router, the
 * matrix or a parameter becomes a move of the same control that this page records itself, so it plays back. Each other
 * command (intercom, recorder, snapshot …) becomes an event of the track `JOURNAL.<route>`, with its body as text: it is
 * there to be read and is never sent. The keyframe of the journal gives each track its value at the start.
 */
import { trackKey } from './model.ts';
import type { Address, ControlKind, TakeFile, Track, Value } from './model';
import { deskControls, moduleControls } from './sources/console.ts';
import type { Control, Desk, Modules } from './sources/console';
import { JOIN, readMatrix, readRouter, RETURN_ID } from './sources/routing.ts';
import type { MatrixReply, RouterReply } from './sources/routing';
import { parameterAddress } from './sources/statebase.ts';
import type { Parameter } from './sources/statebase';

export interface JournalLine { tai: string; path?: string; body?: unknown; from?: string }
export interface JournalAnswer {
  file: string | null;
  /** The header of the journal: when it was opened. */
  opened?: JournalLine | null;
  /** The keyframe: the answer of each route at the start. */
  state?: Record<string, unknown> | null;
  events: JournalLine[];
}

/** Seconds that TAI (International Atomic Time) is ahead of UTC (Coordinated Universal Time). */
const ATOMIC_OFFSET = 37;

type Fields = Record<string, unknown>;
/** What one command does to one control. */
interface Move { address: Address; kind: ControlKind; value: Value; label?: string; unit?: string; minimum?: number; maximum?: number }

/** The body keys that name whose setting a command is: a command with one is only for a control that has it too. */
const OWNERS = ['ch', 'group', 'aux_master', 'id', 'aux'];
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

export function takeOfJournal(answer: JournalAnswer, frameRate: number): TakeFile {
  const state = answer.state ?? {};
  const desk = (state['/api/faders'] ?? {}) as Desk;
  const modules = (state['/api/racks'] ?? {}) as Modules;
  const controls = [...deskControls(desk).values(), ...moduleControls(desk, modules).values()]
    .map((control) => ({ control, read: reading(control) }));
  const parameters = new Map(((state['/api/params'] as { params?: Parameter[] } | undefined)?.params ?? []).map((parameter) => [parameter.path, parameter]));

  /** The value of each control at the start. */
  const first = new Map<string, Value>(controls.map(({ control }) => [trackKey(control.address), control.value]));
  const routes = [
    ...(state['/api/matrix'] ? readMatrix(state['/api/matrix'] as MatrixReply) : []),
    ...(state['/api/router'] ? readRouter(state['/api/router'] as RouterReply) : [])
  ];
  for (const found of routes) first.set(trackKey(found.address), found.value);

  function movesOf({ path = '', body }: JournalLine): Move[] {
    if (isObject(body)) {
      if (path === '/api/faders' || path === '/api/racks') {
        const found: Move[] = [];
        for (const { control, read } of controls) {
          const value = control.path === path ? read(body) : undefined;
          if (value !== undefined) found.push({ ...control, value });
        }
        if (found.length) return found;
      }
      const routed = routingMove(path, body);
      if (routed) return [routed];
      const parameter = path === '/api/params' ? parameters.get(String(body['path'])) : undefined;
      const value = body['value'];
      if (parameter && (typeof value === 'number' || typeof value === 'boolean' || typeof value === 'string')) {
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
  const tracks = new Map<string, Track>();
  let number = 0;
  for (const line of answer.events) {
    // A command from just before the journal opened stands at the start.
    const time = started === null ? 0 : Math.max(0, Math.round((Number(line.tai) - ATOMIC_OFFSET - started) * 1000) / 1000);
    for (const { address, kind, value, label, unit, minimum, maximum } of movesOf(line)) {
      const key = trackKey(address);
      let track = tracks.get(key);
      if (!track) {
        const preset = first.get(key) ?? null;
        track = { key, address, kind, label: label ?? '', unit, minimum, maximum, events: [{ number: ++number, pass: 0, time: 0, value: preset, was: preset, from: 'keyframe' }] };
        tracks.set(key, track);
      }
      track.events.push({ number: ++number, pass: 1, time, value, was: track.events.at(-1)!.value, from: line.from ?? 'tap' });
    }
  }
  const name = answer.file?.split(/[/\\]/).pop()?.replace(/\.edl\.jsonl$/, '') ?? '';
  return {
    format: 'wbs-automation', version: 1, project: 'Audio Tap journal', title: name, comment: 'The commands that the Audio Tap heard',
    started, passStarts: started === null ? {} : { 1: started }, frameRate, passes: tracks.size ? 1 : 0, tracks: [...tracks.values()], markers: [], sets: {}
  };
}

/** Reads the whole journal from the Tap, 500 events at a time. */
export async function readJournal(tap: string, ask: typeof fetch = fetch): Promise<JournalAnswer> {
  const page = async (after: number): Promise<JournalAnswer> => {
    const response = await ask(`${tap}/api/journal?after=${after}`, { cache: 'no-store', signal: AbortSignal.timeout(20000) });
    if (!response.ok) throw new Error(`the Audio Tap answered ${response.status}`);
    return await response.json() as JournalAnswer;
  };
  const whole = await page(0);
  let events = whole.events;
  while (events.length === 500) {
    events = (await page((events.at(-1) as JournalLine & { 'n': number })['n'])).events;
    whole.events = whole.events.concat(events);
  }
  return whole;
}
