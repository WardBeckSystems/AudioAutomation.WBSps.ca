/*! Copyright (c) 2016 Tony Kuzub, contributor and maintainer (i@like.audio). Licensed under the Apache License, Version 2.0 (http://www.apache.org/licenses/LICENSE-2.0). Ward-Beck Systems is a trademark (Ward-Beck.com - Ward-Beck.ca). */
/**
 * The review notes in the TIMELINE: a strip that the REVIEW key opens. It names the recording of the take, lists the
 * notes with their answers, and writes, answers and closes them. review-notes.ts keeps and shares them.
 *
 * Every text here can be of somebody else: it goes on the page with textContent only.
 */
import type { Context, Recording } from '../model';
import { parseTimeCode } from '../clock.ts';
import { readUuid, timesOf, type NoteStatus, type ReviewNote } from '../review-notes.ts';

export interface ReviewStrip {
  key: HTMLButtonElement;
  strip: HTMLElement;
  /** The identifier of the picked note. */
  picked(): string | null;
  /** Opens the strip, ready to write a note. */
  write(): void;
  /** Calls the listener when what the lanes show of the notes has changed; gives the way to stop everything. */
  follow(listener: () => void): () => void;
}

/** What a screen of the strip takes: the dot keyboard of the console types it, there is no text field. */
interface Typed { title: string; label: string; tip: string; maximum: number; anyCase: boolean }
const TYPED: Record<'recording' | 'start' | 'text' | 'name', Typed> = {
  recording: { title: 'RECORDING UUID', label: 'Recording', maximum: 45, anyCase: false,
    tip: 'The UUID (Universally Unique Identifier) of the recording that this take goes with; empty: none. Press to type it' },
  start: { title: 'START OF THE RECORDING', label: 'Start of the recording', maximum: 14, anyCase: false,
    tip: 'The time code of the take at which the recording starts. Press to type it' },
  text: { title: 'NOTE', label: 'Text of the note or answer', maximum: 64, anyCase: true,
    tip: 'A text that was not taken stays here; ADD, ADD RANGE and ANSWER use it. Press to write a note, or the answer after A' },
  name: { title: 'YOUR NAME', label: 'Your name', maximum: 32, anyCase: true,
    tip: 'Your name on the notes that you write; it may stay empty. Others see it only with SHOW NAME. Press to type it' }
};
type TypedName = keyof typeof TYPED;

/** The keys of the two rows: [action, lettering, title]. */
const KEYS: Record<string, readonly [string, string]> = {
  'register': ['FIND IT', 'Let the Tap look for the file of this recording and put it into its catalogue'],
  'add': ['ADD', 'Write a note at the playhead'],
  'add-range': ['ADD RANGE', 'Write a note on the selected range of time'],
  'answer': ['ANSWER', 'Write an answer to the picked note (A)'],
  'done': ['DONE', 'Close the picked note, or open it again (D)'],
  'previous': ['PREVIOUS', 'Go to the note before'],
  'next': ['NEXT', 'Go to the next note'],
  'agree': ['SHOW NAME', 'You agree that others see your name, and that it goes into exported files']
};

/** Makes an element with a class. Why: the strip is built of nodes, so no text is ever read as markup. */
function made<Tag extends keyof HTMLElementTagNameMap>(tag: Tag, className: string, text = ''): HTMLElementTagNameMap[Tag] {
  const element = document.createElement(tag);
  element.className = className;
  if (text) element.textContent = text;
  return element;
}

function keyOf(action: string): HTMLButtonElement {
  const [lettering, title] = KEYS[action]!;
  const button = made('button', 'wbs-key', lettering);
  button.type = 'button';
  button.dataset.action = action;
  button.title = title;
  return button;
}

/** A screen that the dot keyboard types. */
function screenOf(name: TypedName): HTMLElement {
  const screen = made('div', `au-screen au-review-${name}`);
  screen.dataset.typed = name;
  screen.setAttribute('role', 'button');
  screen.tabIndex = 0;
  screen.setAttribute('aria-label', TYPED[name].label);
  screen.title = TYPED[name].tip;
  return screen;
}

