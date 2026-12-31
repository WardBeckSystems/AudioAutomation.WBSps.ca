/*! Copyright (c) 2016 Tony Kuzub, contributor and maintainer (i@like.audio). Licensed under the Apache License, Version 2.0 (http://www.apache.org/licenses/LICENSE-2.0). Ward-Beck Systems is a trademark (Ward-Beck.com - Ward-Beck.ca). */
/**
 * The review notes: what somebody wrote at a sample of a recording, with its answers and its state. They are kept in the
 * catalogue of the Audio Tap (GET and POST /api/catalogue/notes) and shared by every editor that names the same recording.
 *
 * - **Nothing is lost.** Each note, answer and change is kept in this browser first and leaves it when the Tap has it.
 *   Each has an identifier, so that one that is sent twice is kept once.
 * - **Nobody is written over.** A change names the revision that its writer read. If somebody was there first, the
 *   change is given up, the note is read again and the page says so.
 * - A note on a source of the recording comes with the place that the Tap found for it here; a place is never guessed.
 *
 * No part of this file draws on a page. Each text is of somebody else: show it as text and never as markup.
 */
import type { Marker, Recording, TakeFile } from './model';

export type NoteState = 'open' | 'answered' | 'done';
export interface NoteAnswer { identifier: string; text: string; writer: string | null; writtenAt: string }
/** Where a note is, in seconds from the first sample of the recording. */
export interface NotePlace { from: number; over: number; certain: boolean; cut: boolean }

export interface ReviewNote {
  identifier: string;
  /** The recording that has the note: this one, or a source of it. */
  asset: string;
  text: string;
  state: NoteState;
  /** The name, only when its owner agreed that it is shown. */
  writer: string | null;
  writtenAt: string;
  answers: NoteAnswer[];
  /** None: the place is not known, `reason` says why. */
  places: NotePlace[];
  reason: string | null;
  /** Something of it is still only in this browser. */
  waiting: boolean;
  /** Why the Tap did not take something of it. */
  refused: string | null;
}

export type NoteStatus = 'none' | 'reading' | 'ready' | 'unknown' | 'away' | 'fault';

/** The name of the writer, and whether they agree that others see it and that it goes into files. */
export interface Writer { name: string; agreed: boolean }

export interface ReviewNotes {
  /** Names the recording; undefined: none. */
  open(uuid: string | undefined): void;
  list(): readonly ReviewNote[];
  readonly status: NoteStatus;
  /** What the Tap said last when it did not do as asked, or ''. */
  readonly said: string;
  /** How many edits are only in this browser. */
  readonly waiting: number;
  /** Notes about a part that is not in this recording. */
  readonly cutAway: number;
  /** What the Tap could not follow, in its words. */
  readonly notFollowed: readonly string[];
  /** Samples in a second; null: not known, and then no note can be put on a sample. */
  readonly sampleRate: number | null;
  writer: Writer;
  /** Writes a note at a time of the recording, in seconds. Throws when it cannot be kept. */
  add(text: string, from: number, over?: number): string;
  answer(identifier: string, text: string): void;
  setState(identifier: string, state: NoteState): void;
  /** Gives up what the Tap refused of a note. */
  discard(identifier: string): void;
  /** Lets the Tap find the file of the recording and put it into its catalogue. */
  register(): Promise<void>;
  /** Sends what waits and reads the notes again. */
  refresh(): Promise<void>;
  subscribe(listener: () => void): () => void;
}

/** What waits in the browser: the body of one POST, under a key of its own, so that two windows do not lose any. */
interface Waiting {
  key: string;
  made: number;
  uuid: string;
  note: string;
  body: Record<string, unknown> & { action: 'add' | 'answer' | 'change' };
  refused?: string;
}

type Keep = Pick<Storage, 'getItem' | 'setItem' | 'removeItem' | 'key' | 'length'>;
export interface ReviewNotesOptions {
  tap: string;
  storage: Keep;
  ask?: typeof fetch;
  now?: () => number;
}

export const REFRESH_MILLISECONDS = 10_000;
const LONGEST_ASK_MILLISECONDS = 10_000;
const LONGEST_TEXT = 1000;
const WAITING = 'xtm.automation.notes.waiting.';
const WRITER = 'xtm.automation.notes.writer.v1';
const RATE = 'xtm.automation.notes.rate.v1';
const STATES: readonly NoteState[] = ['open', 'answered', 'done'];

/** Reads a UUID (Universally Unique Identifier), also with `urn:uuid:` before it. */
export function readUuid(text: string): string | null {
  const found = /^(?:urn:uuid:)?([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})$/i.exec(text.trim());
  return found ? found[1]!.toLowerCase() : null;
}

