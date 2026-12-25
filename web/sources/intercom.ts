/*! Copyright (c) 2016 Tony Kuzub, contributor and maintainer (i@like.audio). Licensed under the Apache License, Version 2.0 (http://www.apache.org/licenses/LICENSE-2.0). Ward-Beck Systems is a trademark (Ward-Beck.com - Ward-Beck.ca). */
/**
 * The intercom, the turrets and the key panels, as one source of changes.
 *
 * Two engines of the Audio Tap are followed:
 * - COMS (/api/coms) has no push and no event log, so it is polled. A key that goes down and up again between two
 *   polls is NOT seen (the FLICK key is the exception: the Tap holds it for 900 milliseconds).
 * - The Microcom simulator (/api/microcom) queues each broadcast for each connection, so a short press on it is kept
 *   until the next poll and is not lost.
 *
 * Each engine sends its requests one at a time, so that an older reply never arrives after a newer one.
 *
 * Ids: LINE01, PNL01, STN01, IFB01 (Interruptible Foldback), M451, and PNL03.KEY07 for a key cell. The control names
 * the far end of a key ('talk.LINE02'), so that playback reaches the same person after a key is assigned again.
 * Microcom ids start with the production: PROD001.PNL03.KEY07.
 */
import type { Address, Change, ControlKind, Device, Source, Value } from '../model';
import { trackKey } from '../model.ts';

/** Time between a reply and the next poll, in milliseconds. The XTM (Ward-Beck XTM console) polls COMS at this pace. */
const POLL_MILLISECONDS = 100;
/** Time before a new try when an engine does not answer, in milliseconds. */
const RETRY_MILLISECONDS = 2000;
/** The longest wait for a reply, in milliseconds, so that one lost request does not stop the polls. */
const TIMEOUT_MILLISECONDS = 5000;
/** Where the key assignments of the faces are kept in the browser. */
const ASSIGNMENTS_KEY = 'xtm.coms.keys';

/** What one control is, apart from its value now. */
type Meta = Omit<Change, 'value' | 'was' | 'from'>;
/** The raw state of an engine: its own name of each control, and the value. */
type State = Map<string, Value>;

const number2 = (value: number): string => String(value).padStart(2, '0');
/** LINE1 → LINE01. TB1, AUX1, PARTY and the router flows stay as they are. */
const padded = (name: string): string => name.replace(/^(LINE|PNL|STN|IFB|ZONE)(\d+)$/, (_, word: string, digits: string) => word + number2(Number(digits)));
/** LINE01 → LINE1: the name that the Tap knows. */
const unpadded = (name: string): string => name.replace(/^(LINE|PNL|STN|IFB|ZONE)0(\d)$/, '$1$2');
const isPanel = (name: string): boolean => /^(LINE|PNL|STN)\d+$/.test(name);

/** The key cell (1 … 9) of a line panel or a key panel that reaches `target`, as the face draws it; null when none does. */
function cellOf(panel: string, target: string): number | null {
  const match = /^(LINE|PNL)(\d)$/.exec(panel);
  if (!match) return null;
  let assigned: Record<string, string> = {};
  try { assigned = JSON.parse(localStorage.getItem(ASSIGNMENTS_KEY) || '{}')?.[panel] ?? {}; } catch { /* no storage: the default cells */ }
  const [, kind, ownNumber] = match;
  for (let cell = 0; cell < 9; cell++) {
    // Cells 0 … 7 are the panels of the same kind, the own one being PARTY; the ninth is ALL.
    const standard = cell === 8 ? 'ALL' : cell + 1 === Number(ownNumber) ? 'PARTY' : `${kind}${cell + 1}`;
    // The own cell also has the key that brings the talkback of the M451 down the panel.
    if ((assigned[cell] ?? standard) === target || (target === 'TALK' && !assigned[cell] && standard === 'PARTY')) return cell + 1;
  }
  return null;
}

/** The address of a key that has `panel` at the near end and `target` at the far end. */
function panelKey(panel: string, target: string, control: string): Address {
  if (panel.startsWith('STN')) return { device: 'turret', id: padded(panel), control };
  const cell = cellOf(panel, target);
  return { device: 'keys', id: cell ? `${padded(panel)}.KEY${number2(cell)}` : padded(panel), control };
}

const level = (address: Address, label: string, minimum: number, maximum: number): Meta => ({ address, kind: 'level', label, unit: 'dB', minimum, maximum });
const control = (device: Device, id: string, name: string, kind: ControlKind, label: string, momentary = false): Meta =>
  ({ address: { device, id, control: name }, kind, label, ...(momentary ? { momentary } : {}) });