/** The face of the strip: two rows of screens and keys, and the list between them. */
function face(strip: HTMLElement): void {
  const row = (...parts: (HTMLElement | string)[]): HTMLElement => {
    const line = made('div', 'au-row');
    line.append(...parts.map((part) => (typeof part === 'string' ? made('span', 'au-name', part) : part)));
    return line;
  };
  const state = made('div', 'au-screen au-review-state');
  state.setAttribute('role', 'status');
  const list = made('div', 'au-screen au-review-list');
  list.setAttribute('role', 'listbox');
  list.tabIndex = 0;
  list.setAttribute('aria-label', 'Review notes');
  list.title = 'Up and Down: pick. Enter: go there. A: answer. D: done or open again. Delete: give up what the Tap refused';
  strip.append(
    row('RECORDING', screenOf('recording'), 'START', screenOf('start'), keyOf('register'), state),
    list,
    row(screenOf('text'), ...['add', 'add-range', 'answer', 'done', 'previous', 'next'].map(keyOf), 'NAME', screenOf('name'), keyOf('agree')));
}

const LETTERING: Record<NoteStatus, string> = {
  none: 'NAME A RECORDING', reading: 'READING', ready: '', unknown: 'NOT IN THE CATALOGUE', away: 'NO TAP', fault: 'TAP FAULT'
};

/** The status in a few words, for the screen: 26 characters show at once. */
export function stateOf(review: NonNullable<Context['review']>): string {
  const { status, waiting, cutAway } = review;
  const count = review.list().length;
  return [LETTERING[status] || `${count} ${count === 1 ? 'NOTE' : 'NOTES'}`,
    ...(waiting ? [`${waiting} WAITING`] : []), ...(cutAway ? [`${cutAway} CUT AWAY`] : [])].join(', ');
}

/** One line on what is special about the place of a note, or ''. */
export function placeWords(note: ReviewNote, recording: string | undefined): string {
  const words: string[] = [];
  if (!note.places.length) words.push(`PLACE NOT KNOWN: ${note.reason ?? 'no reason given'}`);
  if (note.places.some((place) => !place.certain)) words.push('NEAREST SAMPLE');
  if (note.places.some((place) => place.cut)) words.push('PART OF IT IS CUT AWAY');
  if (note.asset !== recording) words.push('FROM THE SOURCE');
  return words.join(', ');
}

