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

const key = (lettering: string, title: string, action: string): string =>
  `<button type="button" class="wbs-key" data-action="${action}" title="${title}">${lettering}</button>`;

/** Fixed markup only. */
const FACE = `
  <div class="au-row">
    <span class="au-name">RECORDING</span>
    <input class="au-screen au-review-recording" autocomplete="off" spellcheck="false" maxlength="60" placeholder="UUID" aria-label="Recording" title="The UUID (Universally Unique Identifier) of the recording that this take goes with; empty: none">
    <span class="au-name">START</span>
    <input class="au-screen au-review-start" autocomplete="off" maxlength="14" aria-label="Start of the recording" title="The time code of the take at which the recording starts">
    ${key('FIND IT', 'Let the Tap look for the file of this recording and put it into its catalogue', 'register')}
    <div class="au-screen au-review-state" role="status"></div>
  </div>
  <div class="au-screen au-review-list" role="listbox" tabindex="0" aria-label="Review notes" title="Up and Down: pick. Enter: go there. A: answer. D: done or open again. Delete: give up what the Tap refused"></div>
  <div class="au-row">
    <input class="au-screen au-review-text" autocomplete="off" maxlength="1000" aria-label="Text of the note or answer" placeholder="WRITE A NOTE" title="The text of a new note, or of an answer. Enter: add or answer. Escape: back to the list">
    ${key('ADD', 'Add the text as a note at the playhead', 'add')}
    ${key('ADD RANGE', 'Add the text as a note on the selected range of time', 'add-range')}
    ${key('ANSWER', 'Add the text as an answer to the picked note (A)', 'answer')}
    ${key('DONE', 'Close the picked note, or open it again (D)', 'done')}
    ${key('PREVIOUS', 'Go to the note before', 'previous')}
    ${key('NEXT', 'Go to the next note', 'next')}
    <span class="au-name">NAME</span>
    <input class="au-screen au-review-name" autocomplete="off" maxlength="80" aria-label="Your name" title="Your name on the notes that you write; it may stay empty. Others see it only with SHOW NAME">
    ${key('SHOW NAME', 'You agree that others see your name, and that it goes into exported files', 'agree')}
  </div>
`;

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
  strip.innerHTML = FACE;
  const find = <Found extends HTMLElement>(query: string): Found => strip.querySelector<Found>(query)!;
  const button = (action: string): HTMLButtonElement => find(`button[data-action="${action}"]`);
  const field = (name: string): HTMLInputElement => find(`.au-review-${name}`);
  const state = find('.au-review-state'), list = find('.au-review-list');
  const opener = document.createElement('button');
  opener.type = 'button';
  opener.className = 'wbs-key';
  opener.textContent = 'REVIEW';
  opener.title = 'The review notes on the recording: read, write, answer and close them (N writes one)';
  opener.hidden = !review;

  let picked: string | null = null;
  /** ANSWER was asked for: Enter in the text answers this note. */
  let answering: string | null = null;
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
    const values = { recording: take.recording?.uuid ?? '', start: clock.timeCode(take.recording?.start ?? 0), name: review.writer.name };
    for (const [name, value] of Object.entries(values)) if (document.activeElement !== field(name)) field(name).value = value;
    const words = message || review.said || stateOf(review);
    if (state.textContent !== words) state.textContent = words;
    state.title = [words, ...review.notFollowed].join('. ');
    button('register').hidden = review.status !== 'unknown';
    button('agree').setAttribute('aria-pressed', String(review.writer.agreed));
    const note = pickedNote();
    button('done').textContent = note?.state === 'done' ? 'REOPEN' : 'DONE';
    for (const action of ['answer', 'done']) button(action).disabled = !note;
    field('text').placeholder = answering ? 'WRITE AN ANSWER' : 'WRITE A NOTE';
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
  const pick = (identifier: string | null): void => { picked = identifier; answering = null; message = ''; update(); };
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
  /** An empty text goes to the field in place of an error: the key was pressed to write. */
  function written(work: (text: string) => void): void {
    const { value } = field('text');
    if (!value.trim()) { field('text').focus(); update(); return; }
    if (attempt(() => work(value))) { field('text').value = ''; answering = null; update(); }
  }
  const add = (from: number, over: number): void => written((text) => {
    const { start } = recording() ?? { start: 0 };
    picked = review!.add(text, from - start, over);
  });
  const answer = (): void => {
    const note = pickedNote();
    if (!note) return;
    answering = note.identifier;
    written((text) => review!.answer(note.identifier, text));
  };
  const close = (): void => {
    const note = pickedNote();
    if (note) attempt(() => review!.setState(note.identifier, note.state !== 'done' ? 'done' : note.answers.length ? 'answered' : 'open'));
  };
  const actions: Record<string, () => void> = {
    'register': () => void review?.register(),
    'add': () => { answering = null; add(clock.time, 0); },
    'add-range': () => {
      answering = null;
      if (selection.to > selection.from) add(selection.from, selection.to - selection.from);
      else attempt(() => { throw new Error('SELECT A RANGE OF TIME'); });
    },
    'answer': answer,
    'done': close,
    'previous': () => { step(-1); goTo(pickedNote()); },
    'next': () => { step(1); goTo(pickedNote()); },
    'agree': () => attempt(() => { review!.writer = { ...review!.writer, agreed: !review!.writer.agreed }; })
  };

  /** The recording belongs to the take: naming it is an edit of the take, with its step of undo. */
  function nameRecording(): void {
    if (store.passOpen) { refuse(); update(); return; }
    const before = recording();
    const text = field('recording').value.trim();
    const uuid = text ? readUuid(text) : undefined;
    const start = parseTimeCode(field('start').value, clock.frameRate);
    field('recording').setAttribute('aria-invalid', String(uuid === null));
    field('start').setAttribute('aria-invalid', String(start === null));
    if (uuid === null || start === null || (uuid === before?.uuid && (!uuid || clock.timeCode(start) === clock.timeCode(before!.start)))) return;
    store.edit('RECORDING', (_tracks, take) => { if (uuid) take.recording = { uuid, start }; else delete take.recording; });
  }

  opener.addEventListener('click', () => { strip.hidden = !strip.hidden; update(); });
  strip.addEventListener('click', (event) => {
    const target = event.target as Element;
    const pressed = target.closest<HTMLButtonElement>('button[data-action]');
    if (pressed && !pressed.disabled) actions[pressed.dataset.action!]?.();
    const note = target.closest<HTMLElement>('.au-review-note');
    if (note) { pick(note.dataset.note!); goTo(pickedNote()); }
  });
  field('recording').addEventListener('change', nameRecording);
  field('start').addEventListener('change', nameRecording);
  field('name').addEventListener('change', () => attempt(() => { review!.writer = { ...review!.writer, name: field('name').value.trim() }; }));
  field('text').addEventListener('keydown', (event) => {
    if (event.key === 'Escape') { answering = null; list.focus(); paint(); } else if (event.key === 'Enter' && !event.isComposing) {
      if (answering && pickedNote()) answer();
      else actions.add!();
    }
  });
  const keyboard: Record<string, () => void> = {
    arrowdown: () => step(1), arrowup: () => step(-1), enter: () => goTo(pickedNote()),
    a: () => { if (pickedNote()) { answering = picked; field('text').focus(); paint(); } },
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
      answering = null;
      update();
      field('text').focus();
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
