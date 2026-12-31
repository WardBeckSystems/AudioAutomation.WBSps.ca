/*! Copyright (c) 2016 Tony Kuzub, contributor and maintainer (i@like.audio). Licensed under the Apache License, Version 2.0 (http://www.apache.org/licenses/LICENSE-2.0). Ward-Beck Systems is a trademark (Ward-Beck.com - Ward-Beck.ca). */
/**
 * Everything that changes and that no other source covers:
 * - each STATEBASE key (/api/statebase), one track for each value inside it;
 * - this browser's storage, as other XTM (Ward-Beck XTM console) windows of the same origin write it;
 * - each module parameter of the Audio Tap (/api/params), with who changed it (/api/params/history).
 * Secrets, tokens and accounts are never read into a change.
 */
import type { Address, Change, ControlKind, Device, Source, Value } from '../model.ts';
import { trackKey } from '../model.ts';

/** How long between two looks at the Audio Tap, in milliseconds. */
const LOOK_EVERY_MILLISECONDS = 500;
/** How long one request may take, in milliseconds. */
const REQUEST_LIMIT_MILLISECONDS = 4000;
/** The most values that one key gives tracks for. */
const MOST_LEAVES = 500;
/** A longer text is a file or a picture, not a control. */
const MOST_CHARACTERS = 2000;
/** The name that the Audio Tap logs for the writes of this editor. */
const CLIENT_NAME = 'automation';

/** Parameters that the console, routing and intercom sources cover, by the route that reads them. */
const COVERED_ROUTES = /^\/api\/(faders|matrix|router|coms|microcom|snapshot)(\/|$)/;
/** Module names whose parameters are of the system and not of the sound. */
const SYSTEM_MODULES = new Set(['host', 'tap', 'racks', 'product', 'snapshot', 'logic', 'sprockets']);
/** Names that say a value is a secret or belongs to a person's account. */
const SECRET_NAME = /token|secret|passw|passphrase|passcode|credential|api[-_. ]?key|private|oauth|authori[sz]|cookie|session|licen[cs]e|e-?mail|member|account|(^|[-_./ ])(pin|auth)($|[-_./ ])/i;
/** Texts that look like a secret: a signed token, a bearer, a mail address, a password in an address, a long code. */
const SECRET_TEXT = /^eyJ[\w-]+\.|^bearer |[^\s@]+@[^\s@]+\.[a-z]{2,}|:\/\/[^/\s]+:[^/\s]+@|^[A-Za-z0-9+/=]{32,}$/i;
/** Storage keys of the XTM and its modules. */
const OUR_STORAGE = /^(xtm|wbs|wr)[-_.]/;
/** Storage keys that the pages write by themselves (checks, counts, times), and this editor's own. */
const NOT_A_CONTROL = /^xtm\.(tap|params\.tap|logic\.tap)$|automation|look\.worn|latestTapRelease|versionPrompted|tapVersionReload|restartTap|cupHours|update-ready|\.pool\.(seen|touched)$|rewindle\.client/i;
/** The keys that the XTM keeps in the STATEBASE (SUB MODULE - Statebase.WBSps.ca/web/statebase.ts, SHARED). */
const SHARED = [/^xtm\.placement\.(v1|inputs)$/, /^xtm\.(sports|places)\.pick$/, /\.names$/, /\.(tapes|tapecols|tapeink)$/, /^wr\.(fallback|rowRx)$/, /^xtm\.coms\.keys$/];

type Leaf = string[];
export interface Parameter {
  path: string;
  label: string;
  module: string;
  kind: string;
  /** The range of a number is read by the quoted wire names. */
  [wire: string]: unknown;
  unit?: string;
  get?: { path: string };
  set?: unknown;
  value: unknown;
}
interface Logged { rev: number; path: string; old: unknown; new: unknown; who: string }

const isValue = (value: unknown): value is Value => value === null || ['number', 'boolean', 'string'].includes(typeof value);
const isSecretText = (value: unknown): boolean => typeof value === 'string' && (value.length > MOST_CHARACTERS || SECRET_TEXT.test(value));
const isShared = (key: string): boolean => SHARED.some((pattern) => pattern.test(key));
const kindOf = (value: Value): ControlKind => (typeof value === 'number' ? 'level' : typeof value === 'boolean' ? 'switch' : 'choice');

