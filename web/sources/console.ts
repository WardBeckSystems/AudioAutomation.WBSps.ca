/*! Copyright (c) 2016 Tony Kuzub, contributor and maintainer (i@like.audio). Licensed under the Apache License, Version 2.0 (http://www.apache.org/licenses/LICENSE-2.0). Ward-Beck Systems is a trademark (Ward-Beck.com - Ward-Beck.ca). */
/**
 * The console as a source: channels, groups, their auxiliary sends, the auxiliary masters and the GCA (Group Control
 * Amplifier) masters of GET /api/faders, and the settings of each strip's own equaliser and compressor module of
 * GET /api/racks.
 *
 * A console ON key is told as `mute` (true = cut), so that the cut modes hold it. The POST body carries `on` again.
 */
import { trackKey } from '../model.ts';
import type { Address, Change, ControlKind, Source, Value } from '../model.ts';

/** The wait between two looks, the longest wait while the Tap is away, and the longest wait for one answer. */
const LOOK_MILLISECONDS = 100;
const LONGEST_WAIT_MILLISECONDS = 5000;
const ANSWER_MILLISECONDS = 3000;
/** The modules are read on each fifth look only: their settings move less often than the faders. */
const LOOKS_PER_MODULE_LOOK = 5;

type Fields = Record<string, unknown>;
/** The parts of the GET /api/faders reply that are read here (the names are the Tap's). */
interface Send { 'level_db': number; 'pre': boolean; 'on': boolean }
/** The second input of a channel (XTM (Ward-Beck XTM console) #429). A Tap from before it gives none. */
interface SecondInput { 'flow': string; 'label'?: string; 'sens_db': number }
interface Strip extends Fields { 'label'?: string; 'input'?: number; 'input_in_use'?: number; 'second'?: SecondInput; 'aux'?: Send[]; 'subs'?: boolean[]; 'filt_module'?: string; 'comp_module'?: string }
interface Master { 'level_db': number; 'on': boolean; 'gca'?: number }
export interface Desk { 'channels'?: (Strip & { 'ch': number })[]; 'groups'?: (Strip & { 'group': number })[]; 'aux_masters'?: Master[]; 'gcas'?: Master[] }
export interface Modules { 'racks'?: Record<string, { 'on'?: boolean; 'keyed'?: boolean; 'key_db'?: number; 'settings'?: Fields }> }

interface Range { unit?: string; minimum?: number; maximum?: number }
/** One control as it is now, and how to set it. */
export interface Control extends Range {
  address: Address;
  kind: ControlKind;
  label?: string;
  value: Value;
  path: '/api/faders' | '/api/racks';
  body(value: Value): Fields;
}

const range = (minimum: number, maximum: number, unit?: string): Range => ({ minimum, maximum, unit });
const FADER = range(-80, 15, 'dB');
const AUXILIARY = range(-60, 10, 'dB');
const BOTH_SIDES = range(-1, 1);

/** The ranges of the settings of the strip modules (Tap plugin/src/module_controls.rs). */
const gains = (limit: number, ...bands: string[]): Record<string, Range> =>
  Object.fromEntries(bands.map((band) => [`${band}_gain_db`, range(-limit, limit, 'dB')]));
