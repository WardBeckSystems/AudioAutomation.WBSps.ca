/*! Copyright (c) 2016 Tony Kuzub, contributor and maintainer (i@like.audio). Licensed under the Apache License, Version 2.0 (http://www.apache.org/licenses/LICENSE-2.0). Ward-Beck Systems is a trademark (Ward-Beck.com - Ward-Beck.ca). */
/**
 * The routing of the Audio Tap as a source: the crosspoints of the matrix (/api/matrix) and the destinations of the
 * router (/api/router).
 *
 * Ids and controls:
 * - RTR01 … RTR12, `source`: what the router output takes (the flow identifiers, joined by " + "; empty: nothing).
 * - INS001 … INS128 and INSSG1 … INSSG8, `source`: the same for an insert return.
 * - MTXIN01 … MTXIN16, `source`: the flow of a matrix input.
 * - MTX01 … MTX16, `input01.on`, `input01.level` (decibels) and `input01.delay` (milliseconds): the crosspoints.
 *
 * The meter feeds MTR1 … MTR4 are not here: they are only in the page of the router, the Tap has no route for them.
 *
 * Every request (look or press) waits for the one before it. So a look is never older than a press, and the answer
 * to a press is taken in without a report of the pressed control.
 */
import { trackKey } from '../model.ts';
import type { Address, Change, ControlKind, Source, Value } from '../model';

/** The wait between two looks, in milliseconds. */
const PAUSE_MILLISECONDS = 400;
/** A request that has no answer after this many milliseconds is given up. */
const PATIENCE_MILLISECONDS = 4000;
/** Between the flows of a destination that sums more than one. */
export const JOIN = ' + ';

type Path = '/api/matrix' | '/api/router';
const PATHS: readonly Path[] = ['/api/matrix', '/api/router'];

/** GET /api/matrix, with the field names of the Tap. */
export interface MatrixReply {
  inputs: { 'n': number; flow: string; label: string }[];
  outputs: { 'n': number; name: string }[];
  /** Crosspoints by input, then by output. */
  'xp': { on: boolean; 'db': number; 'ms': number }[][];
}
/** GET /api/router, with the field names of the Tap. */
export interface RouterReply {
  outputs: { out: number; label: string; kind: 'out' | 'ins_ch' | 'ins_sg'; 'n': number; inputs: string[] }[];
}

/** One control as it is now. */
interface Reading {
  address: Address;
  kind: ControlKind;
  value: Value;
  label?: string;
  unit?: string;
  minimum?: number;
  maximum?: number;
}

const digits = (number: number, width: number): string => String(number).padStart(width, '0');
const address = (id: string, control: string): Address => ({ device: 'routing', id, control });

export const RETURN_ID = {
  out: (number: number) => `RTR${digits(number, 2)}`,
  ins_ch: (number: number) => `INS${digits(number, 3)}`,
  ins_sg: (number: number) => `INSSG${number}`
};

export function readMatrix(reply: MatrixReply): Reading[] {
  const readings: Reading[] = reply.inputs.map((input) =>
    ({ address: address(`MTXIN${digits(input['n'], 2)}`, 'source'), kind: 'choice', value: input.flow, label: input.label }));
  reply['xp'].forEach((row, inputPlace) => row.forEach((crosspoint, outputPlace) => {
    const id = `MTX${digits(outputPlace + 1, 2)}`;
    const control = `input${digits(inputPlace + 1, 2)}`;
    const label = reply.outputs[outputPlace]?.name;
    readings.push(
      { address: address(id, `${control}.on`), kind: 'switch', value: crosspoint.on, label },
      { address: address(id, `${control}.level`), kind: 'level', value: crosspoint['db'], label, unit: 'decibels', minimum: -80, maximum: 10 },
      { address: address(id, `${control}.delay`), kind: 'level', value: crosspoint['ms'], label, unit: 'milliseconds', minimum: 0, maximum: 1000 });
  }));
  return readings;
}

export function readRouter(reply: RouterReply): Reading[] {
  return reply.outputs.map((output) =>
    ({ address: address(RETURN_ID[output.kind](output['n']), 'source'), kind: 'choice', value: output.inputs.join(JOIN), label: output.label }));
}

const read = (path: Path, reply: unknown): Reading[] =>
  path === '/api/matrix' ? readMatrix(reply as MatrixReply) : readRouter(reply as RouterReply);