/** Reads stored text as JSON (JavaScript Object Notation), or keeps it as text. */
const read = (text: string | null): unknown => {
  if (text === null) return null;
  try { return JSON.parse(text); } catch { return text; }
};

/** Each value inside `root` that is safe to record, by the control name it gets. */
function leaves(root: unknown): Map<string, { leaf: Leaf; value: Value }> {
  const found = new Map<string, { leaf: Leaf; value: Value }>();
  const walk = (node: unknown, leaf: Leaf): void => {
    if (found.size >= MOST_LEAVES) return;
    if (node !== null && typeof node === 'object') {
      for (const [name, child] of Object.entries(node)) if (!SECRET_NAME.test(name)) walk(child, [...leaf, name]);
    } else if (isValue(node) && node !== null && !isSecretText(node)) {
      found.set(leaf.join('.') || 'value', { leaf, value: node });
    }
  };
  walk(root, []);
  return found;
}

/** A copy of `root` with the value at `leaf` set (null removes it from an object). */
function withLeaf(root: unknown, leaf: Leaf, value: Value): unknown {
  const [name, ...rest] = leaf;
  if (name === undefined) return value;
  const copy = (Array.isArray(root) ? [...root] : root !== null && typeof root === 'object' ? { ...root } : {}) as Record<string, unknown>;
  if (!rest.length && value === null && !Array.isArray(copy)) delete copy[name];
  else copy[name] = withLeaf(copy[name], rest, value);
  return copy;
}

/** "premix/2/gain" is PREMIX02 gain; "cinema/fader" is CINEMA fader. */
export function parameterAddress(parameter: Parameter): Address {
  const [first = '', ...rest] = parameter.path.split('/');
  let id = first.toUpperCase();
  if (rest.length > 1 && /^\d+$/.test(rest[0]!)) id += rest.shift()!.padStart(2, '0');
  const device: Device = SYSTEM_MODULES.has(parameter.module) ? 'system' : 'processing';
  return { device, id, control: rest.join('.') || 'value' };
}

const recordable = (parameter: Parameter): boolean =>
  !!parameter.set && parameter.kind !== 'action' && !COVERED_ROUTES.test(parameter.get?.path ?? '') &&
  !SECRET_NAME.test(parameter.path) && !SECRET_NAME.test(parameter.label);