/** One crosspoint of the COMS matrix, as a key or a knob of the panel that it belongs to. */
function crosspointMeta(source: string, destination: string, part: 'on' | 'db'): Meta {
  const isTalk = source === 'TALK' || isPanel(source);
  const suffix = part === 'db' ? '.level' : '';
  let address: Address;
  if (isPanel(source)) address = panelKey(source, destination, `talk.${padded(destination)}${suffix}`);
  else if (isPanel(destination) && (source === 'TALK' || cellOf(destination, source))) address = panelKey(destination, source, `listen.${padded(source)}${suffix}`);
  else if (source === 'TALK') address = { device: 'intercom', id: 'M451', control: `talk.${padded(destination)}${suffix}` };
  else address = { device: destination.startsWith('STN') ? 'turret' : 'intercom', id: padded(destination), control: `from.${source}${suffix}` };
  const label = `${source} to ${destination}`;
  if (part === 'db') return level(address, `${label} level`, -60, 10);
  return { address, kind: 'switch', label, ...(isTalk ? { momentary: true } : {}) };
}

/** A turret control: its wire name, its name here, and its range (none: a momentary switch). */
const TURRET_CONTROLS: ReadonlyArray<readonly [string, string, readonly [number, number] | null]> = [
  ['mic', 'microphone', null], ['talkback', 'talkback', null], ['flick', 'flick', null],
  ['spk_db', 'speaker', [-60, 10]], ['hs_l_db', 'headset.left', [-60, 10]], ['hs_r_db', 'headset.right', [-60, 10]], ['dim_db', 'dim', [-60, 0]]
];
/** An M451 control: its wire name, its name here, and its range (none: a momentary switch). */
const M451_CONTROLS: ReadonlyArray<readonly [string, string, readonly [number, number] | null]> = [
  ['op_talk', 'talk.operator', null], ['prod_talk', 'talk.producer', null], ['slate', 'slate', null],
  ['threshold_db', 'threshold', [-40, 0]], ['level_db', 'level', [-20, 10]]
];

/** The address of a receiver slot of the COMS (its input patch). */
function receiverAddress(slot: string): Address {
  if (slot === 'op' || slot === 'prod' || slot === 'program') return { device: 'intercom', id: 'M451', control: `receive.${slot === 'op' ? 'operator' : slot === 'prod' ? 'producer' : 'program'}` };
  const [, word, digits] = /^([a-z]+)(\d+)$/.exec(slot) ?? ['', slot, '1'];
  const id = `${word === 'ret' || word === 'ifb' ? 'IFB' : word === 'pnlcue' || word === 'pnl' ? 'PNL' : word === 'stn' ? 'STN' : 'LINE'}${number2(Number(digits))}`;
  return { device: word === 'stn' ? 'turret' : 'intercom', id, control: word === 'ret' ? 'return' : word.endsWith('cue') ? 'cue' : 'receive' };
}

/** The controls in a GET /api/coms reply. */
function comsState(reply: any): State {
  const state: State = new Map();
  for (const [wire] of M451_CONTROLS) if (wire in reply) state.set(`m451/${wire}`, reply[wire]);
  for (const [name, crosspoint] of Object.entries<any>(reply.xp ?? {})) {
    state.set(`crosspoint/${name}/on`, !!crosspoint.on);
    state.set(`crosspoint/${name}/db`, crosspoint.db);
  }
  for (const turret of reply.stn ?? []) for (const [wire] of TURRET_CONTROLS) if (wire in turret) state.set(`turret/${turret.n}/${wire}`, turret[wire]);
  for (const foldback of reply.ifb ?? []) {
    state.set(`foldback/${foldback.n}/depth`, foldback.depth_db);
    (foldback.order ?? []).forEach((input: string, place: number) => state.set(`foldback/${foldback.n}/${place + 1}`, input));
  }
  for (const [slot, receiver] of Object.entries<any>(reply.rx ?? {})) state.set(`receiver/${slot}`, receiver.flow);
  return state;
}

