/*! Copyright (c) 2016 Tony Kuzub, contributor and maintainer (i@like.audio). Licensed under the Apache License, Version 2.0 (http://www.apache.org/licenses/LICENSE-2.0). Ward-Beck Systems is a trademark (Ward-Beck.com - Ward-Beck.ca). */
/**
 * TAKES: the names of the take, its saved versions and its files. The snapshots and cue list are snapshots.ts.
 *
 * A save is always a new version: a record is added under [project, title, version] and never written over.
 * Takes are kept in IndexedDB (the database of the browser).
 */
import { exportFile, fileBase, fromDecisionList } from '../export/files.ts';
import { readJournal, takeOfJournal } from '../tap-journal.ts';
import type { ExportKind } from '../export/files';
import type { Context, Panel, TakeFile } from '../model';
import { withNotes } from '../review-notes.ts';
import { ask } from '../../../src/app/ask.ts';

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

export const key = (label: string, title: string, action: string): string =>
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
  <div class="au-list au-take-list" role="group" aria-label="Saved takes"></div>
  <div class="au-row">
    ${key('EDL', 'Export the EDL (edit decision list) as .edl.jsonl, the master file', 'edl')}
    ${key('CSV', 'Export the events as comma-separated values', 'csv')}
    ${key('OTIO', 'Export the markers as OpenTimelineIO', 'otio')}
    ${key('MIDI', 'Export a Standard MIDI (Musical Instrument Digital Interface) File', 'midi')}
    ${key('TEXT', 'Export the edit decision list to read', 'text')}
    ${key('IMPORT', 'Load an .edl.jsonl file', 'import')}
    ${key('TAP LOG', 'Load the commands that the Audio Tap journalled while SPROCKETS recorded', 'journal')}
    <input type="file" accept=".jsonl" data-field="file" hidden>
  </div>
`;

function mount(host: HTMLElement, context: Context): () => void {
  const { store, clock, player, selection } = context;
  host.innerHTML = FACE;
  const find = <Found extends Element>(query: string): Found => host.querySelector<Found>(query)!;
  const input = (name: string): HTMLInputElement => find<HTMLInputElement>(`input[data-field="${name}"]`);
  const button = (action: string): HTMLButtonElement => find<HTMLButtonElement>(`button[data-action="${action}"]`);
  const state = find<HTMLElement>('.au-state');

  let version = 0;
  let passesKept = store.take().passes;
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
  const paintTakes = async (): Promise<void> => {
    try {
      const names = await listNames();
      if (!alive) return;
      const current = store.take();
      find('.au-take-list').replaceChildren(...names.map((name) => {
        const [project, title, number] = name;
        const here = project === current.project && title === current.title && number === version;
        return item(`${fileBase({ project, title })} V${number}`, here, () => void load(name));
      }));
    } catch (error) { failed('NO STORE', error); }
  };

  /** True when the take in hand may be thrown away. */
  const mayLeave = async (): Promise<boolean> => {
    if (store.passOpen) { say('HALT FIRST', 'A write pass is open'); return false; }
    return !unsaved() || ask('This take is not saved. Leave it?', 'LEAVE IT');
  };
  const show = (file: TakeFile, its: number): void => {
    passesKept = file.passes;
    store.load(file);
    clock.frameRate = file.frameRate;
    clock.locate(0);
    version = its;
    selection.keys.clear();
    context.select();
    paintFields();
  };

  const load = async (name: Name): Promise<void> => {
    if (!(await mayLeave())) return;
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

  const newTake = async (): Promise<void> => {
    if (!(await mayLeave()) || !alive) return;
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
    const file = exportFile(kind, withNotes(store.take(), context.review?.list() ?? []), version || undefined);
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
    if (!picked || !(await mayLeave())) return;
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

  const loadJournal = async (): Promise<void> => {
    if (!(await mayLeave())) return;
    try {
      const answer = await readJournal(context.tap);
      if (!alive) return;
      if (!answer.events.length) { say('NO TAP LOG', 'The Audio Tap has journalled no command since it started'); return; }
      show(takeOfJournal(answer, clock.frameRate), 0);
      kept = '';
      if (answer.lost) say('TAP LOG INCOMPLETE', `${answer.lost} commands came too fast for the Audio Tap and are missing`);
      paintState();
      await paintTakes();
    } catch (error) { failed('NO TAP LOG', error); }
  };

  const actions: Record<string, () => void> = {
    journal: () => void loadJournal(),
    save: () => void save(),
    new: newTake,
    edl: () => download('edl'),
    csv: () => download('csv'),
    otio: () => download('otio'),
    midi: () => download('midi'),
    text: () => download('text'),
    import: () => input('file').click()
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

  /* Each pass that is kept is saved as a new version of the take, so that no pass is lost with a reload and every one can
     be gone back to. Only after this page has recorded: a take read back from the journal is not saved again. */
  let recorded = false;
  const stopPlayer = player.subscribe(() => { recorded ||= player.recording; });
  let wasOpen = store.passOpen;
  const keepPass = (): void => {
    const ended = wasOpen && !store.passOpen;
    wasOpen = store.passOpen;
    if (wasOpen) return;
    const { passes } = store.take();
    const grew = passes > passesKept;
    passesKept = passes;
    if (ended && grew && recorded && !player.following) void save();
  };
  const stopKeeping = store.subscribe(keepPass);
  const guard = (event: BeforeUnloadEvent): void => { if (unsaved()) event.preventDefault(); };
  window.addEventListener('beforeunload', guard);
  const stopStore = store.subscribe(changed);
  paintFields();
  paintState();
  void paintTakes();

  return () => {
    alive = false;
    clearTimeout(timer);
    window.removeEventListener('beforeunload', guard);
    stopStore();
    stopKeeping();
    stopPlayer();
    host.replaceChildren();
  };
}

export const takesPanel: Panel = { id: 'takes', title: 'TAKES', model: 'M5225', mount };