export function statebaseSource(tap: string): Source {
  /** Each statebase or storage key with its whole value now. */
  const roots = new Map<string, unknown>();
  const parameters = new Map<string, Parameter>();
  /** Track key to parameter path. */
  const parameterPaths = new Map<string, string>();
  let emit: ((change: Change) => void) | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let online = false;
  /** True once the Audio Tap gave its history: only then does it allow the header with our name. */
  let tapHasLog = false;
  /** Raised by each start and stop, so that an old loop ends. */
  let run = 0;
  /** The last revisions read; -1: not read yet. */
  let stateRevision = -1;
  let parameterRevision = -1;
  let historyRevision = -1;
  /** A statebase answer that crossed one of our writes is old: it is thrown away. */
  let writes = 0;
  let writesPending = 0;
  let writeChain: Promise<unknown> = Promise.resolve();
  /** Who last changed a statebase key, from the history. */
  const stateWho = new Map<string, string>();

  async function request<Answer>(route: string, body?: unknown): Promise<Answer> {
    const response = await fetch(`${tap}${route}`, {
      signal: AbortSignal.timeout(REQUEST_LIMIT_MILLISECONDS),
      ...(body === undefined ? {} : { method: 'POST', headers: { 'Content-Type': 'application/json', ...(tapHasLog ? { 'X-WBS-Client': CLIENT_NAME } : {}) }, body: JSON.stringify(body) })
    });
    if (!response.ok) throw new Error(`${route}: ${response.status}`);
    return await response.json() as Answer;
  }

  const keyChange = (key: string, control: string, value: Value, was: Value, from: string): Change => ({
    address: { device: 'system', id: key, control },
    kind: kindOf(value ?? was),
    value, was, from,
    label: control === 'value' ? key : `${key} ${control}`
  });

  /** Keeps the new value of a key and reports each value inside it that differs. */
  function keep(key: string, root: unknown, from: string, silent: boolean): void {
    if (SECRET_NAME.test(key) || NOT_A_CONTROL.test(key)) return;
    const before = leaves(roots.get(key));
    const after = leaves(root);
    roots.set(key, root);
    if (silent || !emit) return;
    for (const control of new Set([...before.keys(), ...after.keys()])) {
      const value = after.get(control)?.value ?? null;
      const was = before.get(control)?.value ?? null;
      if (value !== was) emit(keyChange(key, control, value, was, from));
    }
  }

  function parameterChange(parameter: Parameter, value: Value, was: Value | undefined, from: string): Change {
    const address = parameterAddress(parameter);
    parameterPaths.set(trackKey(address), parameter.path);
    return {
      address,
      kind: parameter.kind === 'number' ? 'level' : parameter.kind === 'bool' ? 'switch' : 'choice',
      value, was, from,
      label: parameter.label,
      unit: parameter.unit || undefined,
      minimum: parameter['min'] as number | undefined,
      maximum: parameter['max'] as number | undefined,
      momentary: /(^|[/._-])(talk|ptt)($|[/._-])/i.test(parameter.path) || undefined
    };
  }

  /** Keeps a new parameter value and reports it when it differs from a value that was known. */
  function move(path: string, value: unknown, from: string): void {
    const parameter = parameters.get(path);
    if (!parameter || !isValue(value) || isSecretText(value) || parameter.value === value) return;
    const was = parameter.value as Value;
    parameter.value = value;
    if (was !== null && value !== null) emit?.(parameterChange(parameter, value, was, from));
  }

  /** Takes a parameter as listed: a new one is silent, a known one may have moved. */
  function list(parameter: Parameter): void {
    if (!recordable(parameter)) return;
    if (parameters.has(parameter.path)) { move(parameter.path, parameter.value, 'tap'); return; }
    const value = isValue(parameter.value) && !isSecretText(parameter.value) ? parameter.value : null;
    parameters.set(parameter.path, { ...parameter, value });
    parameterPaths.set(trackKey(parameterAddress(parameter)), parameter.path);
  }

  async function lookAtParameters(current: number): Promise<void> {
    // The values come first and the history second, so that the history holds each change that the values show.
    const delta = await request<{ rev: number; params: Parameter[] }>(parameterRevision < 0 ? '/api/params' : `/api/params?since=${parameterRevision}`);
    const history = await request<{ rev: number; changes: Logged[] }>(`/api/params/history?since=${Math.max(historyRevision, 0)}`);
    if (current !== run) return;
    tapHasLog = true;
    if (delta.rev < parameterRevision) {
      // The Audio Tap started again: its revisions start low. Look from the start, silently.
      parameters.clear();
      parameterRevision = historyRevision = -1;
      return;
    }
    // What the history held before the first look is old news.
    if (historyRevision >= 0) {
      for (const logged of history.changes) {
        if (logged.path.startsWith('state/')) stateWho.set(logged.path.slice('state/'.length), logged.who);
        else move(logged.path, logged.new, logged.who);
      }
    }
    historyRevision = Math.max(historyRevision, history.rev, delta.rev);
    // A value that the history does not name (a drag that went back to where it began) still shows here. One that moved
    // again before the history was read is older than what the history gave: the next look reads it again.
    const movedSince = new Set(history.changes.filter((logged) => logged.rev > delta.rev).map((logged) => logged.path));
    for (const parameter of delta.params) if (!parameters.has(parameter.path) || !movedSince.has(parameter.path)) list(parameter);
    parameterRevision = delta.rev;
  }

  async function lookAtStatebase(current: number): Promise<void> {
    const writesBefore = writes;
    // The first read is everything; since=1 then gives each key changed since the Tap started, a gone one as null.
    const reply = await request<{ rev: number; values: Record<string, unknown> }>(stateRevision < 0 ? '/api/statebase' : '/api/statebase?since=1');
    if (current !== run || writesPending || writes !== writesBefore || reply.rev === stateRevision) return;
    const first = stateRevision < 0;
    for (const [key, value] of Object.entries(reply.values)) keep(key, value, stateWho.get(key) ?? 'tap', first);
    stateWho.clear();
    stateRevision = reply.rev;
  }

  async function look(current: number): Promise<void> {
    // A Tap without one of these two still serves the other.
    let answered = false;
    for (const part of [lookAtParameters, lookAtStatebase]) {
      try { await part(current); answered = true; } catch { /* Not there now; the next look tries again. */ }
    }
    if (current !== run) return;
    online = answered;
    if (current === run) timer = setTimeout(() => void look(current), LOOK_EVERY_MILLISECONDS);
  }

  /** Another window of this origin wrote its storage. */
  function onStorage(event: StorageEvent): void {
    const key = event.key;
    if (key === null || !OUR_STORAGE.test(key)) return;
    // While the Audio Tap answers, the statebase is the one copy of a shared key.
    if (online && isShared(key)) return;
    if (!roots.has(key)) roots.set(key, read(event.oldValue));
    keep(key, read(event.newValue), 'page', false);
  }

  /** Writes one value of a key back: to the statebase, or to this browser's storage for page-only state. */
  async function applyKey(address: Address, value: Value): Promise<boolean> {
    const key = address.id;
    if (SECRET_NAME.test(key) || NOT_A_CONTROL.test(key) || isSecretText(value)) return false;
    const known = leaves(roots.get(key)).get(address.control)?.leaf;
    const leaf = known ?? (address.control === 'value' ? [] : address.control.split('.'));
    if (leaf.some((name) => SECRET_NAME.test(name) || name === '__proto__')) return false;
    if (!roots.has(key)) return false;
    const root = withLeaf(roots.get(key), leaf, value);
    const inStatebase = isShared(key) || !OUR_STORAGE.test(key);
    try {
      if (inStatebase) {
        if (!online) return false;
        roots.set(key, root);
        writes++;
        writesPending++;
        const sent = writeChain.then(() => request('/api/statebase', { [key]: root }));
        writeChain = sent.catch(() => {});
        try { await sent; } finally { writesPending--; }
      } else {
        if (root === null) localStorage.removeItem(key);
        else localStorage.setItem(key, typeof root === 'string' ? root : JSON.stringify(root));
        roots.set(key, root);
      }
      return true;
    } catch {
      return false;
    }
  }

  async function applyParameter(address: Address, value: Value): Promise<boolean> {
    const parameter = parameters.get(parameterPaths.get(trackKey(address)) ?? '');
    if (!parameter || value === null || !online) return false;
    const wanted = parameter.kind === 'number' ? Number(value) : parameter.kind === 'bool' ? Boolean(value) : String(value);
    const before = parameter.value;
    // Kept before the write, so that the next look does not report our own write as a change.
    parameter.value = wanted;
    try {
      await request('/api/params', { path: parameter.path, value: wanted });
      return true;
    } catch {
      parameter.value = before;
      return false;
    }
  }

  return {
    name: 'statebase',
    device: 'system',
    devices: ['system', 'processing'],
    get online() { return online; },
    start(listener) {
      this.stop();
      emit = listener;
      try {
        for (let storageIndex = 0; storageIndex < localStorage.length; storageIndex++) {
          const key = localStorage.key(storageIndex)!;
          if (OUR_STORAGE.test(key)) keep(key, read(localStorage.getItem(key)), 'page', true);
        }
      } catch { /* A private window can refuse storage. */ }
      window.addEventListener('storage', onStorage);
      void look(run);
    },
    stop() {
      run++;
      emit = null;
      online = false;
      stateRevision = parameterRevision = historyRevision = -1;
      clearTimeout(timer);
      if (typeof window !== 'undefined') window.removeEventListener('storage', onStorage);
    },
    present() {
      const changes: Change[] = [];
      for (const [key, root] of roots) {
        for (const [control, { value }] of leaves(root)) changes.push(keyChange(key, control, value, value, 'tap'));
      }
      for (const parameter of parameters.values()) {
        if (parameter.value !== null) changes.push(parameterChange(parameter, parameter.value as Value, undefined, 'tap'));
      }
      return changes;
    },
    apply(address, value) {
      return address.device === 'system' && !parameterPaths.has(trackKey(address)) ? applyKey(address, value) : applyParameter(address, value);
    }
  };
}