const hertz = (minimum: number, maximum: number): Range => range(minimum, maximum, 'Hz');
const MODULE_RANGES: Record<string, Record<string, Range>> = {
  M462: { lf_hz: hertz(25, 400), mf_hz: hertz(400, 5400), hf_hz: hertz(1600, 24000), ...gains(15, 'lf', 'mf', 'hf') },
  M462A: { mid_hz: hertz(200, 7000), mid_q: range(0.6, 2.5), drive_pct: range(0, 100, '%'), ...gains(14, 'lf', 'mid', 'hf') },
  M462B: {
    lf_hz: hertz(30, 400), lmf_hz: hertz(150, 2000), hmf_hz: hertz(800, 8000), hf_hz: hertz(3000, 16000),
    lmf_q: range(0.5, 3), hmf_q: range(0.5, 3), ...gains(14, 'lf', 'lmf', 'hmf', 'hf')
  },
  M466: {
    sens_db: range(-8, 10, 'dB'), comp_thld_db: range(-20, 0, 'dB'), slope: range(1.5, 10),
    comp_att_ms: range(0.1, 100, 'milliseconds'), comp_rls_s: range(0.1, 5, 'seconds'), lim_thld_db: range(0, 20, 'dB'),
    lim_rls_s: range(0.1, 5, 'seconds'), ds_hz: hertz(1000, 8000), knee_db: range(0, 20, 'dB')
  }
};
/** The settings that every module may have. */
const COMMON_RANGES: Record<string, Range> = {
  pre_gain_db: range(-20, 40, 'dB'), pre_drive: range(0, 100, '%'), out_drive: range(0, 100, '%'), out_db: range(-20, 20, 'dB')
};

type Add = (id: string, control: string, kind: ControlKind, value: unknown, body: (value: Value) => Fields, extra?: Range & { label?: string }) => void;

/** Gives a list that `add` fills, for one path of the Tap. An absent field (an older Tap) makes no control. */
function collector(path: Control['path']): { controls: Map<string, Control>; add: Add } {
  const controls = new Map<string, Control>();
  const add: Add = (id, control, kind, value, body, extra) => {
    if (typeof value !== 'number' && typeof value !== 'boolean' && typeof value !== 'string') return;
    const address: Address = { device: 'console', id, control };
    controls.set(trackKey(address), { address, kind, value, path, body, ...extra });
  };
  return { controls, add };
}

const channelId = (channel: number) => `CH${String(channel).padStart(3, '0')}`;

/** Adds the controls of one channel or sub-group. `owner` is the part of the body that names it. */
function addStrip(add: Add, id: string, owner: Fields, strip: Strip): void {
  // The name is that of the source that the strip hears: input 2 while it is in use.
  const second = strip.second;
  const label = (second && strip.input_in_use === 2 ? second.label : strip.label) || undefined;
  const set = (key: string) => (value: Value): Fields => ({ ...owner, [key]: value });
  const level = (control: string, key: string, limits: Range) => add(id, control, 'level', strip[key], set(key), { ...limits, label });
  const key = (control: string, wire: string) => add(id, control, 'switch', strip[wire], set(wire), { label });
  level('fader', 'level_db', FADER);
  if (typeof strip.on === 'boolean') add(id, 'mute', 'switch', !strip.on, (value) => ({ ...owner, on: !value }), { label });
  level('pan', 'pan', BOTH_SIDES);
  level('push', 'push', BOTH_SIDES);
  level('pull', 'pull', BOTH_SIDES);
  level('sensitivity', 'sens_db', range(-20, 20, 'dB'));
  key('equaliser', 'filt');
  key('compressor', 'comp');
  key('insert', 'ins');
  key('solo', 'solo');
  key('master-1', 'm1');
  key('master-2', 'm2');
  strip.subs?.forEach((assigned, sub) =>
    add(id, `sub-${sub + 1}`, 'switch', assigned, (value) => ({ ...owner, subs: { [sub + 1]: value } }), { label }));
  add(id, 'gca', 'choice', strip.gca, set('gca'), { minimum: 0, maximum: 8, label });
  add(id, 'source', 'choice', strip.flow, set('flow'), { label });
  if (second) {
    // The two inputs of a channel: the pick fades between them; each has its own source and sensitivity.
    add(id, 'input', 'choice', strip.input, set('input'), { minimum: 1, maximum: 2, label });
    add(id, 'second-source', 'choice', second.flow, (value) => ({ ...owner, second: { flow: value } }), { label });
    add(id, 'second-sensitivity', 'level', second.sens_db, (value) => ({ ...owner, second: { sens_db: value } }), { ...range(-20, 20, 'dB'), label });
  }
  strip.aux?.forEach((send, position) => {
    const auxiliary = position + 1;
    const sendBody = (wire: string) => (value: Value): Fields => ({ ...owner, aux: auxiliary, [wire]: value });
    add(id, `aux${auxiliary}.level`, 'level', send.level_db, sendBody('level_db'), { ...AUXILIARY, label });
    add(id, `aux${auxiliary}.mute`, 'switch', !send.on, (value) => ({ ...owner, aux: auxiliary, on: !value }), { label });
    add(id, `aux${auxiliary}.before-fader`, 'switch', send.pre, sendBody('pre'), { label });
  });
}

