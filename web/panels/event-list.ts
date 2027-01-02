/*! Copyright (c) 2016 Tony Kuzub, contributor and maintainer (i@like.audio). Licensed under the Apache License, Version 2.0 (http://www.apache.org/licenses/LICENSE-2.0). Ward-Beck Systems is a trademark (Ward-Beck.com - Ward-Beck.ca). */
/**
 * EDL (edit decision list): one line for each event, in time order across all tracks. Only the lines on screen are
 * in the page, so a take of 100,000 events scrolls. The logic above the panel needs no page and is what the test runs.
 */
import type { AutomationEvent, Context, ControlKind, Device, Panel, TakeFile, Track, Value } from '../model';
import { familyOf } from '../order.ts';
import { startOfPass } from '../take.ts';

/** One line of the list. */
export interface Line { id: string; track: Track; event: AutomationEvent }

export const lineIdentifier = (key: string, number: number): string => `${key}#${number}`;
const isPreset = (track: Track, event: AutomationEvent): boolean => event.pass === 0 && track.events[0] === event;

/** Every event of the shown devices (empty set: all devices), by time, then by number. */
export function buildLines(tracks: readonly Track[], devices: ReadonlySet<Device> = new Set()): Line[] {
  const lines: Line[] = [];
  for (const track of tracks) {
    if (devices.size && !devices.has(track.address.device)) continue;
    for (const event of track.events) lines.push({ id: lineIdentifier(track.key, event.number), track, event });
  }
  return lines.sort((first, second) => first.event.time - second.event.time || first.event.number - second.event.number);
}

/** The place of the first line after a time (the count of lines at or before it). */
export function countUntil(lines: readonly Line[], time: number): number {
  let low = 0;
  let high = lines.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (lines[middle].event.time <= time) low = middle + 1; else high = middle;
  }
  return low;
}

const clockParts = (text: string, frameRate: number): number | null => {
  const parts = text.split(/[:;]/);
  if (parts.length > 4 || parts.some((part) => !/^\d+(\.\d+)?$/.test(part))) return null;
  const frames = parts.length === 4 ? Number(parts.pop()) / frameRate : 0;
  return parts.reduce((total, part) => total * 60 + Number(part), 0) + frames;
};

/**
 * Take seconds of a typed time, or null when the text is not a time (then it is a name). Times are hours:minutes:
 * seconds:frames, hours:minutes:seconds, minutes:seconds, or seconds written with a point or a final "s".
 * `zeroTimeCode` is the time code of take second 0, so that a time of day can be typed as it is shown.
 */
export function parseTime(text: string, frameRate: number, zeroTimeCode = '00:00:00:00'): number | null {
  const trimmed = text.trim();
  const seconds = /^(\d+\.\d*|\.\d+)s?$|^\d+s$/i.test(trimmed) ? parseFloat(trimmed) : null;
  if (seconds !== null) return seconds;
  if (!/[:;]/.test(trimmed)) return null;
  const typed = clockParts(trimmed, frameRate);
  if (typed === null || trimmed.split(/[:;]/).length < 3) return typed;
  const zero = clockParts(zeroTimeCode, frameRate) ?? 0;
  return typed >= zero ? typed - zero : typed;
}

/** A value as a person reads it. One of an instrument keeps its small digits: a microvolt is not nothing. */
export function formatValue(value: Value, kind: ControlKind, device?: Device): string {
  if (value === null) return '—';
  if (typeof value === 'boolean') return value ? 'ON' : 'OFF';
  if (typeof value === 'number' && device === 'lab') return String(Number(value.toPrecision(6)));
  if (typeof value === 'number') return kind === 'level' ? String(Math.round(value * 100) / 100) : String(value);
  return value;
}