/** The POST that a press of this control would make; null when the control or the value is not one of these. */
function pressOf(target: Address, value: Value): { path: Path; body: object } | null {
  if (target.device !== 'routing') return null;
  const flows = target.control === 'source' && typeof value === 'string' ? value : null;
  let match = /^(RTR|INS|INSSG)(\d+)$/.exec(target.id);
  if (match) {
    if (flows === null) return null;
    const name = match[1] === 'RTR' ? 'out' : match[1] === 'INS' ? 'ins_ch' : 'ins_sg';
    return { path: '/api/router', body: { [name]: Number(match[2]), inputs: flows ? flows.split(JOIN) : [] } };
  }
  match = /^MTXIN(\d+)$/.exec(target.id);
  if (match) return flows === null ? null : { path: '/api/matrix', body: { in: Number(match[1]), flow: flows } };
  match = /^MTX(\d+)$/.exec(target.id);
  const part = /^input(\d+)\.(on|level|delay)$/.exec(target.control);
  if (!match || !part) return null;
  const crosspoint = [Number(part[1]), Number(match[1])];
  if (part[2] === 'on') return typeof value === 'boolean' ? { path: '/api/matrix', body: { xp: crosspoint, on: value } } : null;
  if (typeof value !== 'number' || !Number.isFinite(value)) return null;
  return { path: '/api/matrix', body: { xp: crosspoint, [part[2] === 'level' ? 'db' : 'ms']: value } };
}

export function routingSource(tap: string, pauseMilliseconds = PAUSE_MILLISECONDS): Source {
  /** What the Tap last said, for each of its two routes. */
  const known: Record<Path, Map<string, Reading>> = { '/api/matrix': new Map(), '/api/router': new Map() };
  const answered: Record<Path, boolean> = { '/api/matrix': false, '/api/router': false };
  /** Presses that wait their turn, by track key: a newer value takes the place of one that is not yet sent. */
  const waiting = new Map<string, { value: Value; done: Promise<boolean> }>();
  let emit: ((change: Change) => void) | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  /** Goes up at each start and stop, so that an old round of looks ends. */
  let run = 0;
  let queue: Promise<unknown> = Promise.resolve();

  const inTurn = <Result>(job: () => Promise<Result>): Promise<Result> => {
    const result = queue.then(job);
    queue = result.catch(() => {});
    return result;
  };

  const request = async (path: Path, body?: object): Promise<unknown> => {
    const response = await fetch(`${tap}${path}`, {
      cache: 'no-store',
      signal: AbortSignal.timeout(PATIENCE_MILLISECONDS),
      ...(body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {})
    });
    if (!response.ok) throw new Error(`${path}: ${response.status}`);
    return response.json();
  };

  /** Keeps what the Tap said and reports what differs, but not the control `own` (our press). */
  const takeIn = (path: Path, readings: Reading[], own?: string): void => {
    for (const reading of readings) {
      const key = trackKey(reading.address);
      const before = known[path].get(key);
      known[path].set(key, reading);
      if (before && before.value !== reading.value && key !== own) emit?.({ ...reading, was: before.value, from: 'tap' });
    }
    answered[path] = true;
  };

  const look = async (path: Path, round: number): Promise<void> => {
    try {
      const readings = read(path, await request(path));
      if (round === run) takeIn(path, readings);
    } catch {
      // The next answer is a first look again: silent.
      known[path].clear();
      answered[path] = false;
    }
  };

  const goRound = async (round: number): Promise<void> => {
    for (const path of PATHS) {
      if (round !== run) return;
      await inTurn(() => look(path, round));
    }
    if (round === run) timer = setTimeout(() => void goRound(round), pauseMilliseconds);
  };

  return {
    name: 'routing',
    device: 'routing',
    get online() { return answered['/api/matrix'] || answered['/api/router']; },
    start(listener) {
      clearTimeout(timer);
      emit = listener;
      for (const path of PATHS) known[path].clear();
      void goRound(++run);
    },
    stop() {
      run++;
      clearTimeout(timer);
      emit = null;
    },
    present: () => PATHS.flatMap((path) => [...known[path].values()].map((reading) => ({ ...reading, from: 'tap' }))),
    apply(target, value) {
      if (!pressOf(target, value)) return Promise.resolve(false);
      const key = trackKey(target);
      const pending = waiting.get(key);
      if (pending) {
        pending.value = value;
        return pending.done;
      }
      const press = { value, done: Promise.resolve(false) };
      waiting.set(key, press);
      press.done = inTurn(async () => {
        waiting.delete(key);
        const { path, body } = pressOf(target, press.value)!;
        try {
          const readings = read(path, await request(path, body));
          takeIn(path, readings, key);
          return true;
        } catch {
          return false;
        }
      });
      return press.done;
    }
  };
}
