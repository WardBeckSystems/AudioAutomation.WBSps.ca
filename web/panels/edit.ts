/*! Copyright (c) 2016 Tony Kuzub, contributor and maintainer (i@like.audio). Licensed under the Apache License, Version 2.0 (http://www.apache.org/licenses/LICENSE-2.0). Ward-Beck Systems is a trademark (Ward-Beck.com - Ward-Beck.ca). */
/**
 * The EDIT panel: FROM, TO and TARGET times, the selected tracks, and one key for each edit of web/edit.ts.
 * Every edit is tried on copies first, so a refused one is named on the screen and leaves no step of undo.
 */
import type { Context, Panel, TakeFile, Track } from '../model';
import type { Report } from '../edit.ts';
import { fromDecisionList } from '../export/files.ts';
import { foldTrim } from '../take.ts';
import { clearRange, copy, cutTime, extract, insertTime, merge, moveMarkers, previewTrim, shift, splice, swap, thin, trim } from '../edit.ts';
import { escapeMarkup } from '../../../src/core/escape-markup';

type Field = 'from' | 'to' | 'target';
type Operation = (tracks: Track[], take: TakeFile, keys: string[]) => Report;


const keyButton = (action: string, legend: string, title: string): string =>
  `<button type="button" class="wbs-key" data-action="${action}" title="${escapeMarkup(title)}">${legend}</button>`;

const timeRow = (field: Field, legend: string): string =>
  `<div class="au-row au-field"><span class="au-legend">${legend}</span>`
  + `<input class="au-screen au-time" data-field="${field}" aria-label="${legend} time" spellcheck="false" autocomplete="off">`
  + `${keyButton(`now-${field}`, 'NOW', `Take the time now as ${legend}`)}</div>`;

const face = `
  ${timeRow('from', 'FROM')}${timeRow('to', 'TO')}${timeRow('target', 'TARGET')}
  <div class="au-row">${keyButton('whole', 'WHOLE', 'The whole take, not only FROM to TO')}${keyButton('reset', 'RESET', 'All three times back to the start')}</div>
  <div class="au-screen au-tracks" aria-label="Selected tracks"></div>
  <div class="au-row au-field"><span class="au-legend">TRIM</span><input class="au-screen au-amount" aria-label="Trim amount in decibels" inputmode="decimal" autocomplete="off"></div>
  <div class="au-row">${keyButton('step--0.25', '−.25', 'Trim 0.25 decibels down')}${keyButton('step--0.1', '−.10', 'Trim 0.10 decibels down')}${keyButton('step-0.1', '+.10', 'Trim 0.10 decibels up')}${keyButton('step-0.25', '+.25', 'Trim 0.25 decibels up')}</div>
  <div class="au-row">${keyButton('preview', 'PREVIEW', 'Show what the trim would do, changing nothing')}${keyButton('other', 'A/B', 'Back to the amount before this one, and again to return')}${keyButton('trim', 'TRIM', 'Trim the levels by the amount')}${keyButton('cancel', 'CANCEL', 'Drop the trim')}</div>
  <div class="au-row au-choice" hidden>${keyButton('modify', 'MODIFY', 'Keep the amount for the new selection')}${keyButton('trim-held', 'TRIM', 'Trim the tracks of the preview')}${keyButton('restart', 'RESET', 'Start again at zero with the new selection')}${keyButton('cancel', 'CANCEL', 'Drop the trim')}</div>
  <div class="au-row">${keyButton('clear', 'CLEAR', 'Take away the moves in the range')}${keyButton('extract', 'EXTRACT', 'Keep only the range')}${keyButton('thin', 'THIN', 'Fewer fader points: at most ten a second inside a touch')}</div>
  <div class="au-row">${keyButton('copy', 'COPY', 'The range of the first selected track onto the others')}${keyButton('swap', 'SWAP', 'Two selected tracks change places in the range')}${keyButton('fold-trim', 'FOLD', 'Fold trim: write the trim layer of the selected tracks into their moves')}${keyButton('clear-trim', 'NO TRIM', 'Clear trim: take the trim layer of the selected tracks away')}</div>
  <div class="au-row">${keyButton('splice', 'SPLICE', 'Lay the range again at TARGET')}${keyButton('shift', 'SHIFT', 'Move the range to TARGET')}</div>
  <div class="au-row">${keyButton('cut-time', 'CUT TIME', 'Remove the time from FROM to TO; later moves come earlier')}${keyButton('insert-time', 'ADD TIME', 'Put in empty time at FROM, as long as FROM to TO')}</div>
  <div class="au-row">${keyButton('file', 'TAKE FILE', 'Choose another saved take to merge from')}${keyButton('merge', 'MERGE', 'The range of the selected tracks out of the chosen take')}<input type="file" class="au-file" accept=".jsonl" hidden></div>
  <div class="au-screen au-source" aria-label="Take to merge from"></div>
  <div class="au-row">${keyButton('undo', 'UNDO', 'Undo the last edit')}${keyButton('redo', 'REDO', 'Redo it')}</div>
  <div class="au-screen au-message" role="status"></div>`;