/** The typed value as the kind of this track, held inside its limits; undefined when it cannot be read. */
export function parseValue(text: string, track: Track): Value | undefined {
  const trimmed = text.trim().replace('−', '-');
  if (trimmed === '') return undefined;
  if (trimmed === '—') return null;
  const number = Number(trimmed);
  if (track.kind === 'switch') {
    if (/^(on|true|1)$/i.test(trimmed)) return true;
    return /^(off|false|0)$/i.test(trimmed) ? false : undefined;
  }
  if (track.kind === 'level') {
    if (!Number.isFinite(number)) return undefined;
    return Math.min(track.maximum ?? Infinity, Math.max(track.minimum ?? -Infinity, number));
  }
  const numeric = track.events.some((event) => typeof event.value === 'number');
  return numeric && Number.isFinite(number) ? number : trimmed;
}

/** Puts a track back in time order, the start preset first, and makes each `was` the value before it. */
function settle(track: Track, preset: AutomationEvent | undefined): void {
  if (preset) preset.time = Math.min(preset.time, ...track.events.map((event) => event.time));
  track.events.sort((first, second) => Number(second === preset) - Number(first === preset) || first.time - second.time);
  for (let place = 1; place < track.events.length; place++) track.events[place].was = track.events[place - 1].value;
}

/**
 * Changes the value and / or time of the chosen lines. The time is where the earliest chosen move goes; the others
 * keep their distance from it. A start preset keeps its time. A value a track cannot read leaves that track's values.
 */
export function changeLines(tracks: Track[], chosen: ReadonlySet<string>, change: { value?: string; time?: number }): void {
  const picked = tracks.flatMap((track) => track.events
    .filter((event) => chosen.has(lineIdentifier(track.key, event.number)))
    .map((event) => ({ track, event, preset: isPreset(track, event) })));
  const moves = picked.filter((one) => !one.preset);
  const shift = change.time === undefined || !moves.length ? 0 : change.time - Math.min(...moves.map((one) => one.event.time));
  for (const track of new Set(picked.map((one) => one.track))) {
    const preset = track.events.find((event) => isPreset(track, event));
    const value = change.value === undefined ? undefined : parseValue(change.value, track);
    for (const one of picked) {
      if (one.track !== track) continue;
      if (value !== undefined) one.event.value = value;
      if (!one.preset) one.event.time = Math.max(0, one.event.time + shift);
    }
    settle(track, preset);
  }
}

/** Adds an event by hand on a track; gives its line identifier, or null when the track or value is no good. */
export function addEvent(tracks: Track[], take: Pick<TakeFile, 'passes'>, key: string, time: number, text: string): string | null {
  const track = tracks.find((one) => one.key === key);
  if (!track) return null;
  const value = parseValue(text, track);
  if (value === undefined) return null;
  const preset = track.events.find((event) => isPreset(track, event));
  let number = 0;
  for (const one of tracks) for (const event of one.events) number = Math.max(number, event.number);
  number += 1;
  const when = Math.max(0, time);
  const before = [...track.events].reverse().find((event) => event.time <= when) ?? track.events[0];
  track.events.push({ number, pass: Math.max(1, take.passes), time: when, value, was: before?.value ?? value, from: 'editor' });
  settle(track, preset);
  return lineIdentifier(key, number);
}

/** Deletes the chosen lines. A start preset stays unless its whole track is chosen; then the track goes. */
export function deleteLines(tracks: Track[], chosen: ReadonlySet<string>): void {
  for (let place = tracks.length - 1; place >= 0; place--) {
    const track = tracks[place];
    const kept = track.events.filter((event) => !chosen.has(lineIdentifier(track.key, event.number)));
    if (kept.length === track.events.length) continue;
    if (!kept.length) { tracks.splice(place, 1); continue; }
    const preset = track.events.find((event) => isPreset(track, event));
    if (preset && !kept.includes(preset)) kept.unshift(preset);
    track.events.splice(0, track.events.length, ...kept);
    settle(track, preset);
  }
}

const BASE_ROW_HEIGHT = 18;
const COLUMNS = ['number', 'time', 'day', 'name', 'control', 'value', 'label', 'from', 'pass'] as const;
const DEVICES: readonly Device[] = ['console', 'routing', 'intercom', 'turret', 'keys', 'processing', 'notes', 'lab', 'system'];

