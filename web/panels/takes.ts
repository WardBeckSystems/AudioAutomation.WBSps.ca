/*! Copyright (c) 2016 Tony Kuzub, contributor and maintainer (i@like.audio). Licensed under the Apache License, Version 2.0 (http://www.apache.org/licenses/LICENSE-2.0). Ward-Beck Systems is a trademark (Ward-Beck.com - Ward-Beck.ca). */
/**
 * TAKES: the names of the take, its saved versions, its files, and the snapshots and cue list of the Audio Tap.
 *
 * A save is always a new version: a record is added under [project, title, version] and never written over.
 * Takes are kept in IndexedDB (the database of the browser).
 *
 * Snapshots and cues are the Tap's own (/api/snapshot); the browser keeps none. Each recall, wherever it was made
 * (seen by recall.sequence), and each store, rename and delete is one event on a track of system/SNAPSHOT. Those
 * tracks are a record only: playback moves the recorded control values, never a recall.
 */
import { exportFile, fileBase, fromDecisionList } from '../export/files.ts';
import type { ExportKind } from '../export/files';
import { trackKey } from '../model.ts';
import type { Change, Context, Panel, TakeFile } from '../model';

interface Saved { project: string; title: string; version: number; saved: number; file: TakeFile }
type Name = [project: string, title: string, version: number];

/** Its own database: the store's journal has 'wbs-automation'. */
const DATABASE = 'wbs-automation-takes';
const TAKES = 'takes';

function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') { reject(new Error('this browser has no IndexedDB')); return; }
    const request = indexedDB.open(DATABASE, 1);
    request.onupgradeneeded = () => { request.result.createObjectStore(TAKES, { keyPath: ['project', 'title', 'version'] }); };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
    request.onblocked = () => reject(new Error('the database is held by another window'));
  });
}

/** Runs one transaction and gives what the work set, when the transaction is complete. */
async function transaction<Result>(mode: IDBTransactionMode, work: (store: IDBObjectStore, give: (result: Result) => void) => void): Promise<Result> {
  const database = await openDatabase();
  try {
    return await new Promise<Result>((resolve, reject) => {
      const current = database.transaction(TAKES, mode);
      let result: Result;
      current.oncomplete = () => resolve(result);
      current.onabort = current.onerror = () => reject(current.error);
      work(current.objectStore(TAKES), (value) => { result = value; });
    });
  } finally {
    database.close();
  }
}

/** Adds the take as the next version of its project and title, and gives that version. */
const saveVersion = (record: Omit<Saved, 'version'>): Promise<number> => transaction('readwrite', (store, give) => {
  const request = store.getAllKeys();
  request.onsuccess = () => {
    const versions = (request.result as Name[]).filter(([project, title]) => project === record.project && title === record.title).map((name) => name[2]);
    const version = Math.max(0, ...versions) + 1;
    store.add({ ...record, version });
    give(version);
  };
});
const listNames = (): Promise<Name[]> => transaction('readonly', (store, give) => {
  const request = store.getAllKeys();
  request.onsuccess = () => give(request.result as Name[]);
});
const readSaved = (name: Name): Promise<Saved | undefined> => transaction('readonly', (store, give) => {
  const request = store.get(name);
  request.onsuccess = () => give(request.result as Saved | undefined);
});

