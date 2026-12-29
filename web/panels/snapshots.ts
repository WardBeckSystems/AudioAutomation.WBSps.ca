/*! Copyright (c) 2016 Tony Kuzub, contributor and maintainer (i@like.audio). Licensed under the Apache License, Version 2.0 (http://www.apache.org/licenses/LICENSE-2.0). Ward-Beck Systems is a trademark (Ward-Beck.com - Ward-Beck.ca). */
/**
 * SNAPSHOTS: the snapshots and the cue list of the Audio Tap.
 *
 * Snapshots and cues are the Tap's own (/api/snapshot); the browser keeps none. Each recall, wherever it was made
 * (seen by recall.sequence), and each store, rename and delete is one event on a track of system/SNAPSHOT. Those
 * tracks are a record only: playback moves the recorded control values, never a recall.
 */
import { trackKey } from '../model.ts';
import type { Change, Context, Panel } from '../model';
import { key } from './takes.ts';
import { recallSafeHolds } from '../recall-safes.ts';
import type { TapSafe } from '../recall-safes';

/** What GET /api/snapshot answers, as far as this panel reads it (the names are the Tap's own). */
export interface TapSnapshots {
  snapshots: { number: number; name: string; saved_at: number }[];
  cues: { snapshot: number; fade_seconds: number; name: string }[];
  /** The cue fired last, from 1; 0 before the first. */
  cue: number;
  recall: { sequence: number; number: number; fade_seconds: number } | null;
  /** What no recall may move; playback holds to it too. */
  safe?: TapSafe;
}

/** How long between two looks at the Tap, in milliseconds. */
const LOOK_EVERY_MILLISECONDS = 500;

const event = (control: string, number: number, name: string, over?: number): Change => ({
  address: { device: 'system', id: 'SNAPSHOT', control }, kind: 'choice', value: `${number} ${name}`.trim(),
  label: 'SNAPSHOT', from: 'tap', momentary: true, ...(over === undefined ? {} : { over })
});

/** What happened at the Tap between two looks. A store is seen by its time of saving, a recall by its sequence. */
export function snapshotEvents(before: TapSnapshots, after: TapSnapshots): Change[] {
  const changes: Change[] = [];
  const old = new Map(before.snapshots.map((snapshot) => [snapshot.number, snapshot]));
  for (const { number, name, saved_at } of after.snapshots) {
    const found = old.get(number);
    old.delete(number);
    if (!found || found.saved_at !== saved_at) changes.push(event('store', number, name, 0));
    else if (found.name !== name) changes.push(event('rename', number, name, 0));
  }
  for (const { number, name } of old.values()) changes.push(event('delete', number, name, 0));
  const { recall } = after;
  if (recall && recall.sequence !== before.recall?.sequence) {
    const name = after.snapshots.find((snapshot) => snapshot.number === recall.number)?.name ?? '';
    changes.push(event('recall', recall.number, name, recall.fade_seconds));
  }
  return changes;
}

/** Fixed markup only: every name and every value that comes from data is set with textContent or value. */
const FACE = `
  <label class="au-field"><span class="au-name">SNAPSHOT</span><input class="au-screen" data-field="snapshot" maxlength="48" autocomplete="off" title="Name of the next snapshot of the Audio Tap"></label>
  <label class="au-field"><span class="au-name">FADE</span><input class="au-screen" data-field="fade" type="number" min="0" max="60" step="0.5" value="0" title="Fade time in seconds, for RECALL and for a new cue"></label>
  <div class="au-screen au-tap-state" role="status"></div>
  <div class="au-row">
    ${key('STORE', 'The Audio Tap stores the console as a new snapshot', 'store')}
    ${key('RECALL', 'The Audio Tap recalls the chosen snapshot', 'recall')}
    ${key('CUE', 'Add the chosen snapshot to the end of the cue list', 'cue')}
  </div>
  <div class="au-list au-snapshot-list" role="group" aria-label="Snapshots"></div>
  <div class="au-row">
    ${key('BACK', 'Fire the cue before this one', 'back')}
    ${key('GO', 'Fire the next cue', 'go')}
    ${key('REMOVE CUE', 'Take the chosen cue out of the cue list', 'remove-cue')}
  </div>
  <div class="au-list au-cue-list" role="group" aria-label="Cue list"></div>
`;