/** Hours:minutes:seconds of the day (UTC (Coordinated Universal Time)) when the event's pass was there; '' when the
 *  take has no time of day. It is what the audio files of SPROCKETS are stamped with. */
export function timeOfDay(take: Pick<TakeFile, 'started' | 'passStarts'>, event: Pick<AutomationEvent, 'pass' | 'time'>): string {
  const start = startOfPass(take, event.pass);
  return start === null ? '' : new Date((start + event.time) * 1000).toISOString().slice(11, 19);
}

function cellsOf(line: Line, timeCode: string, day: string): string[] {
  const { track, event } = line;
  const unit = track.unit ? ` ${track.unit}` : '';
  return [
    String(event.number).padStart(6, '0'), timeCode, day, track.address.id, track.address.control,
    `${formatValue(event.was, track.kind, track.address.device)} > ${formatValue(event.value, track.kind, track.address.device)}${unit}`,
    track.label, event.from, isPreset(track, event) ? 'PRESET' : String(event.pass)
  ];
}

function mount(host: HTMLElement, context: Context): () => void {
  const { store, clock } = context;
  const page = host.ownerDocument;
  /* The line grows with the lettering of the page. */
  const lettering = parseFloat(page.defaultView?.getComputedStyle?.(page.documentElement).fontSize ?? '') || 16;
  const ROW_HEIGHT = Math.round(BASE_ROW_HEIGHT * Math.max(1, lettering / 16));
  const make = (tag: string, name: string, parent: Element): HTMLElement => {
    const element = page.createElement(tag);
    element.className = name;
    parent.append(element);
    return element;
  };
  const key = (parent: Element, text: string, title: string, press: () => void): HTMLButtonElement => {
    const button = make('button', 'wbs-key', parent) as HTMLButtonElement;
    button.type = 'button';
    button.textContent = text;
    button.title = title;
    button.addEventListener('click', press);
    return button;
  };
  const field = (parent: Element, name: string, text: string, title: string): HTMLInputElement => {
    const screen = make('div', `au-screen au-edl-field au-edl-field-${name}`, parent);
    const input = make('input', `au-edl-input au-edl-input-${name}`, screen) as HTMLInputElement;
    input.placeholder = text;
    input.title = title;
    input.setAttribute('aria-label', text);
    input.autocomplete = 'off';
    input.spellcheck = false;
    return input;
  };

  const root = make('div', 'au-edl', host);
  root.style.cssText = 'display:flex;flex-direction:column;height:100%;min-height:0';

  const findRow = make('div', 'au-row au-edl-find-row', root);
  const search = field(findRow, 'find', 'CHANNEL OR TIME', 'A channel id, label or control; or a time (01:02:03:04, 1:30, 12.5). Enter: next. Shift and Enter: previous.');
  key(findRow, 'FIND', 'Find the next line', () => find(1));
  key(findRow, '◀', 'Previous line', () => step(-1));
  key(findRow, '▶', 'Next line', () => step(1));
  const followKey = key(findRow, 'FOLLOW', 'Keep the line at the playhead in view', () => {
    following = !following;
    followKey.setAttribute('aria-pressed', String(following));
    shownCurrent = -2;
    tick();
  });
  followKey.setAttribute('aria-pressed', 'false');
  const count = make('div', 'au-screen au-edl-count', findRow);
  count.title = 'Lines shown';

  const deviceRow = make('div', 'au-row au-edl-devices', root);
  const devices = new Set<Device>();
  const allKey = key(deviceRow, 'ALL', 'Show every device', () => { devices.clear(); filter(); });
  const deviceKeys = DEVICES.map((device) => key(deviceRow, device.toUpperCase(), `Show ${device} events`, () => {
    if (!devices.delete(device)) devices.add(device);
    filter();
  }));

  const list = make('div', 'au-screen au-edl-list', root);
  list.style.cssText = 'flex:1 1 0;min-height:6em;overflow:auto;position:relative';
  list.tabIndex = 0;
  list.setAttribute('role', 'listbox');
  list.setAttribute('aria-multiselectable', 'true');
  list.setAttribute('aria-label', 'EDL');
  list.title = 'Click: select and locate. Control and click: add to the selection. Shift and click: a run of lines.';
  const sizer = make('div', 'au-edl-sizer', list);
  sizer.style.cssText = 'position:relative;overflow:hidden';

  const editRow = make('div', 'au-row au-edl-edit', root);
  const timeField = field(editRow, 'time', 'TIME', 'Time of the line. With several lines the earliest goes here and the others keep their distance.');
  const valueField = field(editRow, 'value', 'VALUE', 'Value of the line');
  const changeKey = key(editRow, 'CHANGE', 'Write the typed value and time to the selected lines', change);
  const addKey = key(editRow, 'ADD', 'Add an event on the track of the selected line, at the typed time or the playhead', add);
  const deleteKey = key(editRow, 'DELETE', 'Delete the selected lines (a start preset goes only with its whole track)', remove);

  let lines: Line[] = [];
  let places = new Map<string, number>();
  let chosen = new Set<string>();
  /** The line last clicked or stepped to, and where a run of lines begins. */
  let anchor: string | null = null;
  let start: string | null = null;
  let following = false;
  let shownCurrent = -2;
  let timeTyped = false;
  let valueTyped = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let cost = 0;
  const pool: HTMLElement[] = [];

  const anchorLine = (): Line | undefined => (anchor === null ? undefined : lines[places.get(anchor) ?? -1]);

  function draw(): void {
    const first = Math.max(0, Math.floor(list.scrollTop / ROW_HEIGHT) - 4);
    const shown = Math.min(lines.length - first, Math.ceil((list.clientHeight || 400) / ROW_HEIGHT) + 8);
    const current = countUntil(lines, clock.time) - 1;
    const { keys, from, to } = context.selection;
    const take = store.take();
    while (pool.length < shown) {
      const row = make('div', 'au-edl-line', sizer);
      row.style.cssText = `position:absolute;left:0;right:0;height:${ROW_HEIGHT}px;white-space:nowrap;overflow:hidden;cursor:pointer`;
      row.setAttribute('role', 'option');
      for (const column of COLUMNS) make('span', `au-edl-${column}`, row);
      pool.push(row);
    }
    pool.forEach((row, slot) => {
      row.hidden = slot >= shown;
      if (row.hidden) return;
      const place = first + slot;
      const line = lines[place];
      row.style.top = `${place * ROW_HEIGHT}px`;
      row.dataset.place = String(place);
      const selected = chosen.has(line.id);
      row.setAttribute('aria-selected', String(selected));
      row.dataset.family = familyOf(line.track);
      row.classList.toggle('au-edl-current', place === current);
      row.classList.toggle('au-edl-ranged', !selected && keys.has(line.track.key) && line.event.time >= from && line.event.time <= to);
      cellsOf(line, clock.timeCode(line.event.time), timeOfDay(take, line.event)).forEach((text, column) => {
        const cell = row.children[column] as HTMLElement;
        if (cell.textContent !== text) cell.textContent = text;
      });
    });
  }

  function reveal(place: number): void {
    const top = place * ROW_HEIGHT;
    const height = list.clientHeight;
    if (top < list.scrollTop || top + ROW_HEIGHT > list.scrollTop + height) {
      list.scrollTop = Math.max(0, top - (height - ROW_HEIGHT) / 2);
    }
  }

  function state(): void {
    const locked = store.passOpen;
    changeKey.disabled = locked || !chosen.size;
    deleteKey.disabled = locked || !chosen.size;
    addKey.disabled = locked || !(anchorLine() || context.selection.keys.size);
  }

  function fill(): void {
    const line = anchorLine();
    timeTyped = valueTyped = false;
    timeField.value = line ? clock.timeCode(line.event.time) : '';
    valueField.value = line ? formatValue(line.event.value, line.track.kind, line.track.address.device) : '';
    timeField.removeAttribute('aria-invalid');
    valueField.removeAttribute('aria-invalid');
  }

  function rebuild(): void {
    clearTimeout(timer);
    timer = undefined;
    const before = performance.now();
    lines = buildLines(store.tracks(), devices);
    places = new Map(lines.map((line, place) => [line.id, place]));
    chosen = new Set([...chosen].filter((id) => places.has(id)));
    sizer.style.height = `${lines.length * ROW_HEIGHT}px`;
    count.textContent = `${lines.length} LINES`;
    // Do not write over what a hand is typing.
    if (!timeTyped && !valueTyped) fill();
    cost = performance.now() - before;
    shownCurrent = -2;
    state();
    tick();
    draw();
  }

  /** Recording changes the store many times a second: rebuild no more often than the machine can bear. */
  function later(): void {
    if (timer === undefined) timer = setTimeout(rebuild, Math.max(60, cost * 4));
  }

  function filter(): void {
    allKey.setAttribute('aria-pressed', String(!devices.size));
    deviceKeys.forEach((button, place) => button.setAttribute('aria-pressed', String(devices.has(DEVICES[place]))));
    rebuild();
  }

  function tick(): void {
    const current = countUntil(lines, clock.time) - 1;
    if (current === shownCurrent) return;
    shownCurrent = current;
    if (following && current >= 0) reveal(current);
    draw();
  }

  /** Tells the other panels which tracks and what time the chosen lines cover. */
  function share(): void {
    const { selection } = context;
    selection.keys.clear();
    let from = Infinity;
    let to = -Infinity;
    for (const id of chosen) {
      const line = lines[places.get(id)!];
      selection.keys.add(line.track.key);
      from = Math.min(from, line.event.time);
      to = Math.max(to, line.event.time);
    }
    selection.from = chosen.size ? from : 0;
    selection.to = chosen.size ? to : 0;
    context.select();
  }

  function pick(place: number, how: 'one' | 'toggle' | 'run'): void {
    const line = lines[place];
    if (!line) return;
    const origin = start === null ? undefined : places.get(start);
    if (how === 'run' && origin !== undefined) {
      chosen = new Set(lines.slice(Math.min(origin, place), Math.max(origin, place) + 1).map((one) => one.id));
    } else if (how === 'toggle') {
      if (!chosen.delete(line.id)) chosen.add(line.id);
      start = line.id;
    } else {
      chosen = new Set([line.id]);
      start = line.id;
    }
    anchor = line.id;
    fill();
    share();
    if (how === 'one') clock.locate(line.event.time);
    reveal(place);
    state();
    draw();
  }

  function step(direction: 1 | -1): void {
    const from = anchor === null ? undefined : places.get(anchor);
    let place: number;
    if (from !== undefined) place = from + direction;
    else {
      place = countUntil(lines, clock.time);
      if (direction < 0) for (place -= 1; place >= 0 && lines[place].event.time >= clock.time; place--);
    }
    pick(Math.min(lines.length - 1, Math.max(0, place)), 'one');
  }

  function find(direction: 1 | -1): void {
    const text = search.value.trim();
    if (!text || !lines.length) return;
    search.removeAttribute('aria-invalid');
    const time = parseTime(text, clock.frameRate, clock.timeCode(0));
    if (time !== null) {
      // The first line at or after the time (half a frame of grace), else the last line.
      pick(Math.min(lines.length - 1, countUntil(lines, time - 0.5 / clock.frameRate)), 'one');
      return;
    }
    const wanted = text.toLowerCase();
    const from = (anchor === null ? undefined : places.get(anchor)) ?? (direction > 0 ? -1 : lines.length);
    for (let offset = 1; offset <= lines.length; offset++) {
      const place = (((from + direction * offset) % lines.length) + lines.length) % lines.length;
      const { track } = lines[place];
      if (`${track.address.id} ${track.label} ${track.address.control}`.toLowerCase().includes(wanted)) {
        pick(place, 'one');
        return;
      }
    }
    search.setAttribute('aria-invalid', 'true');
  }

  /** The typed time in take seconds: undefined when not typed, null when it cannot be read. */
  function typedTime(): number | null | undefined {
    if (!timeTyped) return undefined;
    const text = timeField.value.trim();
    const time = parseTime(/^\d+$/.test(text) ? `${text}s` : text, clock.frameRate, clock.timeCode(0));
    if (time === null) timeField.setAttribute('aria-invalid', 'true');
    return time;
  }

  function change(): void {
    if (store.passOpen || !chosen.size) return;
    const time = typedTime();
    if (time === null) return;
    const value = valueTyped ? valueField.value : undefined;
    if (value !== undefined && [...chosen].every((id) => parseValue(value, lines[places.get(id)!].track) === undefined)) {
      valueField.setAttribute('aria-invalid', 'true');
      return;
    }
    if (time === undefined && value === undefined) return;
    const ids = new Set(chosen);
    store.edit('change events', (tracks) => changeLines(tracks, ids, { value, time }));
    timeTyped = valueTyped = false;
    rebuild();
    share();
  }

  function add(): void {
    const line = anchorLine();
    const trackOf = line?.track.key ?? context.selection.keys.values().next().value;
    if (store.passOpen || trackOf === undefined) return;
    const track = store.track(trackOf);
    const typed = typedTime();
    if (!track || typed === null) return;
    const time = typed ?? clock.time;
    const held = store.valueAt(trackOf, time) ?? track.events[0]?.value ?? null;
    const text = valueTyped ? valueField.value : formatValue(held, track.kind, track.address.device);
    if (parseValue(text, track) === undefined) {
      valueField.setAttribute('aria-invalid', 'true');
      return;
    }
    let added: string | null = null;
    store.edit('add event', (tracks, take) => { added = addEvent(tracks, take, trackOf, time, text); });
    timeTyped = valueTyped = false;
    rebuild();
    const place = added === null ? undefined : places.get(added);
    if (place !== undefined) pick(place, 'one');
  }

  function remove(): void {
    if (store.passOpen || !chosen.size) return;
    const ids = new Set(chosen);
    const after = Math.min(...[...ids].map((id) => places.get(id)!));
    store.edit('delete events', (tracks) => deleteLines(tracks, ids));
    chosen.clear();
    anchor = start = null;
    timeTyped = valueTyped = false;
    rebuild();
    // The next line takes the place of the deleted ones, so that next and previous go on from here.
    anchor = lines[Math.min(after, lines.length - 1)]?.id ?? null;
    fill();
    share();
    state();
    draw();
  }

  list.addEventListener('scroll', draw);
  list.addEventListener('click', (event) => {
    const row = (event.target as Element).closest<HTMLElement>('.au-edl-line');
    if (!row) return;
    pick(Number(row.dataset.place), event.shiftKey ? 'run' : event.ctrlKey || event.metaKey ? 'toggle' : 'one');
  });
  list.addEventListener('keydown', (event) => {
    if (event.key === 'ArrowDown') step(1);
    else if (event.key === 'ArrowUp') step(-1);
    else if (event.key === 'Delete') remove();
    else return;
    event.preventDefault();
    event.stopPropagation();
  });
  search.addEventListener('keydown', (event) => {
    event.stopPropagation();
    if (event.key === 'Enter') find(event.shiftKey ? -1 : 1);
  });
  for (const input of [timeField, valueField]) {
    input.addEventListener('input', () => {
      if (input === timeField) timeTyped = true; else valueTyped = true;
      input.removeAttribute('aria-invalid');
    });
    input.addEventListener('keydown', (event) => {
      event.stopPropagation();
      // Enter changes the selected lines; with no line selected it adds one.
      if (event.key === 'Enter') { if (chosen.size) change(); else add(); }
      if (event.key === 'Escape') fill();
    });
  }

  const stops = [store.subscribe(later), clock.subscribe(tick), context.onSelect(() => { state(); draw(); })];
  const resizing = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(draw);
  resizing?.observe(list);
  filter();

  return () => {
    clearTimeout(timer);
    for (const stop of stops) stop();
    resizing?.disconnect();
    root.remove();
  };
}

export const eventListPanel: Panel = { id: 'event-list', title: 'EDL', model: 'M5224', mount };