/** What a COMS control is. */
function comsMeta(name: string): Meta {
  const [group, first, second] = name.split('/') as [string, string, string];
  if (group === 'crosspoint') {
    const [source, destination] = first.split('>') as [string, string];
    return crosspointMeta(source, destination, second as 'on' | 'db');
  }
  if (group === 'receiver') return { address: receiverAddress(first), kind: 'choice', label: `input ${first}` };
  if (group === 'm451') {
    const [, here, range] = M451_CONTROLS.find(([wire]) => wire === first)!;
    return range ? level({ device: 'intercom', id: 'M451', control: here }, here, ...range) : control('intercom', 'M451', here, 'switch', here, true);
  }
  const id = `${group === 'turret' ? 'STN' : 'IFB'}${number2(Number(first))}`;
  if (group === 'turret') {
    const [, here, range] = TURRET_CONTROLS.find(([wire]) => wire === second)!;
    return range ? level({ device: 'turret', id, control: here }, `${id} ${here}`, ...range) : control('turret', id, here, 'switch', `${id} ${here}`, true);
  }
  if (second === 'depth') return level({ device: 'intercom', id, control: 'depth' }, `${id} depth`, -40, 0);
  return control('intercom', id, `order.${second}`, 'choice', `${id} interrupt ${second}`);
}

/** The POST /api/coms body that drives a control; null when the address is not one of the COMS. */
function comsBody({ id, control: name }: Address, value: Value): Record<string, unknown> | null {
  const panel = unpadded(id.split('.')[0]!);
  const key = /^(talk|listen|from)\.([A-Z][A-Z0-9-]*?)(\.level)?$/.exec(name);
  if (key) {
    const [, way, far, isLevel] = key;
    const other = unpadded(far!), own = panel === 'M451' ? 'TALK' : panel;
    const [source, destination] = way === 'talk' ? [own, other] : [other, own];
    return { xp: { src: source, dst: destination, [isLevel ? 'db' : 'on']: value } };
  }
  const receiver = (slot: string) => ({ rx: { [slot]: value ?? '' } });
  if (id === 'M451') {
    const patch = /^receive\.(operator|producer|program)$/.exec(name);
    if (patch) return receiver(patch[1] === 'operator' ? 'op' : patch[1] === 'producer' ? 'prod' : 'program');
    const found = M451_CONTROLS.find(([, here]) => here === name);
    return found ? { [found[0]]: value } : null;
  }
  const match = /^(LINE|PNL|STN|IFB)(\d\d)$/.exec(id);
  if (!match) return null;
  const word = match[1]!, number = Number(match[2]);
  if (name === 'receive') return receiver(`${word.toLowerCase()}${number}`);
  if (name === 'cue') return receiver(`${word === 'PNL' ? 'pnlcue' : 'cue'}${number}`);
  if (word === 'IFB') {
    if (name === 'return') return receiver(`ret${number}`);
    if (name === 'depth') return { ifb: { n: number, depth_db: value } };
    const order = /^order\.([1-5])$/.exec(name);
    return order ? { ifb: { n: number, slot: Number(order[1]), input: value ?? '' } } : null;
  }
  const found = word === 'STN' ? TURRET_CONTROLS.find(([, here]) => here === name) : undefined;
  return found ? { stn: { n: number, [found[0]]: value } } : null;
}

/** A port of the Microcom matrix: its production (from 1) and its name in the production (PNL03). */
interface Port { id: string; label: string }