export function reviewStrip(context: Context, refuse: () => void): ReviewStrip {
  const { store, clock, selection, review } = context;
  const strip = document.createElement('div');
  strip.className = 'au-review';
  strip.hidden = true;
  face(strip);
  const find = <Found extends HTMLElement>(query: string): Found => strip.querySelector<Found>(query)!;
  const keys = new Map([...strip.querySelectorAll<HTMLButtonElement>('button[data-action]')].map((each) => [each.dataset.action!, each]));
  const button = (action: string): HTMLButtonElement => keys.get(action)!;
  const screen = (name: TypedName): HTMLElement => find(`.au-review-${name}`);
  const state = find('.au-review-state'), list = find('.au-review-list');
  const opener = document.createElement('button');
  opener.type = 'button';
  opener.className = 'wbs-key';
  opener.textContent = 'REVIEW';
  opener.title = 'The review notes on the recording: read, write, answer and close them (N writes one)';
  opener.hidden = !review;

  let picked: string | null = null;
  /** A text that an action did not take: it stays on the TEXT screen for the next key. */
  let draft = '';
  /** What the START and RECORDING screens say when they were typed wrongly; the next good value takes it away. */
  const typedWrongly: Partial<Record<TypedName, string>> = {};
  /** A message of this strip; the next action takes it away. */
  let message = '';
  let changed: () => void = () => {};

  const recording = (): Recording | undefined => store.take().recording;
  const notes = (): readonly ReviewNote[] => review?.list() ?? [];
  const pickedNote = (): ReviewNote | undefined => notes().find((note) => note.identifier === picked);

  function line(note: ReviewNote): HTMLElement {
    const made = document.createElement('div');
    made.className = 'au-review-note';
    made.id = `au-review-${note.identifier}`;
    made.dataset.note = note.identifier;
    made.dataset.state = note.state;
    made.setAttribute('role', 'option');
    made.setAttribute('aria-selected', String(note.identifier === picked));
    const at = timesOf(note, recording()).map(({ time, over }) => `${clock.timeCode(time)}${over ? ` – ${clock.timeCode(time + over)}` : ''}`).join(' · ');
    const marks = [placeWords(note, recording()?.uuid), note.waiting && !note.refused ? 'WAITS FOR THE TAP' : '', note.refused ? `REFUSED: ${note.refused}` : ''].filter(Boolean).join(', ');
    made.append(`${at || '--:--:--:--'}  ${note.state.toUpperCase()}  ${note.writer ? `${note.writer}: ` : ''}${note.text}${marks ? `  [${marks}]` : ''}`);
    for (const each of note.answers) {
      const reply = document.createElement('span');
      reply.className = 'au-review-answer';
      reply.textContent = `↳ ${each.writer ? `${each.writer}: ` : ''}${each.text}`;
      made.append(reply);
    }
    return made;
  }

  /** The lines as they were painted last: the same are left alone, so that a screen reader is not started again. */
  let painted = '';
  function paint(): void {
    if (!review) return;
    opener.setAttribute('aria-pressed', String(!strip.hidden));
    if (strip.hidden) return;
    const take = store.take();
    const values: Record<TypedName, string> = { recording: take.recording?.uuid ?? '', start: clock.timeCode(take.recording?.start ?? 0), text: draft, name: review.writer.name };
    for (const name of Object.keys(values) as TypedName[]) {
      const words = typedWrongly[name] ?? values[name];
      if (screen(name).dataset.shown !== words) { screen(name).dataset.shown = words; screen(name).textContent = words; }
      screen(name).setAttribute('aria-invalid', String(name in typedWrongly));
    }
    const words = message || review.said || stateOf(review);
    if (state.textContent !== words) state.textContent = words;
    state.title = [words, ...review.notFollowed].join('. ');
    button('register').hidden = review.status !== 'unknown';
    button('agree').setAttribute('aria-pressed', String(review.writer.agreed));
    const note = pickedNote();
    button('done').textContent = note?.state === 'done' ? 'REOPEN' : 'DONE';
    for (const action of ['answer', 'done']) button(action).disabled = !note;
    const contents = JSON.stringify([notes(), picked, take.recording, clock.frameRate]);
    if (contents === painted) return;
    painted = contents;
    list.replaceChildren(...notes().map(line));
    if (note) list.setAttribute('aria-activedescendant', `au-review-${note.identifier}`);
    else list.removeAttribute('aria-activedescendant');
    list.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' });
  }
  const update = (): void => { paint(); changed(); };

  /** Does an edit; what it refuses is said on the screen. */
  function attempt(work: () => void): boolean {
    message = '';
    try { work(); } catch (error) { message = error instanceof Error ? error.message : 'FAILED'; }
    update();
    return !message;
  }
  const pick = (identifier: string | null): void => { picked = identifier; message = ''; update(); };
  const goTo = (note: ReviewNote | undefined): void => {
    const place = note && timesOf(note, recording())[0];
    if (place) clock.locate(Math.max(0, place.time));
  };
  function step(direction: 1 | -1): void {
    const all = notes();
    const here = all.findIndex((note) => note.identifier === picked);
    const next = all[here < 0 ? (direction > 0 ? 0 : all.length - 1) : Math.min(all.length - 1, Math.max(0, here + direction))];
    if (next) pick(next.identifier);
  }
  /**
   * Opens the dot keyboard of the console for one screen. Why: the console has one way to type (docs/MASTER-GUIDE.md of
   * the XTM (Ward-Beck XTM console), rule 4). The list has the focus again when the keyboard closes, so A and D go on.
   */
  function type(name: TypedName, title: string, value: string, done: (text: string) => void): void {
    void import('../../../src/views/xtm/lib/dot-keyboard').then(({ openDotKeyboard }) => {
      const { maximum, anyCase } = TYPED[name];
      openDotKeyboard({ title, value, maximum, anyCase, done });
      const keyboard = document.querySelector('.dm-kbd-back');
      if (!keyboard) return;
      const closed = new MutationObserver(() => {
        if (keyboard.isConnected) return;
        closed.disconnect();
        if (!strip.hidden) list.focus();
      });
      closed.observe(document.body, { childList: true });
    });
  }
  /** Asks for the text of a note or an answer, then does the work with it. A text that the work refuses stays as the draft. */
  function written(title: string, work: (text: string) => void): void {
    type('text', title, draft, (text) => {
      draft = text;
      if (!text) { update(); return; }
      if (attempt(() => work(text))) { draft = ''; update(); }
    });
  }
  const add = (from: () => number, over: number): void => written('NOTE', (text) => {
    const { start } = recording() ?? { start: 0 };
    picked = review!.add(text, from() - start, over);
  });
  const answer = (): void => {
    const note = pickedNote();
    if (note) written('ANSWER', (text) => review!.answer(note.identifier, text));
  };
  const close = (): void => {
    const note = pickedNote();
    if (note) attempt(() => review!.setState(note.identifier, note.state !== 'done' ? 'done' : note.answers.length ? 'answered' : 'open'));
  };
  const actions: Record<string, () => void> = {
    'register': () => void review?.register(),
    'add': () => add(() => clock.time, 0),
    'add-range': () => {
      const { from, to } = selection;
      if (to > from) add(() => from, to - from);
      else attempt(() => { throw new Error('SELECT A RANGE OF TIME'); });
    },
    'answer': answer,
    'done': close,
    'previous': () => { step(-1); goTo(pickedNote()); },
    'next': () => { step(1); goTo(pickedNote()); },
    'agree': () => attempt(() => { review!.writer = { ...review!.writer, agreed: !review!.writer.agreed }; })
  };

  /** The recording belongs to the take: naming it is an edit of the take, with its step of undo. */
  function nameRecording(typed: { recording?: string; start?: string }): void {
    if (store.passOpen) { refuse(); update(); return; }
    const before = recording();
    const uuid = typed.recording === undefined ? before?.uuid : typed.recording ? readUuid(typed.recording) : undefined;
    const start = typed.start === undefined ? before?.start ?? 0 : parseTimeCode(typed.start, clock.frameRate);
    if (typed.recording !== undefined) { if (uuid === null) typedWrongly.recording = 'NOT A UUID'; else delete typedWrongly.recording; }
    if (typed.start !== undefined) { if (start === null) typedWrongly.start = 'NOT A TIME'; else delete typedWrongly.start; }
    update();
    if (uuid === null || start === null || (uuid === before?.uuid && (!uuid || clock.timeCode(start) === clock.timeCode(before!.start)))) return;
    store.edit('RECORDING', (_tracks, take) => { if (uuid) take.recording = { uuid, start }; else delete take.recording; });
  }
  /** What a press on each typed screen opens. */
  const typing: Record<TypedName, () => void> = {
    recording: () => type('recording', TYPED.recording.title, recording()?.uuid ?? '', (text) => nameRecording({ recording: text })),
    start: () => type('start', TYPED.start.title, clock.timeCode(recording()?.start ?? 0), (text) => nameRecording({ start: text })),
    text: () => actions.add!(),
    name: () => type('name', TYPED.name.title, review?.writer.name ?? '', (text) => attempt(() => { review!.writer = { ...review!.writer, name: text }; }))
  };

  opener.addEventListener('click', () => { strip.hidden = !strip.hidden; update(); });
  strip.addEventListener('click', (event) => {
    const target = event.target as Element;
    const pressed = target.closest<HTMLButtonElement>('button[data-action]');
    if (pressed && !pressed.disabled) actions[pressed.dataset.action!]?.();
    const typed = target.closest<HTMLElement>('[data-typed]');
    if (typed) typing[typed.dataset.typed as TypedName]();
    const note = target.closest<HTMLElement>('.au-review-note');
    if (note) { pick(note.dataset.note!); goTo(pickedNote()); }
  });
  strip.addEventListener('keydown', (event) => {
    const typed = (event.target as Element).closest<HTMLElement>('[data-typed]');
    if (!typed || (event.key !== 'Enter' && event.key !== ' ')) return;
    event.preventDefault();
    typing[typed.dataset.typed as TypedName]();
  });
  const keyboard: Record<string, () => void> = {
    arrowdown: () => step(1), arrowup: () => step(-1), enter: () => goTo(pickedNote()),
    a: answer,
    d: close, delete: () => { if (picked) review?.discard(picked); }
  };
  list.addEventListener('keydown', (event) => {
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    const act = keyboard[event.key.toLowerCase()];
    if (!act) return;
    event.preventDefault();
    event.stopPropagation();
    act();
  });

  return {
    key: opener, strip,
    picked: () => picked,
    write() {
      if (!review) return;
      strip.hidden = false;
      update();
      actions.add!();
    },
    follow(listener) {
      changed = listener;
      const opened = (): void => { review?.open(recording()?.uuid); paint(); };
      const stops = [store.subscribe(opened), review?.subscribe(update)];
      opened();
      return () => stops.forEach((stop) => stop?.());
    }
  };
}