/** The take time of hours:minutes:seconds:frames (or of plain seconds), found by asking the clock, so it agrees with it. */
function readTime(context: Context, text: string): number {
  const trimmed = text.trim();
  if (/^\d+(\.\d+)?$/.test(trimmed)) return Number(trimmed);
  const parts = trimmed.split(/[:;]/);
  if (parts.length !== 4 || parts.some((part) => !/^\d+$/.test(part))) throw new Error('BAD TIME');
  const rank = (code: string): number => code.split(/[:;]/).reduce((total, part) => total * 1000 + Number(part), 0);
  const wanted = rank(trimmed);
  let low = 0;
  let high = 360000;
  while (high - low > 0.0005) {
    const middle = (low + high) / 2;
    if (rank(context.clock.timeCode(middle)) < wanted) low = middle;
    else high = middle;
  }
  if (rank(context.clock.timeCode(high)) !== wanted) throw new Error('NO SUCH FRAME');
  return Math.round(high * 1000) / 1000;
}

function mount(host: HTMLElement, context: Context): () => void {
  const { store, clock, selection } = context;
  host.innerHTML = face;
  const find = <Kind extends Element = HTMLElement>(query: string): Kind => host.querySelector<HTMLElement>(query) as unknown as Kind;
  const amountInput = find<HTMLInputElement>('.au-amount');
  const fileInput = find<HTMLInputElement>('.au-file');
  const choice = find('.au-choice');
  const times: Record<Field, number> = { from: selection.from, to: selection.to, target: 0 };
  let whole = false;
  let amount = 0;
  let earlier = 0;
  /** The tracks of the running preview, or null. */
  let held: string[] | null = null;
  let other: TakeFile | null = null;

  const keys = (): string[] => [...selection.keys].filter((key) => store.track(key));
  const range = (): [number, number] => (whole ? [0, Infinity] : [times.from, times.to]);

  const say = (text: string, fault = false): void => {
    const screen = find('.au-message');
    screen.textContent = text;
    screen.title = text;
    screen.classList.toggle('au-alarm', fault);
    screen.setAttribute('role', fault ? 'alert' : 'status');
  };

  const summary = (result: Report): string => {
    const words = [`${result.tracks} TRACK${result.tracks === 1 ? '' : 'S'}`];
    if (result.clipped) words.push(`CLIPPED ${result.clipped}`);
    if (result.removed) words.push(`${result.removed} POINTS OUT`);
    if (result.missing.length) words.push(`${result.missing.length} NOT THERE`);
    return words.join(' ');
  };

  const changedSelection = (): boolean => held !== null && held.join('\n') !== keys().join('\n');

  const draw = (): void => {
    for (const field of ['from', 'to', 'target'] as const) {
      const input = find<HTMLInputElement>(`[data-field="${field}"]`);
      if (document.activeElement !== input) input.value = clock.timeCode(times[field]);
      if (field !== 'target') input.classList.toggle('au-unused', whole);
    }
    find('[data-action="whole"]').setAttribute('aria-pressed', String(whole));
    find('[data-action="preview"]').setAttribute('aria-pressed', String(held !== null));
    if (document.activeElement !== amountInput) amountInput.value = `${amount > 0 ? '+' : ''}${amount.toFixed(2)}`;
    const list = keys().map((key) => store.track(key)!.address.id + ' ' + store.track(key)!.address.control);
    const screen = find('.au-tracks');
    screen.textContent = list.length ? list.join(', ').toUpperCase() : 'NO TRACK';
    screen.title = list.join('\n');
    find('.au-source').textContent = other ? (other.title || other.project || 'TAKE').toUpperCase() : '';
    choice.hidden = !changedSelection();
  };

  const showPreview = (): void => {
    if (held === null) return;
    const result = previewTrim(store.tracks(), held, ...range(), amount);
    say(`PREVIEW ${amount > 0 ? '+' : ''}${amount.toFixed(2)} ${summary(result)}`);
  };

  /** Tries the operation on copies, then does it as one step of undo. */
  const run = (label: string, given: Operation, chosen: string[] = keys()): void => {
    // An edit of ranges works on what plays: the trim layer of the tracks it acts on is folded in first.
    const operation: Operation = (tracks, take, list) => {
      let number = 0;
      for (const track of tracks) for (const event of track.events) number = Math.max(number, event.number);
      if (label !== 'CLEAR TRIM') {
        tracks.forEach((track, place) => { if (list.includes(track.key)) tracks[place] = foldTrim(track, () => ++number); });
      }
      return given(tracks, take, list);
    };
    if (store.passOpen) throw new Error('PASS OPEN');
    const trial = structuredClone(store.tracks()) as Track[];
    const trialTake = structuredClone(store.take());
    const before = JSON.stringify([trial, trialTake.markers]);
    const result = operation(trial, trialTake, chosen);
    if (JSON.stringify([trial, trialTake.markers]) === before) {
      say('NOTHING TO CHANGE');
      return;
    }
    store.edit(label, (tracks, take) => { operation(tracks, take, chosen); });
    say(`${label} ${summary(result)}`);
  };

  const pass = (): number => Math.max(1, store.take().passes);
  const commitTrim = (chosen: string[]): void => {
    const [from, to] = range();
    run('TRIM', (tracks, take, list) => trim(tracks, list, from, to, amount, pass()), chosen);
    held = null;
    amount = earlier = 0;
  };

  const razor = (label: string, direction: 1 | -1): void => {
    if (whole) throw new Error('NEEDS FROM AND TO');
    const { from, to } = times;
    run(label, (tracks, take, list) => {
      const result = direction < 0 ? cutTime(tracks, list, from, to, pass()) : insertTime(tracks, list, from, to - from);
      // Markers move only when every track of the take is cut.
      if (list.length === tracks.length) moveMarkers(take, from, direction * (to - from));
      return result;
    });
  };

  const setAmount = (value: number): void => {
    if (!Number.isFinite(value)) throw new Error('BAD AMOUNT');
    earlier = amount;
    amount = Math.round(value * 100) / 100;
    showPreview();
  };

  /** FROM and TO never cross: the one not being set gives way. The range is shared with the other panels. */
  const setTime = (field: Field, seconds: number): void => {
    times[field] = seconds;
    if (field === 'from') times.to = Math.max(times.to, seconds);
    if (field === 'to') times.from = Math.min(times.from, seconds);
    if (field !== 'target') {
      selection.from = times.from;
      selection.to = times.to;
      context.select();
      showPreview();
    }
  };

  const act = (action: string): void => {
    const [from, to] = range();
    if (action.startsWith('now-')) setTime(action.slice(4) as Field, clock.time);
    else if (action.startsWith('step-')) setAmount(amount + Number(action.slice(5)));
    else if (action === 'whole') { whole = !whole; showPreview(); }
    else if (action === 'reset') {
      whole = false;
      times.target = 0;
      setTime('from', 0);
      setTime('to', 0);
    } else if (action === 'preview') {
      if (held !== null) { held = null; say(''); return; }
      previewTrim(store.tracks(), keys(), from, to, amount);
      held = keys();
      showPreview();
    } else if (action === 'other') setAmount(earlier);
    else if (action === 'cancel') { held = null; amount = earlier = 0; say(''); }
    else if (action === 'modify') { held = keys(); showPreview(); }
    else if (action === 'restart') { held = keys(); amount = earlier = 0; showPreview(); }
    else if (action === 'trim-held') commitTrim(held ?? keys());
    else if (action === 'trim') {
      if (changedSelection()) throw new Error('SELECTION CHANGED');
      commitTrim(keys());
    } else if (action === 'fold-trim' || action === 'clear-trim') {
      // Folding is done by run itself, so the operation has only to count; clearing takes the layer away.
      const label = action === 'fold-trim' ? 'FOLD TRIM' : 'CLEAR TRIM';
      const count = keys().filter((key) => store.track(key)?.trim?.length).length;
      if (!count) say('NO TRIM');
      else {
        run(label, (tracks, take, list) => {
          if (label === 'CLEAR TRIM') for (const track of tracks) if (list.includes(track.key)) delete track.trim;
          return { tracks: count, events: 0, skipped: [], clipped: 0 };
        });
        say(`${label} ${count} TRACK${count === 1 ? '' : 'S'}`);
      }
    } else if (action === 'clear') run('CLEAR', (tracks, take, list) => clearRange(tracks, list, from, to, pass()));
    else if (action === 'extract') run('EXTRACT', (tracks, take, list) => extract(tracks, list, from, to));
    else if (action === 'thin') run('THIN', (tracks, take, list) => thin(tracks, list, from, to));
    else if (action === 'copy') {
      run('COPY', (tracks, take, list) => {
        if (list.length < 2) throw new Error('SELECT TWO OR MORE');
        return copy(tracks, list[0], list.slice(1), from, to, pass());
      });
    } else if (action === 'swap') run('SWAP', (tracks, take, list) => swap(tracks, list, from, to, pass()));
    else if (action === 'splice') run('SPLICE', (tracks, take, list) => splice(tracks, list, from, to, times.target, pass()));
    else if (action === 'shift') run('SHIFT', (tracks, take, list) => shift(tracks, list, from, to, times.target, pass()));
    else if (action === 'cut-time') razor('CUT TIME', -1);
    else if (action === 'insert-time') razor('ADD TIME', 1);
    else if (action === 'file') fileInput.click();
    else if (action === 'merge') {
      const source = other;
      if (!source) throw new Error('NO TAKE FILE');
      run('MERGE', (tracks, take, list) => merge(tracks, source, list, from, to, pass()));
    } else if (action === 'undo' || action === 'redo') {
      if (store.passOpen) throw new Error('PASS OPEN');
      const label = action === 'undo' ? store.undo() : store.redo();
      say(label === null ? `NOTHING TO ${action.toUpperCase()}` : `${action.toUpperCase()} ${label}`);
    }
  };

  const guarded = (work: () => void): void => {
    try {
      work();
    } catch (error) {
      say(error instanceof Error ? error.message.toUpperCase() : 'FAILED', true);
    }
    draw();
  };

  const click = (event: Event): void => {
    const button = (event.target as Element).closest<HTMLButtonElement>('button[data-action]');
    if (button) guarded(() => act(button.dataset.action!));
  };

  const change = (event: Event): void => {
    const input = event.target as HTMLInputElement;
    if (input === fileInput) {
      const file = input.files?.[0];
      input.value = '';
      if (!file) return;
      file.text().then((text) => guarded(() => {
        /* The file that the EDL key of TAKES writes, checked field by field as an import is. */
        try { other = fromDecisionList(text); } catch { throw new Error('NOT A TAKE FILE'); }
        say('TAKE FILE READY');
      }));
    } else if (input === amountInput) {
      guarded(() => setAmount(input.value.trim() === '' ? NaN : Number(input.value.replace('−', '-'))));
    } else if (input.dataset.field) {
      guarded(() => setTime(input.dataset.field as Field, readTime(context, input.value)));
    }
  };

  /** Enter leaves a field, so the screen then shows it the way the clock writes it. */
  const enter = (event: KeyboardEvent): void => {
    if (event.key === 'Enter' && event.target instanceof HTMLInputElement) event.target.blur();
  };
  const leave = (): void => draw();

  host.addEventListener('click', click);
  host.addEventListener('change', change);
  host.addEventListener('keydown', enter);
  host.addEventListener('focusout', leave);
  const stopSelect = context.onSelect(() => {
    times.from = selection.from;
    times.to = selection.to;
    if (changedSelection()) say('SELECTION CHANGED', true);
    else showPreviewSafely();
    draw();
  });
  const stopStore = store.subscribe(() => draw());
  function showPreviewSafely(): void {
    try { showPreview(); } catch (error) { say(error instanceof Error ? error.message : 'FAILED', true); }
  }
  draw();

  return () => {
    stopSelect();
    stopStore();
    host.removeEventListener('click', click);
    host.removeEventListener('change', change);
    host.removeEventListener('keydown', enter);
    host.removeEventListener('focusout', leave);
    host.replaceChildren();
  };
}

export const editPanel: Panel = { id: 'edit', title: 'EDIT', model: 'M5222', mount };