function addMaster(add: Add, id: string, owner: Fields, master: Master, limits: Range): void {
  add(id, 'fader', 'level', master.level_db, (value) => ({ ...owner, level_db: value }), limits);
  add(id, 'mute', 'switch', !master.on, (value) => ({ ...owner, on: !value }));
}

export function deskControls(desk: Desk): Map<string, Control> {
  const { controls, add } = collector('/api/faders');
  desk.channels?.forEach((strip) => addStrip(add, channelId(strip.ch), { ch: strip.ch }, strip));
  desk.groups?.forEach((strip) => addStrip(add, `GRP${strip.group}`, { group: strip.group }, strip));
  desk.aux_masters?.forEach((master, position) => addMaster(add, `AUX${position + 1}`, { aux_master: position + 1 }, master, AUXILIARY));
  desk.gcas?.forEach((master) => addMaster(add, `GCA${master.gca}`, { gca: master.gca }, master, FADER));
  return controls;
}

/** The controls of the equaliser and compressor module of each strip, under the strip's own id. */
export function moduleControls(desk: Desk, modules: Modules): Map<string, Control> {
  const { controls, add } = collector('/api/racks');
  const strips: [string, Strip][] = [
    ...(desk.channels ?? []).map((strip): [string, Strip] => [channelId(strip.ch), strip]),
    ...(desk.groups ?? []).map((strip): [string, Strip] => [`GRP${strip.group}`, strip])
  ];
  for (const [id, strip] of strips) {
    const label = strip.label || undefined;
    for (const [insert, moduleId] of [['equaliser', strip.filt_module], ['compressor', strip.comp_module]] as const) {
      const module = moduleId ? modules.racks?.[moduleId] : undefined;
      if (!module) continue;
      const ranges = MODULE_RANGES[moduleId!.split('.')[0]!] ?? {};
      add(id, `${insert}.in`, 'switch', module.on, (value) => ({ id: moduleId, on: value }), { label });
      if (module.keyed) add(id, `${insert}.key-level`, 'level', module.key_db, (value) => ({ id: moduleId, key_db: value }), { ...range(-20, 20, 'dB'), label });
      for (const [setting, value] of Object.entries(module.settings ?? {})) {
        const kind: ControlKind = typeof value === 'number' ? 'level' : typeof value === 'boolean' ? 'switch' : 'choice';
        add(id, `${insert}.${setting}`, kind, value, (next) => ({ id: moduleId, settings: { [setting]: next } }),
          { ...(ranges[setting] ?? COMMON_RANGES[setting]), label });
      }
    }
  }
  return controls;
}

/** The modules keep some numbers in single precision, so an exact match is not asked for. */
const same = (first: Value, second: Value) =>
  typeof first === 'number' && typeof second === 'number' ? Math.abs(first - second) < 1e-4 : first === second;

function changeOf(control: Control, was?: Value): Change {
  const { address, kind, value, label, unit, minimum, maximum } = control;
  return { address, kind, value, was, label, unit, minimum, maximum, from: 'tap' };
}