export function intercomSource(tap: string): Source {
  let emit: ((change: Change) => void) | null = null;
  /** Grows at each start and stop, so that the polls of an earlier start end. */
  let run = 0;

  /** Reports each control of `next` that differs from `before`. `driven`: the control that this page asked for. */
  function report(before: State, next: State, describe: (name: string) => Meta, standard: (name: string) => Value, driven?: string): void {
    for (const [name, value] of next) {
      const was = before.has(name) ? before.get(name)! : standard(name);
      if (value === was) continue;
      const meta = describe(name);
      emit?.({ ...meta, value, was, from: driven === trackKey(meta.address) ? 'playback' : 'tap' });
    }
  }

  /** Runs jobs one after another. */
  function queue() {
    let tail: Promise<unknown> = Promise.resolve();
    return <Result>(job: () => Promise<Result>): Promise<Result> => {
      const result = tail.then(job);
      tail = result.catch(() => {});
      return result;
    };
  }

  /** One request: the JSON (JavaScript Object Notation) reply, or null when the engine refuses or does not answer. */
  async function call(path: string, body?: unknown): Promise<any> {
    try {
      const response = await fetch(`${tap}/api/${path}`, {
        cache: 'no-store', signal: AbortSignal.timeout(TIMEOUT_MILLISECONDS),
        ...(body === undefined ? {} : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
      });
      return response.ok ? await response.json() : null;
    } catch {
      return null;
    }
  }

  // COMS --------------------------------------------------------------------------------------------------------------
  let coms: State | null = null;
  let comsOnline = false;
  const comsQueue = queue();
  const comsStandard = (name: string): Value => (name.startsWith('crosspoint/') ? (name.endsWith('/on') ? false : 0) : null);

  function comsTake(reply: any, driven?: string): void {
    const next = comsState(reply);
    if (coms) report(coms, next, comsMeta, comsStandard, driven);
    coms = next;
  }

  async function comsPoll(started: number): Promise<void> {
    await comsQueue(async () => {
      const reply = await call('coms');
      if (run !== started) return;
      comsOnline = !!reply;
      if (reply) comsTake(reply);
    });
    if (run === started) setTimeout(() => void comsPoll(started), comsOnline ? POLL_MILLISECONDS : RETRY_MILLISECONDS);
  }

  // Microcom ----------------------------------------------------------------------------------------------------------
  let microcom: State = new Map();
  let microcomSeen = false;
  let connection: number | null = null;
  const microcomQueue = queue();
  const ports = new Map<number, Port>();
  const portNumbers = new Map<string, number>();
  let extendedKeys: Record<string, { label: string }[]> = {};
  let slice = 64;

  function keepPorts(list: any[]): void {
    for (const [globalPortId, , label] of list) {
      const short = String(label).split(' ').pop()!;
      const id = `PROD${String(Math.floor((globalPortId - 1) / slice) + 1).padStart(3, '0')}.${short}`;
      ports.set(globalPortId, { id, label: String(label) });
      portNumbers.set(id, globalPortId);
    }
  }

  function microcomMeta(name: string): Meta {
    const [group, first, second] = name.split('/') as [string, string, string];
    if (group === 'trigger') {
      const id = `PROD${String(Number(first) + 1).padStart(3, '0')}`;
      return control('intercom', id, `trigger.${number2(Number(second))}`, 'switch', `${id} external trigger ${second}`);
    }
    const port = ports.get(Number(first)) ?? { id: `PORT${first}`, label: `port ${first}` };
    if (group === 'talent') return control('intercom', port.id, second === 'mic' ? 'microphone' : 'cough', 'switch', `${port.label} ${second === 'mic' ? 'microphone' : 'cough'}`, true);
    const slot = Number(second);
    const cell = slot >= 100 ? `X${number2(slot - 99)}` : `KEY${number2(slot + 1)}`;
    return control('keys', `${port.id}.${cell}`, 'key', 'switch', `${port.label} ${extendedKeys[first]?.[slot - 100]?.label ?? cell}`, true);
  }

  /** A talent microphone is open until it is shut; each other switch is off until it is on. */
  const microcomStandard = (name: string): Value => name.startsWith('talent/') && name.endsWith('/mic');

  /** Replaces the live state by the one of a snapshot or a routes broadcast. */
  function microcomTake(message: any, driven?: string): void {
    const next: State = new Map();
    for (const [globalPortId, slot] of message.active ?? []) next.set(`key/${globalPortId}/${slot}`, true);
    for (const [production, number] of message.xt ?? []) next.set(`trigger/${production}/${number}`, true);
    for (const [globalPortId, talent] of Object.entries<any>(message.talent ?? {})) {
      next.set(`talent/${globalPortId}/mic`, !!talent.mic);
      next.set(`talent/${globalPortId}/cough`, !!talent.cough);
    }
    // What the message no longer lists is back at its standard value.
    for (const name of microcom.keys()) if (!next.has(name)) next.set(name, microcomStandard(name));
    if (microcomSeen) report(microcom, next, microcomMeta, microcomStandard, driven);
    microcom = next;
    microcomSeen = true;
  }

  /** Takes the messages of a reply in their order. Gives false when the engine answered with an error. */
  function microcomRead(messages: any[], driven?: string): boolean {
    let accepted = true;
    for (const message of messages) {
      if (message.t === 'snapshot') {
        slice = message.state.profile?.slice ?? slice;
        keepPorts(message.state.ports ?? []);
        extendedKeys = message.state.extKeys ?? {};
        microcomTake(message.state, driven);
      } else if (message.t === 'routes') microcomTake(message, driven);
      else if (message.t === 'cfgdelta') {
        keepPorts(message.ports ?? []);
        Object.assign(extendedKeys, message.extKeys);
      } else if (message.t === 'error') accepted = false;
    }
    return accepted;
  }

  async function microcomPoll(started: number): Promise<void> {
    await microcomQueue(async () => {
      if (run !== started) return;
      const reply = connection === null ? await call('microcom/open', {}) : await call(`microcom/poll?id=${connection}`);
      if (run !== started) {
        if (reply && typeof reply.id === 'number') await call('microcom/close', { id: reply.id });
        return;
      }
      // No answer: the next round opens a new connection, whose snapshot shows what changed in between.
      if (!reply) { connection = null; return; }
      if (typeof reply.id === 'number') connection = reply.id;
      microcomRead(reply.msgs ?? []);
    });
    if (run === started) setTimeout(() => void microcomPoll(started), connection === null ? RETRY_MILLISECONDS : POLL_MILLISECONDS);
  }

  async function microcomSend(data: Record<string, unknown>, driven?: string): Promise<boolean> {
    return microcomQueue(async () => {
      if (connection === null) return false;
      const reply = await call('microcom/send', { id: connection, data });
      return !!reply && microcomRead(reply.msgs ?? [], driven);
    });
  }

  /** The keys that this page holds down, and how to let each go. A stop lets them all go. */
  const held = new Map<string, () => Promise<unknown>>();

  async function drive(address: Address, value: Value): Promise<boolean> {
    const driven = trackKey(address);
    if (address.id.startsWith('PROD')) {
      const [production, short, cell] = address.id.split('.');
      const trigger = /^trigger\.(\d+)$/.exec(address.control);
      if (trigger) return microcomSend({ t: 'xt', facility: Number(production!.slice(4)) - 1, n: Number(trigger[1]), on: !!value }, driven);
      const globalPortId = portNumbers.get(`${production}.${short}`);
      if (globalPortId === undefined) return false;
      if (address.control === 'microphone' || address.control === 'cough') {
        return microcomSend({ t: 'talent', gid: globalPortId, [address.control === 'cough' ? 'cough' : 'mic']: !!value }, driven);
      }
      const match = /^(KEY|X)(\d+)$/.exec(cell ?? '');
      if (!match || address.control !== 'key') return false;
      const slot = Number(match[2]) - 1 + (match[1] === 'X' ? 100 : 0);
      // A press does nothing to a key that is in; a release lets go a pressed key only, a toggle also a latched one.
      const down = !!microcom.get(`key/${globalPortId}/${slot}`);
      if (down === !!value) return connection !== null;
      const send = (action: string) => microcomSend({ t: 'key', gid: globalPortId, slot, action }, driven);
      const done = await send(value ? 'press' : 'release');
      return done && !value && microcom.get(`key/${globalPortId}/${slot}`) ? send('toggle') : done;
    }
    const body = comsBody(address, value);
    if (!body) return false;
    return comsQueue(async () => {
      const reply = await call('coms', body);
      if (reply) comsTake(reply, driven);
      return !!reply;
    });
  }

  return {
    name: 'intercom',
    device: 'intercom',
    devices: ['intercom', 'turret', 'keys'],
    get online() { return comsOnline || connection !== null; },

    start(listener) {
      emit = listener;
      const started = ++run;
      coms = null;
      microcom = new Map();
      microcomSeen = false;
      void comsPoll(started);
      void microcomPoll(started);
    },

    stop() {
      for (const release of held.values()) void release();
      held.clear();
      run++;
      emit = null;
      void microcomQueue(async () => {
        if (connection !== null) await call('microcom/close', { id: connection });
        connection = null;
      });
    },

    present() {
      const now = (state: State, describe: (name: string) => Meta): Change[] => [...state].map(([name, value]) => ({ ...describe(name), value, from: 'tap' }));
      return [...now(coms ?? new Map(), comsMeta), ...now(microcom, microcomMeta)];
    },

    async apply(address, value) {
      const done = await drive(address, value);
      // Only the momentary switches are let go at a stop; a Microcom talent microphone is open at rest.
      const holds = /^(talk|listen)\.(?!.*\.level$)|^(talkback|flick|slate|key|cough)$/.test(address.control) && !address.control.startsWith('listen.PROGRAM')
        // A turret microphone is shut at rest; a Microcom talent microphone is not.
        || (address.device === 'turret' && address.control === 'microphone');
      if (done && holds) {
        if (value) held.set(trackKey(address), () => drive(address, false));
        else held.delete(trackKey(address));
      }
      return done;
    }
  };
}