/** A new identifier. crypto.randomUUID is not there on a page without https. */
function newIdentifier(): string {
  const digits = [...crypto.getRandomValues(new Uint8Array(16))].map((byte) => byte.toString(16).padStart(2, '0')).join('');
  return `note-${digits}`;
}

type Fields = Record<string, unknown>;
const fieldsOf = (value: unknown): Fields => (value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Fields : {});
const listOf = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
const textOf = (value: unknown): string => (typeof value === 'string' ? value : '');
const rateOf = (value: unknown): number | null => (typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : null);

function writerOf(value: unknown): string | null {
  const agent = fieldsOf(value);
  return agent.agreed === true ? textOf(fieldsOf(listOf(agent.names)[0]).text) || null : null;
}

function placeOf(value: unknown): NotePlace[] {
  const place = fieldsOf(value), rate = rateOf(place.sample_rate);
  if (rate === null || typeof place.sample !== 'number') return [];
  const lasts = typeof place.duration_samples === 'number' ? place.duration_samples : 0;
  return [{ from: place.sample / rate, over: lasts / rate, certain: place.certainty === 'exact', cut: place.cut === true }];
}

const answerOf = (value: unknown): NoteAnswer => {
  const found = fieldsOf(value);
  return { identifier: textOf(found.identifier), text: textOf(found.text), writer: writerOf(found.agent), writtenAt: textOf(found.written_at) };
};

/** One note as the Tap gives it, or as this page sent it. */
function noteOf(asset: string, note: Fields, places: unknown[], reason: string | null): ReviewNote {
  return {
    identifier: textOf(note.identifier), asset, text: textOf(note.text), state: STATES.find((state) => state === note.state) ?? 'open',
    writer: writerOf(note.agent), writtenAt: textOf(note.written_at), answers: listOf(note.answers).map(answerOf),
    places: places.flatMap(placeOf), reason, waiting: false, refused: null
  };
}

/** Lays one edit that waits over the notes, so that its writer sees it at once. */
function layOver(notes: Map<string, ReviewNote>, item: Waiting, open: string): void {
  const { body } = item;
  if (body.action === 'add' && item.uuid === open && !notes.has(item.note)) {
    const fields = fieldsOf(body.note);
    notes.set(item.note, noteOf(item.uuid, fields, [{ ...fieldsOf(fields.position), certainty: 'exact' }], null));
  }
  const note = notes.get(item.note);
  if (!note) return;
  if (body.action === 'answer') {
    const reply = answerOf(body.answer);
    if (!note.answers.some((known) => known.identifier === reply.identifier)) note.answers.push(reply);
    if (note.state === 'open') note.state = 'answered';
  } else if (body.action === 'change') note.state = body.state as NoteState;
  note.waiting = true;
  note.refused = item.refused ?? note.refused;
}

/** The answer of the Tap: its status (0: it is not there) and what it said. */
interface Reply { status: number; fields: Fields }