export function consoleSource(tap: string): Source {
  /** What each control was at the last look, or what was last sent to it. */
  const known = new Map<string, Control>();
  /** Controls with a send of ours: a look asked for before the send was answered tells nothing about them. */
  const sent = new Map<string, { pending: number; staleLook: number; queue: Promise<boolean> }>();
  let desk: Desk = {};
  let emit: ((change: Change) => void) | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let run = 0;
  let look = 0;
  let looksSinceModules = 0;
  let wait = LOOK_MILLISECONDS;
  let online = false;

  async function read<Reply>(path: string): Promise<Reply> {
    const response = await fetch(`${tap}${path}`, { cache: 'no-store', signal: AbortSignal.timeout(ANSWER_MILLISECONDS) });
    if (!response.ok) throw new Error(`${path}: ${response.status}`);
    return await response.json() as Reply;
  }

  /** Keeps what a look found and reports what moved. A control seen for the first time is silent. */
  function absorb(controls: Map<string, Control>, askedAt: number): void {
    for (const [key, control] of controls) {
      const ours = sent.get(key);
      if (ours && (ours.pending > 0 || askedAt <= ours.staleLook)) continue;
      const before = known.get(key);
      known.set(key, control);
      if (before && !same(before.value, control.value)) emit?.(changeOf(control, before.value));
    }
  }

  async function poll(myRun: number): Promise<void> {
    try {
      const deskLook = ++look;
      const reply = await read<Desk>('/api/faders');
      if (myRun !== run) return;
      desk = reply;
      online = true;
      wait = LOOK_MILLISECONDS;
      absorb(deskControls(desk), deskLook);
      if (looksSinceModules++ % LOOKS_PER_MODULE_LOOK === 0) {
        const moduleLook = ++look;
        // A Tap without the racks still has its console: that failure is not "away".
        const modules = await read<Modules>('/api/racks').catch(() => undefined);
        if (myRun !== run) return;
        if (modules) absorb(moduleControls(desk, modules), moduleLook);
      }
    } catch {
      if (myRun !== run) return;
      online = false;
      wait = Math.min(wait * 2, LONGEST_WAIT_MILLISECONDS);
    }
    timer = setTimeout(() => void poll(myRun), wait);
  }

  /** Gives the value as the control takes it, or undefined when it does not fit. */
  function fitted(control: Control, value: Value): Value | undefined {
    if (control.kind === 'switch') return value === null ? undefined : Boolean(value);
    if (typeof control.value !== typeof value) return undefined;
    if (typeof value !== 'number') return value;
    if (!Number.isFinite(value)) return undefined;
    return Math.min(control.maximum ?? value, Math.max(control.minimum ?? value, value));
  }

  function apply(address: Address, value: Value): Promise<boolean> {
    const key = trackKey(address);
    const control = known.get(key);
    const next = control && fitted(control, value);
    if (!control || next === undefined) return Promise.resolve(false);
    const ours = sent.get(key) ?? { pending: 0, staleLook: 0, queue: Promise.resolve(true) };
    sent.set(key, ours);
    ours.pending++;
    known.set(key, { ...control, value: next });
    // One send at a time for each control, so that an older value never lands after a newer one.
    ours.queue = ours.queue.then(async () => {
      let taken = false;
      try {
        const response = await fetch(`${tap}${control.path}`, {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(control.body(next)),
          signal: AbortSignal.timeout(ANSWER_MILLISECONDS)
        });
        taken = response.ok;
      } catch { /* The Tap is away: the answer is false. */ }
      ours.pending--;
      ours.staleLook = look;
      // A refused send: what was there before is what is there still.
      if (!taken && ours.pending === 0) known.set(key, control);
      return taken;
    });
    return ours.queue;
  }

  return {
    name: 'CONSOLE',
    device: 'console',
    start(listener) {
      this.stop();
      emit = listener;
      known.clear();
      looksSinceModules = 0;
      wait = LOOK_MILLISECONDS;
      void poll(run);
    },
    stop() {
      run++;
      clearTimeout(timer);
      emit = undefined;
      online = false;
    },
    present: () => [...known.values()].map((control) => changeOf(control)),
    apply,
    get online() { return online; }
  };
}