function mount(host: HTMLElement, context: Context): () => void {
  const { store, clock, player, tap } = context;
  host.innerHTML = FACE;
  const find = <Found extends Element>(query: string): Found => host.querySelector<Found>(query)!;
  const input = (name: string): HTMLInputElement => find<HTMLInputElement>(`input[data-field="${name}"]`);
  const button = (action: string): HTMLButtonElement => find<HTMLButtonElement>(`button[data-action="${action}"]`);
  const state = find<HTMLElement>('.au-tap-state');

  /** The Tap's answer of the last look; null without a Tap. */
  let answer: TapSnapshots | null = null;
  /** The last answer seen, kept while the Tap is away, so that what was done meanwhile is still noticed. */
  let seen: TapSnapshots | null = null;
  /** The last value of each snapshot track. */
  const reported = new Map<string, string>();
  let chosen = 0;
  /** The chosen place in the cue list, from 0. */
  let cue = -1;
  let busy = false;
  let alive = true;
  /** What the Tap refused, until the next command. */
  let refusal = '';

  const item = (text: string, pressed: boolean, press: () => void): HTMLButtonElement => {
    const element = document.createElement('button');
    element.type = 'button';
    element.className = 'wbs-key au-item';
    element.textContent = text;
    element.title = text;
    element.setAttribute('aria-pressed', String(pressed));
    element.addEventListener('click', press);
    return element;
  };
  /** The screen: without a Tap it says so; after a refusal it says that. */
  const paintState = (): void => {
    state.textContent = !answer ? 'NO TAP' : refusal ? 'TAP SAID NO' : `${answer.snapshots.length} STORED`;
    state.title = !answer ? 'Snapshots and cues belong to the Ward-Beck Audio Tap' : refusal;
  };
  const paintLists = (): void => {
    const snapshots = answer?.snapshots ?? [];
    const cues = answer?.cues ?? [];
    if (cue >= cues.length) cue = -1;
    find('.au-snapshot-list').replaceChildren(...snapshots.map((snapshot) =>
      item(`${snapshot.number} ${snapshot.name}`, snapshot.number === chosen, () => { chosen = snapshot.number; paintLists(); })));
    // The cue fired last is lit; a chosen one too.
    find('.au-cue-list').replaceChildren(...cues.map((each, place) =>
      item(`${place + 1} ${each.name}`, place === (cue < 0 ? (answer?.cue ?? 0) - 1 : cue), () => { cue = place; paintLists(); })));
    const away = !answer || busy;
    paintState();
    const none = !snapshots.some((snapshot) => snapshot.number === chosen);
    button('store').disabled = away;
    button('recall').disabled = away || none;
    button('cue').disabled = away || none;
    button('go').disabled = away || answer!.cue >= cues.length;
    button('back').disabled = away || answer!.cue <= 1;
    button('remove-cue').disabled = away || cue < 0;
  };

  /** Gives one event to the player. */
  const report = (change: Change): void => {
    const { control } = change.address;
    const value = String(change.value);
    const again = reported.get(control) === value;
    reported.set(control, value);
    const given: Change = { ...change, was: null };
    player.incoming(given);
    // The player keeps what it was given and writes it again when a latched pass ends: without the fade time, that
    // write of an unchanged value adds nothing.
    delete given.over;
    // The player passes over a value that did not change; the same snapshot recalled again is still an event.
    const mode = player.mode(trackKey(change.address));
    if (again && player.recording && store.passOpen && mode !== 'off' && !mode.endsWith('read')) store.record({ ...change, was: change.value }, clock.time);
  };

  /** Takes an answer of the Tap: reports what happened since the one before, and draws it when it differs. */
  const heard = (next: TapSnapshots | null): void => {
    const differs = JSON.stringify(next) !== JSON.stringify(answer);
    answer = next;
    if (next) {
      // The last safes seen stay while the Tap is away.
      const { safe } = next;
      player.recallSafe = (address) => recallSafeHolds(safe, address);
      if (seen) snapshotEvents(seen, next).forEach(report);
      seen = next;
    }
    if (differs) paintLists();
  };

  /** Counts the commands: the answer of a look that began before one is old. */
  let commands = 0;
  const request = async (body?: object, wait = 4000): Promise<TapSnapshots> => {
    const response = await fetch(`${tap}/api/snapshot`, {
      signal: AbortSignal.timeout(wait),
      ...(body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {})
    });
    if (!response.ok) throw new Error((await response.text()).slice(0, 200) || `the Tap answered ${response.status}`);
    const found = await response.json() as TapSnapshots;
    if (!Array.isArray(found?.snapshots) || !Array.isArray(found.cues)) throw new Error('not the snapshots of a Tap');
    return found;
  };

  let next: ReturnType<typeof setTimeout> | undefined;
  const look = async (): Promise<void> => {
    const current = commands;
    let found: TapSnapshots | null = null;
    try { found = await request(); } catch { /* no Tap */ }
    if (!alive) return;
    if (current === commands && !busy) heard(found);
    next = setTimeout(() => void look(), LOOK_EVERY_MILLISECONDS);
  };

  /** Sends one command to the Tap; its answer is the state after it. */
  const command = async (body: { action: string } & Record<string, unknown>): Promise<void> => {
    if (busy || !answer) return;
    busy = true;
    refusal = '';
    commands += 1;
    paintLists();
    try {
      // A recall with a fade may answer only when the fade is over.
      const found = await request(body, 10000 + 1000 * 60);
      busy = false;
      if (alive) heard(found);
    } catch (error) {
      busy = false;
      refusal = error instanceof Error ? error.message : String(error);
    }
    commands += 1;
    if (alive) paintLists();
  };

  const fade = (): number => Math.min(60, Math.max(0, Number(input('fade').value) || 0));
  const cueList = (): { snapshot: number; fade_seconds: number }[] =>
    (answer?.cues ?? []).map(({ snapshot, fade_seconds }) => ({ snapshot, fade_seconds }));

  /** STORE never writes over: the snapshot gets the lowest free number. */
  const storeSnapshot = (): void => {
    const used = new Set(answer?.snapshots.map((snapshot) => snapshot.number));
    let number = 1;
    while (used.has(number)) number += 1;
    const name = input('snapshot').value.trim();
    chosen = number;
    input('snapshot').value = '';
    void command({ action: 'store', number, ...(name ? { name } : {}) });
  };

  const actions: Record<string, () => void> = {
    store: storeSnapshot,
    recall: () => void command({ action: 'recall', number: chosen, fade_seconds: fade() }),
    cue: () => void command({ action: 'cues', list: [...cueList(), { snapshot: chosen, fade_seconds: fade() }] }),
    go: () => { cue = -1; void command({ action: 'go' }); },
    back: () => { cue = -1; void command({ action: 'back' }); },
    'remove-cue': () => {
      const list = cueList().filter((_, place) => place !== cue);
      cue = -1;
      void command({ action: 'cues', list });
    }
  };
  for (const action of Object.keys(actions)) button(action).addEventListener('click', actions[action]);

  paintLists();
  void look();

  return () => {
    alive = false;
    clearTimeout(next);
    host.replaceChildren();
  };
}

export const snapshotsPanel: Panel = { id: 'snapshots', title: 'SNAPSHOTS', model: 'M5226', mount };