export function createReviewNotes({ tap, storage, ask = (address, options) => fetch(address, options), now = Date.now }: ReviewNotesOptions): ReviewNotes {
  let open: string | undefined;
  let status: NoteStatus = 'none';
  let said = '';
  let answered: Fields = {};
  let shown: ReviewNote[] = [];
  let sampleRate: number | null = null;
  let last = 0;
  let running: Promise<void> | null = null;
  const listeners = new Set<() => void>();
  /** The revision of each note as this page read it, by its identifier. */
  const revisions = new Map<string, number>();

  function waiting(): Waiting[] {
    const found: Waiting[] = [];
    for (let number = 0; number < storage.length; number += 1) {
      const key = storage.key(number);
      if (!key?.startsWith(WAITING)) continue;
      try { found.push({ ...JSON.parse(storage.getItem(key)!), key }); } catch { /* not one of ours */ }
    }
    return found.sort((first, second) => first.made - second.made);
  }
  const keep = ({ key, ...item }: Waiting): void => storage.setItem(key, JSON.stringify(item));

  function draw(): void {
    const notes = new Map<string, ReviewNote>();
    for (const each of listOf(answered.notes).map(fieldsOf)) {
      const note = noteOf(textOf(each.asset), fieldsOf(each.note), listOf(each.places), textOf(each.reason) || null);
      notes.set(note.identifier, note);
    }
    if (open) for (const item of waiting()) layOver(notes, item, open);
    const first = (note: ReviewNote): number => note.places[0]?.from ?? Infinity;
    shown = [...notes.values()].sort((one, other) => (first(one) === first(other) ? 0 : first(one) - first(other)));
    listeners.forEach((listener) => listener());
  }

  async function send(method: 'GET' | 'POST', path: string, body?: object): Promise<Reply> {
    try {
      const response = await ask(`${tap}${path}`, {
        method, signal: AbortSignal.timeout(LONGEST_ASK_MILLISECONDS),
        ...(body ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {})
      });
      return { status: response.status, fields: fieldsOf(await response.json().catch(() => ({}))) };
    } catch {
      return { status: 0, fields: {} };
    }
  }

  /** After an edit of this page: the edits that it made after that one, on the same reading, still hold. */
  function follow(item: Waiting, fields: Fields): void {
    const { revision } = fields;
    if (typeof revision !== 'number' || fields.known === true) return;
    revisions.set(item.note, revision);
    for (const later of waiting()) {
      if (later.note !== item.note || later.body.action !== 'change') continue;
      const { revision: read } = later.body;
      if (read === (item.body.action === 'add' ? undefined : fields.revision_before)) keep({ ...later, body: { ...later.body, revision } });
    }
  }

  /** Sends one edit. False: the Tap is not there, and the rest waits too. */
  async function deliver(item: Waiting): Promise<boolean> {
    // A change of a note that the Tap did not have yet: nobody knows whether somebody answered it since.
    const { body } = item;
    const reply = await send('POST', '/api/catalogue/notes', body.action === 'change' ? { ...body, revision: body.revision ?? -1 } : body);
    if (reply.status === 0) return false;
    if (reply.status === 200) {
      storage.removeItem(item.key);
      follow(item, reply.fields);
    } else if (reply.status === 409) {
      storage.removeItem(item.key);
      said = 'SOMEBODY ELSE CHANGED IT';
    } else if (reply.status === 400 || reply.status === 413) {
      keep({ ...item, refused: textOf(reply.fields.error) || 'the Tap refused it' });
    } else if (reply.status !== 404) {
      said = textOf(reply.fields.error) || `THE TAP ANSWERED ${reply.status}`;
    }
    return true;
  }

  async function read(uuid: string): Promise<void> {
    const reply = await send('GET', `/api/catalogue/notes?uuid=${uuid}`);
    if (uuid !== open) return;
    if (reply.status !== 200) {
      status = reply.status === 0 ? 'away' : reply.status === 404 ? 'unknown' : 'fault';
      if (status === 'fault') said = textOf(reply.fields.error) || `THE TAP ANSWERED ${reply.status}`;
      return;
    }
    status = 'ready';
    answered = reply.fields;
    revisions.clear();
    for (const each of listOf(answered.notes).map(fieldsOf)) {
      if (typeof each.revision === 'number') revisions.set(textOf(fieldsOf(each.note).identifier), each.revision);
    }
    const rate = rateOf(answered.sample_rate);
    if (rate === null || rate === sampleRate) return;
    sampleRate = rate;
    // So that a note can be written on this recording while the Tap is away.
    try { storage.setItem(RATE, JSON.stringify({ uuid, rate })); } catch { /* the browser keeps nothing: only that is lost */ }
  }

  async function work(): Promise<void> {
    for (const { key } of waiting()) {
      // Read again: the edit before it can have given it a new revision, and another window can have sent it.
      const item = waiting().find((each) => each.key === key);
      if (item && !item.refused && !(await deliver(item))) break;
    }
    if (open) await read(open);
    draw();
  }
  function refresh(): Promise<void> {
    if (!open && !waiting().length) return Promise.resolve();
    running ??= work().finally(() => { running = null; });
    return running;
  }
  /** Once more after the work that runs now, which may have read before the last edit. */
  const again = async (): Promise<void> => { await running; await refresh(); };

  /** Keeps an edit in the browser and sends it. */
  function edit(uuid: string, note: string, body: Waiting['body']): void {
    last = Math.max(last + 1, now());
    said = '';
    try {
      keep({ key: `${WAITING}${newIdentifier()}`, made: last, uuid, note, body });
    } catch {
      throw new Error('NOT KEPT BY THE BROWSER');
    }
    draw();
    void again();
  }

  const readWriter = (): Writer => {
    try {
      const { name, agreed } = fieldsOf(JSON.parse(storage.getItem(WRITER) ?? '{}'));
      return { name: textOf(name), agreed: agreed === true };
    } catch { return { name: '', agreed: false }; }
  };
  const signed = (text: string): Fields => {
    const { name, agreed } = readWriter();
    const agent = { who: 'person', names: [{ text: name }], ...(agreed ? { agreed } : {}) };
    return { identifier: newIdentifier(), text: checked(text), written_at: new Date(now()).toISOString().replace(/\.\d+Z$/, 'Z'), ...(name ? { agent } : {}) };
  };
  const checked = (text: string): string => {
    const plain = text.trim();
    if (!plain) throw new Error('WRITE A TEXT FIRST');
    if (plain.length > LONGEST_TEXT) throw new Error(`AT MOST ${LONGEST_TEXT} CHARACTERS`);
    return plain;
  };
  const noteNamed = (identifier: string): ReviewNote => {
    const note = shown.find((each) => each.identifier === identifier);
    if (!note) throw new Error('PICK A NOTE');
    return note;
  };

  return {
    open(uuid) {
      if (uuid === open) return;
      open = uuid;
      answered = {};
      revisions.clear();
      said = '';
      sampleRate = null;
      try {
        const known = fieldsOf(JSON.parse(storage.getItem(RATE) ?? '{}'));
        if (known.uuid === uuid) sampleRate = rateOf(known.rate);
      } catch { /* not known */ }
      status = uuid ? 'reading' : 'none';
      draw();
      void again();
    },
    list: () => shown,
    get status() { return status; },
    get said() { return said; },
    get waiting() { return waiting().length; },
    get cutAway() { return typeof answered.cut_away === 'number' ? answered.cut_away : 0; },
    get notFollowed() { return listOf(answered.not_followed).map(textOf); },
    get sampleRate() { return sampleRate; },
    get writer() { return readWriter(); },
    set writer(writer) { storage.setItem(WRITER, JSON.stringify(writer)); },
    add(text, from, over = 0) {
      if (!open) throw new Error('NAME THE RECORDING FIRST');
      if (sampleRate === null) throw new Error('SAMPLE RATE NOT KNOWN');
      const sample = Math.round(from * sampleRate), lasts = Math.round(over * sampleRate);
      if (sample < 0) throw new Error('BEFORE THE RECORDING');
      const note = { ...signed(text), position: { sample, sample_rate: sampleRate, ...(lasts > 0 ? { duration_samples: lasts } : {}) } } as Fields;
      edit(open, note.identifier as string, { action: 'add', uuid: open, note });
      return note.identifier as string;
    },
    answer(identifier, text) {
      const { asset } = noteNamed(identifier);
      edit(asset, identifier, { action: 'answer', uuid: asset, note: identifier, answer: signed(text) });
    },
    setState(identifier, state) {
      const { asset } = noteNamed(identifier);
      edit(asset, identifier, { action: 'change', uuid: asset, note: identifier, state, revision: revisions.get(identifier) });
    },
    discard(identifier) {
      const items = waiting().filter((item) => item.note === identifier);
      // Without its note an answer has nothing to stand on.
      const all = items.some((item) => item.refused && item.body.action === 'add');
      for (const item of items) if (all || item.refused) storage.removeItem(item.key);
      draw();
    },
    async register() {
      if (!open) return;
      const { status: found, fields } = await send('GET', `/api/catalogue?address=${open}`);
      const { path } = fieldsOf(listOf(fields.files)[0]);
      if (typeof path === 'string') {
        const reply = await send('POST', '/api/catalogue', { action: 'register', path });
        said = reply.status === 200 ? '' : textOf(reply.fields.error) || 'THE TAP DID NOT TAKE IT';
      } else said = found === 0 ? '' : textOf(fields.reason) || textOf(fields.error) || 'THE TAP FINDS NO SUCH FILE';
      await again();
    },
    refresh,
    subscribe(listener) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    }
  };
}