/** What GET /api/snapshot answers, as far as this panel reads it (the names are the Tap's own). */
export interface TapSnapshots {
  snapshots: { number: number; name: string; saved_at: number }[];
  cues: { snapshot: number; fade_seconds: number; name: string }[];
  /** The cue fired last, from 1; 0 before the first. */
  cue: number;
  recall: { sequence: number; number: number; fade_seconds: number } | null;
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

const key = (label: string, title: string, action: string): string =>
  `<button type="button" class="wbs-key" data-action="${action}" title="${title}">${label}</button>`;
const field = (label: string, name: string, title: string): string =>
  `<label class="au-field"><span class="au-name">${label}</span><input class="au-screen" data-field="${name}" maxlength="200" autocomplete="off" title="${title}"></label>`;

/** Fixed markup only: every name and every value that comes from data is set with textContent or value. */
const FACE = `
  ${field('PROJECT', 'project', 'The show or project of this take')}
  ${field('TITLE', 'title', 'The name of this take')}
  ${field('COMMENT', 'comment', 'A note that is saved with the take')}
  <div class="au-row">
    ${key('SAVE', 'Save as a new version; nothing is written over', 'save')}
    ${key('NEW', 'Start a new, empty take in this project', 'new')}
    <div class="au-screen au-state" role="status"></div>
  </div>
  <div class="au-list au-takes" role="group" aria-label="Saved takes"></div>
  <div class="au-row">
    ${key('EDL', 'Export the EDL (edit decision list) as .edl.jsonl, the master file', 'edl')}
    ${key('CSV', 'Export the events as comma-separated values', 'csv')}
    ${key('OTIO', 'Export the markers as OpenTimelineIO', 'otio')}
    ${key('MIDI', 'Export a Standard MIDI (Musical Instrument Digital Interface) File', 'midi')}
    ${key('TEXT', 'Export the edit decision list to read', 'text')}
    ${key('IMPORT', 'Load an .edl.jsonl file', 'import')}
    <input type="file" accept=".jsonl" data-field="file" hidden>
  </div>
  <label class="au-field"><span class="au-name">SNAPSHOT</span><input class="au-screen" data-field="snapshot" maxlength="48" autocomplete="off" title="Name of the next snapshot of the Audio Tap"></label>
  <label class="au-field"><span class="au-name">FADE</span><input class="au-screen" data-field="fade" type="number" min="0" max="60" step="0.5" value="0" title="Fade time in seconds, for RECALL and for a new cue"></label>
  <div class="au-row">
    ${key('STORE', 'The Audio Tap stores the console as a new snapshot', 'store')}
    ${key('RECALL', 'The Audio Tap recalls the chosen snapshot', 'recall')}
    ${key('CUE', 'Add the chosen snapshot to the end of the cue list', 'cue')}
  </div>
  <div class="au-list au-snapshots" role="group" aria-label="Snapshots"></div>
  <div class="au-row">
    ${key('BACK', 'Fire the cue before this one', 'back')}
    ${key('GO', 'Fire the next cue', 'go')}
    ${key('REMOVE CUE', 'Take the chosen cue out of the cue list', 'remove-cue')}
  </div>
  <div class="au-list au-cues" role="group" aria-label="Cue list"></div>
`;

function mount(host: HTMLElement, context: Context): () => void {
  const { store, clock, player, selection, tap } = context;
  host.innerHTML = FACE;
  const find = <Found extends Element>(query: string): Found => host.querySelector<Found>(query)!;
  const input = (name: string): HTMLInputElement => find<HTMLInputElement>(`input[data-field="${name}"]`);
  const button = (action: string): HTMLButtonElement => find<HTMLButtonElement>(`button[data-action="${action}"]`);
  const state = find<HTMLElement>('.au-state');

  /** The Tap's answer of the last look; null without a Tap. */
  let answer: TapSnapshots | null = null;
  /** The last answer seen, kept while the Tap is away, so that what was done meanwhile is still noticed. */
  let seen: TapSnapshots | null = null;
  /** The last value of each snapshot track. */
  const reported = new Map<string, string>();
  let chosen = 0;
  /** The chosen place in the cue list, from 0. */
  let cue = -1;
  let version = 0;
  let busy = false;
  let alive = true;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const contents = (): string => JSON.stringify(store.take());
  let kept = contents();
  const unsaved = (): boolean => contents() !== kept;

  /** A message on the state screen; it stays until the take changes. */
  const say = (text: string, detail = ''): void => {
    clearTimeout(timer);
    timer = undefined;
    state.textContent = text;
    state.title = detail;
  };
  const failed = (text: string, error: unknown): void => say(text, error instanceof Error ? error.message : String(error));
  const paintState = (): void => say(store.passOpen ? 'WRITING' : unsaved() ? 'NOT SAVED' : version ? `VERSION ${version}` : 'NEW');
  const paintFields = (): void => {
    const take = store.take();
    for (const name of ['project', 'title', 'comment'] as const) {
      if (document.activeElement !== input(name)) input(name).value = take[name];
    }
  };
  /** Many changes come while writing: draw at most twice a second. */
  const changed = (): void => {
    timer ??= setTimeout(() => { timer = undefined; paintFields(); paintState(); }, 500);
  };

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
  const paintLists = (): void => {
    const snapshots = answer?.snapshots ?? [];
    const cues = answer?.cues ?? [];
    if (cue >= cues.length) cue = -1;
    find('.au-snapshots').replaceChildren(...snapshots.map((snapshot) =>
      item(`${snapshot.number} ${snapshot.name}`, snapshot.number === chosen, () => { chosen = snapshot.number; paintLists(); })));
    if (!answer) {
      const away = document.createElement('div');
      away.className = 'au-screen au-no-tap';
      away.textContent = 'NO TAP';
      away.title = 'Snapshots and cues belong to the Ward-Beck Audio Tap';
      find('.au-snapshots').append(away);
    }
    // The cue fired last is lit; a chosen one too.
    find('.au-cues').replaceChildren(...cues.map((each, place) =>
      item(`${place + 1} ${each.name}`, place === (cue < 0 ? (answer?.cue ?? 0) - 1 : cue), () => { cue = place; paintLists(); })));
    const away = !answer || busy;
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
    commands += 1;
    paintLists();
    try {
      // A recall with a fade may answer only when the fade is over.
      const found = await request(body, 10000 + 1000 * 60);
      busy = false;
      if (alive) heard(found);
    } catch (error) {
      busy = false;
      if (alive) failed('TAP SAID NO', error);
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

  const paintTakes = async (): Promise<void> => {
    try {
      const names = await listNames();
      if (!alive) return;
      const current = store.take();
      find('.au-takes').replaceChildren(...names.map((name) => {
        const [project, title, number] = name;
        const here = project === current.project && title === current.title && number === version;
        return item(`${fileBase({ project, title })} V${number}`, here, () => void load(name));
      }));
    } catch (error) { failed('NO STORE', error); }
  };

  /** True when the take in hand may be thrown away. */
  const mayLeave = (): boolean => {
    if (store.passOpen) { say('HALT FIRST', 'A write pass is open'); return false; }
    return !unsaved() || window.confirm('This take is not saved. Leave it?');
  };
  const show = (file: TakeFile, its: number): void => {
    store.load(file);
    clock.frameRate = file.frameRate;
    clock.locate(0);
    version = its;
    selection.keys.clear();
    context.select();
    paintFields();
  };

  const load = async (name: Name): Promise<void> => {
    if (!mayLeave()) return;
    try {
      const record = await readSaved(name);
      if (!record || !alive) return;
      show(record.file, record.version);
      kept = contents();
      paintState();
      await paintTakes();
    } catch (error) { failed('NOT LOADED', error); }
  };

  const save = async (): Promise<void> => {
    if (store.passOpen) { say('HALT FIRST', 'A write pass is open'); return; }
    try {
      const file = structuredClone(store.take());
      const written = contents();
      version = await saveVersion({ project: file.project, title: file.title, saved: Date.now() / 1000, file });
      kept = written;
      paintState();
      await paintTakes();
    } catch (error) { failed('NOT SAVED', error); }
  };

  const newTake = (): void => {
    if (!mayLeave()) return;
    const { project } = store.take();
    show({
      format: 'wbs-automation', version: 1, project, title: '', comment: '', started: null,
      frameRate: clock.frameRate, passes: 0, tracks: [], markers: [], sets: {}
    }, 0);
    kept = contents();
    paintState();
    void paintTakes();
  };

  const download = (kind: ExportKind): void => {
    const file = exportFile(kind, store.take(), version || undefined);
    const link = document.createElement('a');
    link.href = URL.createObjectURL(new Blob([file.data], { type: file.type }));
    link.download = file.name;
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  };

  const importFile = async (): Promise<void> => {
    const picker = input('file');
    const picked = picker.files?.[0];
    picker.value = '';
    if (!picked || !mayLeave()) return;
    try {
      if (picked.size > 64 * 1024 * 1024) throw new Error('the file is too large');
      const file = fromDecisionList(await picked.text());
      if (!alive) return;
      show(file, 0);
      kept = '';
      paintState();
      await paintTakes();
    } catch (error) { failed('BAD FILE', error); }
  };

  const actions: Record<string, () => void> = {
    save: () => void save(),
    new: newTake,
    edl: () => download('edl'),
    csv: () => download('csv'),
    otio: () => download('otio'),
    midi: () => download('midi'),
    text: () => download('text'),
    import: () => input('file').click(),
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
  input('file').addEventListener('change', () => void importFile());
  for (const name of ['project', 'title', 'comment'] as const) {
    input(name).addEventListener('change', () => {
      const value = input(name).value.trim();
      if (value === store.take()[name]) return;
      // An edit by hand would end the write pass.
      if (store.passOpen) { input(name).value = store.take()[name]; say('HALT FIRST', 'A write pass is open'); return; }
      // Another project or title has its own version numbers.
      if (name !== 'comment') version = 0;
      store.edit(`take ${name}`, (_, take) => { take[name] = value; });
      paintState();
    });
  }

  const guard = (event: BeforeUnloadEvent): void => { if (unsaved()) event.preventDefault(); };
  window.addEventListener('beforeunload', guard);
  const stopStore = store.subscribe(changed);
  paintFields();
  paintLists();
  paintState();
  void paintTakes();
  void look();

  return () => {
    alive = false;
    clearTimeout(timer);
    clearTimeout(next);
    window.removeEventListener('beforeunload', guard);
    stopStore();
    host.replaceChildren();
  };
}

export const takesPanel: Panel = { id: 'takes', title: 'TAKES', mount };