/* ── the notes in a take ── */

/** Where a note stands in the take: one time for each place that it has. */
export const timesOf = (note: ReviewNote, recording: Recording | undefined): { time: number; over: number }[] =>
  (recording ? note.places.map(({ from, over }) => ({ time: recording.start + from, over })) : []);

const LONGEST_LABEL = 500;

/**
 * The take with the review notes as markers, for its files. A note that is done, or whose place is not known, is left
 * out. A marker that an imported file made from one of these notes gives way to the note as it is now.
 */
export function withNotes(take: TakeFile, notes: readonly ReviewNote[]): TakeFile {
  if (!notes.length) return take;
  const known = new Set(notes.map((note) => note.identifier));
  const made: Marker[] = notes.filter((note) => note.state !== 'done').flatMap((note) => {
    const label = [...`NOTE ${note.state.toUpperCase()}: ${note.text}${note.writer ? ` (${note.writer})` : ''}`].slice(0, LONGEST_LABEL).join('');
    return timesOf(note, take.recording).filter(({ time }) => time >= 0)
      .map(({ time, over }) => ({ time, label, ...(over ? { over } : {}), note: note.identifier }));
  });
  const own = take.markers.filter((marker) => marker.note === undefined || !known.has(marker.note));
  return { ...take, markers: [...own, ...made].sort((first, second) => first.time - second.time) };
}
