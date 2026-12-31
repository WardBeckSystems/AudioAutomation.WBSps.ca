/*! Copyright (c) 2016 Tony Kuzub, contributor and maintainer (i@like.audio). Licensed under the Apache License, Version 2.0 (http://www.apache.org/licenses/LICENSE-2.0). Ward-Beck Systems is a trademark (Ward-Beck.com - Ward-Beck.ca). */
/**
 * TIMELINE: the main editor surface. A column of track headers, one lane for each track on a canvas, a ruler in time
 * code and the playhead. Only the rows in sight are made and painted, so hundreds of tracks stay quick. Every colour
 * is read from the theme's CSS (Cascading Style Sheets) variables each time the lanes are painted.
 */
import type { AutomationEvent, Context, ControlKind, Panel, Track, Value } from '../model';
import { clearRange, copyClip, pasteClip, type Clip } from '../edit.ts';
import { familyOf, inChannelOrder, type Family } from '../order.ts';
import { createLoop } from '../loop.ts';
import { timesOf } from '../review-notes.ts';
import { reviewStrip } from './review.ts';

/* ── arithmetic, without a page ─────────────────────────────────────────────────────────────────────────────────── */

/** What part of the take is in sight: the second at the left edge and the width of one second. */
export interface View { start: number; scale: number }

export const MINIMUM_SCALE = 0.05;
export const MAXIMUM_SCALE = 2000;

export const clamp = (value: number, lowest: number, highest: number): number => Math.min(highest, Math.max(lowest, value));
export const timeToAcross = (view: View, time: number): number => (time - view.start) * view.scale;
export const acrossToTime = (view: View, across: number): number => view.start + across / view.scale;

/** A new scale that leaves the time under the pointer where it is. */
export function zoomAbout(view: View, across: number, factor: number): View {
  const scale = clamp(view.scale * factor, MINIMUM_SCALE, MAXIMUM_SCALE);
  return { scale, start: Math.max(0, acrossToTime(view, across) - across / scale) };
}

/** Seconds between two ruler marks, so that they stand at least `apart` pixels from each other. */
export function tickStep(scale: number, apart = 90): number {
  const steps = [0.1, 0.2, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 900, 1800, 3600];
  return steps.find((step) => step * scale >= apart) ?? 7200;
}

/** The first event later than the time (the events are in time order). */
export function firstAfter(events: readonly { time: number }[], time: number): number {
  let low = 0;
  let high = events.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (events[middle].time <= time) low = middle + 1; else high = middle;
  }
  return low;
}

/** What the control holds at a time; before the first event, the start preset. */
export const heldAt = (events: readonly AutomationEvent[], time: number): Value =>
  events.length === 0 ? null : events[Math.max(0, firstAfter(events, time) - 1)].value;

/** The rows to make: the first one in sight and the one after the last. */
export const rowsInSight = (scrolled: number, height: number, rowHeight: number, count: number): [number, number] =>
  [clamp(Math.floor(scrolled / rowHeight), 0, count), clamp(Math.ceil((scrolled + height) / rowHeight), 0, count)];

/** The tracks of one device (or 'all') whose id, control or name holds every word typed. */
export function filterTracks(tracks: readonly Track[], device: string, text: string): Track[] {
  const words = text.toLowerCase().split(/\s+/).filter(Boolean);
  return tracks.filter((track) => {
    if (device !== 'all' && track.address.device !== device) return false;
    const name = `${track.address.id} ${track.address.control} ${track.label}`.toLowerCase();
    return words.every((word) => name.includes(word));
  });
}

/** The least and greatest value a lane spans. */
export function laneRange(track: Pick<Track, 'minimum' | 'maximum' | 'events' | 'kind'>): [number, number] {
  let lowest = Infinity;
  let highest = -Infinity;
  for (const event of track.events) {
    if (typeof event.value !== 'number') continue;
    lowest = Math.min(lowest, event.value);
    highest = Math.max(highest, event.value);
  }
  if (!Number.isFinite(lowest)) { lowest = 0; highest = 1; }
  const margin = track.kind === 'note' ? 3 : highest === lowest ? 1 : (highest - lowest) * 0.05;
  const bottom = track.minimum ?? lowest - margin;
  const top = track.maximum ?? highest + margin;
  return top > bottom ? [bottom, top] : [bottom, bottom + 1];
}

export interface Point { time: number; value: Value }
export interface Stamp { number: number; pass: number; gesture: number }

/** Puts `was` right after events have moved. */
function chain(events: AutomationEvent[]): AutomationEvent[] {
  for (let index = 1; index < events.length; index++) events[index].was = events[index - 1].value;
  return events;
}

/**
 * One stroke of the pointer: the events from the first to the last point are replaced by the points, and at `until`
 * the control goes back to what it held before the stroke. The first event (the start preset) is kept; it moves to
 * second 0 when the stroke begins before it.
 */
export function applyStroke(events: readonly AutomationEvent[], points: readonly Point[], stamp: Stamp, until?: number): AutomationEvent[] {
  if (events.length === 0 || points.length === 0) return events.slice();
  const sorted = [...points].sort((first, second) => first.time - second.time);
  const from = sorted[0].time;
  const to = Math.max(until ?? sorted[sorted.length - 1].time, sorted[sorted.length - 1].time);
  const after = heldAt(events, to);
  const preset = { ...events[0], time: from <= events[0].time ? 0 : events[0].time };
  const kept = events.slice(1).filter((event) => event.time < from || event.time > to).map((event) => ({ ...event }));
  let number = stamp.number;
  const made = (time: number, value: Value): AutomationEvent =>
    ({ number: number++, pass: stamp.pass, time, value, was: null, gesture: stamp.gesture, from: 'editor' });
  const drawn = sorted.map((point) => made(point.time, point.value));
  if (until !== undefined && after !== drawn[drawn.length - 1].value) drawn.push(made(to, after));
  const rest = [...kept, ...drawn].sort((first, second) => first.time - second.time);
  return chain([preset, ...rest]);
}

/** One event dragged to a new time and value. The start preset keeps its time, and nothing passes before it. */
export function moveEvent(events: readonly AutomationEvent[], number: number, time: number, value: Value): AutomationEvent[] {
  const copies = events.map((event) => ({ ...event }));
  const index = copies.findIndex((event) => event.number === number);
  if (index < 0) return copies;
  copies[index].value = value;
  if (index > 0) copies[index].time = Math.max(time, copies[0].time + 0.001);
  return chain([copies[0], ...copies.slice(1).sort((first, second) => first.time - second.time)]);
}

/* ── the panel ──────────────────────────────────────────────────────────────────────────────────────────────────── */

const BASE_ROW_HEIGHT = 44;
const BASE_HEADER_WIDTH = 310;
const BASE_RULER_HEIGHT = 30;
/** Room kept above and below a curve inside its lane. */
const INSET = 4;
/** How near the pointer has to be to take hold of a point. */
const REACH = 7;
/** The least time between two drawn points (fifty a second). */
const DRAW_SPACING = 0.02;

type Gesture =
  | { type: 'range'; time: number; row: number; moved: boolean; add: boolean }
  | { type: 'draw'; key: string; kind: ControlKind; row: number; points: Point[]; to: number; flipped: boolean }
  | { type: 'block'; time: number; row: number; later: number; down: number; moved: boolean; copy: boolean }
  | { type: 'point'; key: string; row: number; number: number; time: number; value: Value; moved: boolean };

function element<Name extends keyof HTMLElementTagNameMap>(name: Name, className: string, style = ''): HTMLElementTagNameMap[Name] {
  const made = document.createElement(name);
  if (className) made.className = className;
  if (style) made.style.cssText = style;
  return made;
}

function key(lettering: string, title: string, press: () => void): HTMLButtonElement {
  const made = element('button', 'wbs-key');
  made.type = 'button';
  made.textContent = lettering;
  made.title = title;
  made.setAttribute('aria-label', title);
  made.addEventListener('click', press);
  return made;
}

/** Sizes a canvas for the screen's own pixels and gives its painter, cleared. */
function painterOf(canvas: HTMLCanvasElement, width: number, height: number): CanvasRenderingContext2D | null {
  const ratio = window.devicePixelRatio || 1;
  const wide = Math.max(1, Math.round(width * ratio));
  const tall = Math.max(1, Math.round(height * ratio));
  if (canvas.width !== wide || canvas.height !== tall) { canvas.width = wide; canvas.height = tall; }
  canvas.style.width = `${width}px`;
  canvas.style.height = `${height}px`;
  const paint = canvas.getContext('2d');
  paint?.setTransform(ratio, 0, 0, ratio, 0, 0);
  paint?.clearRect(0, 0, width, height);
  return paint;
}

interface Colours { ink: string; point: string; line: string; curve: string; block: string; note: string; head: string; marker: string; select: string; write: string; font: string; family: Record<Family, string> }

/** The theme's colours now. An --au- variable wins, then the theme's own; the ink of the text is the last resort. */
function coloursOf(from: Element): Colours {
  const style = getComputedStyle(from);
  const first = (...names: string[]): string => {
    for (const name of names) {
      const value = style.getPropertyValue(name).trim();
      if (value && !value.includes('gradient(')) return value;
    }
    return style.color;
  };
  return {
    ink: style.color,
    point: first('--au-point'),
    family: Object.fromEntries((['fader', 'key', 'pan', 'eq', 'dynamics', 'send', 'note', 'other'] as const)
      .map((family) => [family, first(`--au-kind-${family}`)])) as Record<Family, string>,
    line: first('--au-line', '--wbs-edge', '--border-subtle'),
    curve: first('--au-curve', '--tone-accent', '--accent-green'),
    block: first('--au-block', '--tone-ok', '--accent-green'),
    note: first('--au-note', '--tone-cyan', '--accent-blue'),
    head: first('--au-playhead', '--accent-red'),
    marker: first('--au-marker', '--accent-amber'),
    select: first('--au-select', '--focus-ring', '--accent-blue'),
    write: first('--au-write', '--accent-red'),
    font: `${Math.max(10, Math.round(parseFloat(style.fontSize) * 0.65) || 10)}px ${first('--font-mono') === style.color ? 'monospace' : first('--font-mono')}`
  };
}

function mount(host: HTMLElement, context: Context): () => void {
  const { store, clock, player, selection } = context;
  /* The sizes grow with the lettering of the page, so that a very large window stays readable. */
  const unit = Math.max(1, (parseFloat(getComputedStyle(document.documentElement).fontSize) || 16) / 16);
  const ROW_HEIGHT = Math.round(BASE_ROW_HEIGHT * unit);
  const HEADER_WIDTH = Math.round(BASE_HEADER_WIDTH * unit);
  const RULER_HEIGHT = Math.round(BASE_RULER_HEIGHT * unit);
  /** A hand edit would end the pass being written: it is refused until the pass is closed. */
  let refusedUntil = 0;
  const refuse = (): void => {
    refusedUntil = performance.now() + 1500;
    setTimeout(() => schedule(), 1600);
    schedule();
  };
  let view: View = { start: 0, scale: 40 };
  let device = 'all';
  let search = '';
  let drawing = false;
  let follow = true;
  let gesture: Gesture | null = null;
  let rows: Track[] = [];
  let width = 0;
  let height = 0;
  let pending = 0;
  let anchor: string | null = null;
  let lastRunningTime = -1;
  /** The block that COPY or CUT took. */
  let clip: Clip | null = null;
  let said = '';
  let saidUntil = 0;
  /** How long the scroll bar's track is, in seconds, and when a hand last moved it. */
  let reach = 0;
  let pannedAt = -Infinity;
  const loop = createLoop(clock);
  const loopIn = (): void => { loop.setIn(clock.time); schedule(); };
  const loopOut = (): void => { loop.setOut(clock.time); schedule(); };
  /** LOOP on with no points set takes the selected range. */
  const loopSwitch = (): void => {
    if (!loop.on && !loop.ready && selection.to > selection.from) { loop.setIn(selection.from); loop.setOut(selection.to); }
    loop.on = !loop.on;
    schedule();
  };
  const loopKey = key('LOOP', 'Play from IN to OUT again and again; with no points, the selected range (L)', () => loopSwitch());

  const root = element('div', 'au-timeline', 'display:flex;flex-direction:column;height:100%;min-height:0;min-width:0');
  const tools = element('div', 'au-row au-timeline-tools', 'display:flex;flex-wrap:wrap;gap:3px;flex:none');
  const devices = element('div', 'au-row au-timeline-devices', 'display:flex;flex-wrap:wrap;gap:3px');
  const find = element('input', 'au-screen au-timeline-find');
  find.type = 'search';
  find.placeholder = 'FIND';
  find.title = 'Show only the tracks whose id, control or name holds these words';
  find.setAttribute('aria-label', find.title);
  const selectKey = key('SELECT', 'Drag across the lanes to select tracks and time; drag a point to move it', () => setDrawing(false));
  const drawKey = key('DRAW', 'Drag along a lane to draw a level or paint a switch', () => setDrawing(true));
  const followKey = key('FOLLOW', 'Keep the playhead in sight while time runs', () => { follow = !follow; lastRunningTime = -1; schedule(); });
  tools.append(devices, find, selectKey, drawKey,
    followKey,
    key('HOME', 'Go to the top of the take, time code 00:00:00:00 (Home)', () => { clock.locate(0); view = { ...view, start: 0 }; schedule(); }),
    key('IN', 'Loop start at the playhead (I)', () => loopIn()),
    key('OUT', 'Loop end at the playhead (O)', () => loopOut()),
    loopKey,
    key('CUT', 'Take the selected block out and keep it (Control and X)', () => cut()),
    key('COPY', 'Keep a copy of the selected block; with no range, of the whole tracks (Control and C)', () => copyBlock()),
    key('PASTE', 'Lay the kept block on the selected tracks at the clicked time (Control and V)', () => paste()));

  const top = element('div', 'au-timeline-top', `display:flex;flex:none;height:${RULER_HEIGHT}px`);
  const corner = element('div', 'au-screen au-timeline-time', `width:${HEADER_WIDTH}px;flex:none;box-sizing:border-box;overflow:hidden;white-space:nowrap`);
  const ruler = element('canvas', 'au-timeline-ruler', 'display:block;cursor:text;touch-action:none');
  ruler.title = 'Press to locate; hold Shift and drag to select time';
  top.append(corner, ruler);

  const scroller = element('div', 'au-timeline-scroll', 'flex:1;min-height:0;overflow-x:hidden;overflow-y:auto;position:relative');
  const spacer = element('div', 'au-timeline-spacer', 'position:relative');
  const sight = element('div', 'au-timeline-sight', 'position:sticky;top:0;display:flex;overflow:hidden');
  const names = element('div', 'au-timeline-names', `position:relative;width:${HEADER_WIDTH}px;flex:none;overflow:hidden`);
  const lanes = element('canvas', 'au-timeline-lanes', 'display:block');
  sight.append(names, lanes);
  spacer.append(sight);
  scroller.append(spacer);

  const empty = element('div', 'au-screen au-timeline-empty');
  const pan = element('div', 'au-timeline-pan', `overflow-x:scroll;overflow-y:hidden;flex:1;min-width:0`);
  const panSpacer = element('div', '', 'height:1px');
  pan.append(panSpacer);
  /* The zoom keys stand at the foot, beside the scroll bar (user, 2026-12-25). */
  const foot = element('div', 'au-timeline-foot', 'display:flex;flex:none;align-items:center');
  const zooming = element('div', 'au-row au-timeline-zoom', `display:flex;gap:3px;flex:none;width:${HEADER_WIDTH}px;justify-content:flex-end;box-sizing:border-box;padding-right:4px`);
  zooming.append(
    key('−', 'Zoom out (also Control and the wheel)', () => zoom(width / 2, 1 / 1.5)),
    key('+', 'Zoom in (also Control and the wheel)', () => zoom(width / 2, 1.5)),
    key('FIT', 'Show the whole take', () => { view = { start: 0, scale: clamp(width / endOfTake(), MINIMUM_SCALE, MAXIMUM_SCALE) }; schedule(); }));
  foot.append(zooming, pan);
  const review = reviewStrip(context, () => refuse());
  tools.append(review.key);
  root.append(tools, review.strip, top, empty, scroller, foot);
  host.append(root);

  /** The review notes with a place, as they stand in the take. */
  const notePlaces = (): { time: number; over: number; picked: boolean; done: boolean; text: string }[] => {
    const { recording } = store.take();
    return (context.review?.list() ?? []).flatMap((note) => timesOf(note, recording)
      .map((place) => ({ ...place, picked: note.identifier === review.picked(), done: note.state === 'done', text: note.text })));
  };
  /** A review note: a post over the lanes, a band for its length, and on the ruler its first words. */
  function paintNotes(paint: CanvasRenderingContext2D, down: number, colours: Colours, lettered: boolean): void {
    for (const { time, over, picked, done, text } of notePlaces()) {
      const across = timeToAcross(view, time);
      if (across > width || across + over * view.scale < 0) continue;
      paint.globalAlpha = done ? 0.35 : 1;
      paintLine(paint, time, down, colours.note, picked ? 3 : 1);
      paint.fillStyle = colours.note;
      if (lettered) {
        if (over) paint.fillRect(across, 0, over * view.scale, 3);
        paint.fillText([...text].slice(0, 24).join(''), across + 4, 7);
      } else if (over && picked) {
        paint.globalAlpha = 0.12;
        paint.fillRect(across, 0, over * view.scale, down);
      }
      paint.globalAlpha = 1;
    }
  }

  const endOfTake = (): number => {
    let end = Math.max(10, clock.time);
    for (const track of store.tracks()) {
      const last = track.events[track.events.length - 1];
      if (last) end = Math.max(end, last.time + (last.over ?? 0));
    }
    for (const marker of store.take().markers) end = Math.max(end, marker.time);
    for (const { time, over } of notePlaces()) end = Math.max(end, time + over);
    return end;
  };

  function zoom(across: number, factor: number): void { view = zoomAbout(view, across, factor); schedule(); }
  function setDrawing(on: boolean): void { drawing = on; schedule(); }
  function schedule(): void { if (!pending) pending = requestAnimationFrame(render); }

  /* ── blocks ── */

  const say = (text: string): void => {
    said = text;
    saidUntil = performance.now() + 2000;
    setTimeout(() => schedule(), 2100);
    schedule();
  };
  const currentPass = (): number => Math.max(1, store.take().passes);
  /** The selected tracks in the order of the face. */
  const chosenKeys = (): string[] => inChannelOrder(store.tracks()).filter((track) => selection.keys.has(track.key)).map((track) => track.key);

  /** Tries an edit on copies first, so that a refused one leaves no step of undo. */
  function change(label: string, operation: (tracks: Track[]) => void): boolean {
    if (store.passOpen) { refuse(); return false; }
    try {
      operation(structuredClone(store.tracks()) as Track[]);
      store.edit(label, (tracks) => operation(tracks));
      return true;
    } catch (error) {
      say(error instanceof Error ? error.message : 'FAILED');
      return false;
    }
  }

  function copyBlock(): boolean {
    const keys = chosenKeys();
    if (!keys.length) { say('SELECT A TRACK'); return false; }
    clip = copyClip(store.tracks(), keys, selection.from, selection.to);
    say(`COPIED ${keys.length}`);
    return true;
  }

  function cut(): void {
    const keys = chosenKeys();
    if (store.passOpen) { refuse(); return; }
    if (!copyBlock()) return;
    const ranged = selection.to > selection.from;
    if (change('cut a block', (tracks) => { clearRange(tracks, keys, ranged ? selection.from : 0, ranged ? selection.to : Infinity, currentPass()); })) say(`CUT ${keys.length}`);
  }

  function paste(): void {
    const held = clip;
    if (!held) { say('NOTHING COPIED'); return; }
    const keys = chosenKeys();
    if (change('paste a block', (tracks) => { pasteClip(tracks, held, keys, held.ranged ? selection.from : 0, currentPass()); })) say(`PASTED ${keys.length}`);
  }

  /** Moves (or, with the alternate key held, copies) the selected block by some seconds and some rows. */
  function moveBlock(block: Extract<Gesture, { type: 'block' }>): void {
    const keys = chosenKeys();
    const { from, to } = selection;
    const at = Math.max(0, from + block.later);
    const targets = rows.flatMap((track, index) => (selection.keys.has(track.key) && rows[index + block.down] ? [rows[index + block.down]!.key] : []));
    if (!targets.length) return;
    const done = change(block.copy ? 'copy a block' : 'move a block', (tracks) => {
      const taken = copyClip(tracks, keys, from, to);
      if (!block.copy) clearRange(tracks, keys, from, to, currentPass());
      pasteClip(tracks, taken, targets, at, currentPass());
    });
    if (!done) return;
    selection.keys.clear();
    for (const target of targets) selection.keys.add(target);
    selection.from = at;
    selection.to = at + (to - from);
    context.select();
  }

  const onKeyboard = (event: KeyboardEvent): void => {
    if (!root.offsetParent) return;
    if (event.target instanceof HTMLElement && event.target.closest('input, textarea, [contenteditable]')) return;
    /* HOME: the top of the take, second 0 of the time code. */
    if (event.key === 'Home') {
      event.preventDefault();
      clock.locate(0);
      view = { ...view, start: 0 };
      schedule();
      return;
    }
    if (!(event.ctrlKey || event.metaKey)) {
      const point = event.altKey ? undefined : { i: loopIn, o: loopOut, l: loopSwitch, 'n': review.write }[event.key.toLowerCase()];
      if (point) { event.preventDefault(); point(); }
      return;
    }
    const act = { x: cut, c: copyBlock, v: paste }[event.key.toLowerCase()];
    if (!act) return;
    event.preventDefault();
    act();
  };
  document.addEventListener('keydown', onKeyboard);

  /* ── headers ── */

  interface Header { row: HTMLDivElement; id: HTMLElement; label: HTMLElement; control: HTMLElement; lamp: HTMLElement; safe: HTMLButtonElement; key: string }
  const headers: Header[] = [];

  function makeHeader(): Header {
    const row = element('div', 'au-timeline-head', `position:absolute;left:0;right:0;height:${ROW_HEIGHT}px;box-sizing:border-box;display:grid;grid-template-columns:12px 1fr 1fr 44px;align-items:center;gap:0 4px;overflow:hidden;white-space:nowrap;cursor:pointer`);
    const lamp = element('span', 'au-lamp', 'grid-row:1 / 3;width:8px;height:8px;border-radius:50%;border:1px solid currentColor');
    const id = element('span', 'au-screen au-timeline-id', 'overflow:hidden');
    const control = element('span', 'au-screen au-timeline-control', 'overflow:hidden');
    const label = element('span', 'au-screen au-timeline-label', 'grid-column:2 / 4;grid-row:2;overflow:hidden');
    const safe = key('SAFE', 'Safe: playback never moves this control', () => {
      if (player.safes.has(header.key)) player.safes.delete(header.key); else player.safes.add(header.key);
      schedule();
    });
    safe.style.cssText = 'grid-column:4;grid-row:1 / 3';
    safe.addEventListener('click', (event) => event.stopPropagation());
    row.append(lamp, id, control, safe, label);
    const header: Header = { row, id, label, control, lamp, safe, key: '' };
    row.addEventListener('click', (event) => pickTrack(header.key, event));
    names.append(row);
    return header;
  }

  function pickTrack(picked: string, event: MouseEvent): void {
    if (event.shiftKey && anchor) {
      const from = rows.findIndex((track) => track.key === anchor);
      const to = rows.findIndex((track) => track.key === picked);
      if (from >= 0 && to >= 0) {
        selection.keys.clear();
        for (const track of rows.slice(Math.min(from, to), Math.max(from, to) + 1)) selection.keys.add(track.key);
      }
    } else if (event.ctrlKey || event.metaKey) {
      if (selection.keys.has(picked)) selection.keys.delete(picked); else selection.keys.add(picked);
      anchor = picked;
    } else {
      selection.keys.clear();
      selection.keys.add(picked);
      anchor = picked;
    }
    context.select();
    schedule();
  }

  const setText = (target: HTMLElement, text: string): void => { if (target.textContent !== text) target.textContent = text; };
  const setState = (target: HTMLElement, name: string, value: string): void => { if (target.getAttribute(name) !== value) target.setAttribute(name, value); };

  function renderHeaders(first: number, after: number, scrolled: number, colours: Colours): void {
    while (headers.length < after - first) headers.push(makeHeader());
    headers.forEach((header, slot) => {
      const track = rows[first + slot];
      header.row.hidden = !track || first + slot >= after;
      header.row.style.display = header.row.hidden ? 'none' : 'grid';
      if (header.row.hidden) return;
      header.key = track.key;
      header.row.style.top = `${(first + slot) * ROW_HEIGHT - scrolled}px`;
      header.row.style.borderBottom = `1px solid ${colours.line}`;
      header.row.style.boxShadow = selection.keys.has(track.key) ? `inset 3px 0 0 ${colours.select}` : 'none';
      setState(header.row, 'aria-selected', String(selection.keys.has(track.key)));
      header.row.title = `${track.address.device} ${track.address.id} ${track.address.control} ${track.label}`.trim();
      setText(header.id, track.address.id);
      setText(header.control, track.address.control.toUpperCase());
      setText(header.label, track.label);
      const family = familyOf(track);
      setState(header.row, 'data-family', family);
      header.row.style.borderLeft = `5px solid ${colours.family[family]}`;
      header.control.style.color = colours.family[family];
      /* A heavier line where the next channel starts. */
      const before = rows[first + slot - 1];
      header.row.style.borderTop = before && (before.address.id !== track.address.id || before.address.device !== track.address.device) ? `2px solid ${colours.ink}` : 'none';
      const mode = player.mode(track.key);
      const writing = player.writing(track.key);
      setState(header.lamp, 'data-mode', mode);
      setState(header.lamp, 'data-writing', String(writing));
      header.lamp.title = writing ? `${mode.toUpperCase()}, writing` : mode.toUpperCase();
      header.lamp.style.background = writing ? colours.write : mode === 'off' ? 'transparent' : colours.curve;
      setState(header.safe, 'aria-pressed', String(player.safes.has(track.key)));
    });
  }

  /* ── lanes ── */

  const downOf = (value: number, [bottom, high]: [number, number], laneTop: number): number =>
    laneTop + INSET + (1 - clamp((value - bottom) / (high - bottom), 0, 1)) * (ROW_HEIGHT - 2 * INSET);
  const valueOfDown = (down: number, [bottom, high]: [number, number], laneTop: number): number =>
    bottom + clamp(1 - (down - laneTop - INSET) / (ROW_HEIGHT - 2 * INSET), 0, 1) * (high - bottom);

  /** A track's events as they are while a hand is still on them. */
  function eventsShown(track: Track): readonly AutomationEvent[] {
    if (!gesture || gesture.type === 'range' || gesture.type === 'block' || gesture.key !== track.key) return track.events;
    if (gesture.type === 'point') return gesture.moved ? moveEvent(track.events, gesture.number, gesture.time, gesture.value) : track.events;
    return applyStroke(track.events, gesture.points, { number: -1e9, pass: 0, gesture: 0 }, gesture.to);
  }

  function paintTrack(paint: CanvasRenderingContext2D, track: Track, laneTop: number, colours: Colours): void {
    const events = eventsShown(track);
    if (events.length === 0) return;
    const end = acrossToTime(view, width);
    const from = Math.max(0, firstAfter(events, view.start) - 1);
    const after = firstAfter(events, end);
    const across = (time: number): number => clamp(timeToAcross(view, time), -10, width + 10);
    /** An event's left edge; the start preset holds from second 0. */
    const leftOf = (index: number): number => across(index === 0 ? 0 : events[index].time);
    const rightOf = (index: number): number => (index + 1 < events.length ? across(events[index + 1].time) : width);
    const laneHeight = ROW_HEIGHT - 2 * INSET;
    const family = colours.family[familyOf(track)];

    if (track.kind === 'level') {
      const range = laneRange(track);
      paint.strokeStyle = family;
      paint.lineWidth = 1.5;
      paint.beginPath();
      let started = false;
      let down = 0;
      for (let index = from; index < Math.min(events.length, after + 1); index++) {
        const event = events[index];
        if (typeof event.value !== 'number') continue;
        const next = downOf(event.value, range, laneTop);
        const left = leftOf(index);
        if (!started) { paint.moveTo(left, next); started = true; }
        else if (event.over) { paint.lineTo(left, down); paint.lineTo(across(event.time + event.over), next); }
        /* Points of one touch join as a curve; a new touch steps from what was held. */
        else if (event.gesture !== undefined && event.gesture === events[index - 1].gesture) paint.lineTo(left, next);
        else { paint.lineTo(left, down); paint.lineTo(left, next); }
        down = next;
      }
      if (started && after >= events.length) paint.lineTo(width, down);
      paint.stroke();
    } else if (track.kind === 'note') {
      const range = laneRange(track);
      for (let index = 0; index < after; index++) {
        const event = events[index];
        if (event.value === null || event.value === false) continue;
        const left = across(event.time);
        const right = event.over !== undefined ? across(event.time + event.over) : rightOf(index);
        if (right < 0) continue;
        paint.fillStyle = colours.note;
        if (typeof event.value === 'number') paint.fillRect(left, downOf(event.value, range, laneTop) - 2, Math.max(2, right - left), 4);
        else { paint.fillStyle = colours.ink; paint.fillText(String(event.value), left + 2, laneTop + ROW_HEIGHT / 2); }
      }
    } else {
      for (let index = from; index < after; index++) {
        const value = events[index].value;
        const left = leftOf(index);
        const wide = Math.max(1, rightOf(index) - left);
        if (track.kind === 'switch') {
          if (value) { paint.fillStyle = family; paint.fillRect(left, laneTop + INSET, wide, laneHeight); }
          else { paint.fillStyle = colours.line; paint.fillRect(left, laneTop + ROW_HEIGHT - INSET - 2, wide, 2); }
        } else if (value !== null) {
          paint.strokeStyle = family;
          paint.lineWidth = 1;
          paint.strokeRect(left + 0.5, laneTop + INSET + 0.5, Math.max(1, wide - 1), laneHeight - 1);
          paint.save();
          paint.beginPath();
          paint.rect(left, laneTop, wide, ROW_HEIGHT);
          paint.clip();
          paint.fillStyle = colours.ink;
          paint.fillText(String(value), Math.max(0, left) + 3, laneTop + ROW_HEIGHT / 2);
          paint.restore();
        }
      }
    }
    /* A safe track is never played back; its lane says so across its whole width. */
    if (player.safes.has(track.key)) {
      paint.save();
      paint.globalAlpha = 0.6;
      paint.fillStyle = '#f59e0b';
      paint.fillRect(0, laneTop, width, ROW_HEIGHT);
      paint.globalAlpha = 1;
      paint.fillStyle = '#111';
      paint.fillText('SAFE · NOT PLAYED BACK', 8, laneTop + ROW_HEIGHT / 2);
      paint.restore();
    }
    /* Points to take hold of, when they stand far enough apart. */
    if (track.kind !== 'note' && after - from < width / 8) {
      const range = laneRange(track);
      paint.fillStyle = colours.point;
      for (let index = from; index < after; index++) {
        const event = events[index];
        const down = typeof event.value === 'number' && track.kind === 'level' ? downOf(event.value, range, laneTop) : laneTop + ROW_HEIGHT / 2;
        paint.fillRect(timeToAcross(view, event.time) - 2, down - 2, 4, 4);
      }
    }
  }

  function paintLine(paint: CanvasRenderingContext2D, time: number, tall: number, colour: string, thick = 1): void {
    const across = timeToAcross(view, time);
    if (across < -thick || across > width) return;
    paint.fillStyle = colour;
    paint.fillRect(Math.round(across), 0, thick, tall);
  }

  /** True where a channel starts, below another channel. */
  const before = (index: number, track: Track): boolean => {
    const above = rows[index - 1];
    return !!above && (above.address.id !== track.address.id || above.address.device !== track.address.device);
  };

  function paintLanes(first: number, after: number, scrolled: number, colours: Colours): void {
    const paint = painterOf(lanes, width, height);
    if (!paint) return;
    paint.font = colours.font;
    paint.textBaseline = 'middle';
    const step = tickStep(view.scale);
    paint.globalAlpha = 0.6;
    for (let time = Math.floor(view.start / step) * step; time <= acrossToTime(view, width); time += step) paintLine(paint, time, height, colours.line);
    paint.globalAlpha = 1;
    for (let index = first; index < after; index++) {
      const track = rows[index];
      const laneTop = index * ROW_HEIGHT - scrolled;
      if (selection.keys.has(track.key)) {
        const ranged = selection.to > selection.from;
        const left = ranged ? timeToAcross(view, selection.from) : 0;
        const right = ranged ? timeToAcross(view, selection.to) : width;
        paint.globalAlpha = ranged ? 0.25 : 0.1;
        paint.fillStyle = colours.select;
        paint.fillRect(left, laneTop, right - left, ROW_HEIGHT);
        paint.globalAlpha = 1;
      }
      if (before(index, track)) { paint.fillStyle = colours.ink; paint.fillRect(0, laneTop, width, 2); }
      if (player.writing(track.key)) {
        paint.fillStyle = colours.write;
        paint.fillRect(0, laneTop, 3, ROW_HEIGHT);
      }
      paintTrack(paint, track, laneTop, colours);
      paint.fillStyle = colours.line;
      paint.fillRect(0, laneTop + ROW_HEIGHT - 1, width, 1);
    }
    if (gesture?.type === 'block' && gesture.moved) {
      const at = Math.max(0, selection.from + gesture.later);
      paint.strokeStyle = colours.select;
      paint.lineWidth = 2;
      rows.forEach((track, index) => {
        if (!selection.keys.has(track.key) || !gesture || gesture.type !== 'block' || !rows[index + gesture.down]) return;
        paint.strokeRect(timeToAcross(view, at), (index + gesture.down) * ROW_HEIGHT - scrolled + 1, (selection.to - selection.from) * view.scale, ROW_HEIGHT - 2);
      });
    }
    for (const marker of store.take().markers) paintLine(paint, marker.time, height, colours.marker);
    paintNotes(paint, height, colours, false);
    for (const point of [loop.from, loop.to]) if (point !== null) paintLine(paint, point, height, colours.marker);
    paintLine(paint, clock.time, height, colours.head, 2);
  }

  function paintRuler(colours: Colours): void {
    const paint = painterOf(ruler, width, RULER_HEIGHT);
    if (!paint) return;
    paint.font = colours.font;
    paint.textBaseline = 'middle';
    if (selection.to > selection.from) {
      paint.globalAlpha = 0.35;
      paint.fillStyle = colours.select;
      paint.fillRect(timeToAcross(view, selection.from), 0, (selection.to - selection.from) * view.scale, RULER_HEIGHT);
      paint.globalAlpha = 1;
    }
    /* The loop: a band along the foot of the ruler, with a post at each point. */
    if (loop.ready && loop.on) {
      paint.fillStyle = colours.marker;
      paint.fillRect(timeToAcross(view, loop.from!), RULER_HEIGHT - 6, (loop.to! - loop.from!) * view.scale, 6);
    }
    for (const [point, lettering] of [[loop.from, 'IN'], [loop.to, 'OUT']] as const) {
      if (point === null) continue;
      paintLine(paint, point, RULER_HEIGHT, colours.marker, 3);
      paint.fillStyle = colours.marker;
      paint.fillText(lettering, timeToAcross(view, point) + (lettering === 'IN' ? 5 : -26), RULER_HEIGHT - 10);
    }
    const step = tickStep(view.scale);
    for (let time = Math.floor(view.start / step) * step; time <= acrossToTime(view, width); time += step) {
      const across = timeToAcross(view, time);
      paint.fillStyle = colours.ink;
      paint.fillRect(Math.round(across), RULER_HEIGHT - 8, 1, 8);
      paint.fillText(clock.timeCode(time), across + 3, RULER_HEIGHT - 9);
    }
    for (const marker of store.take().markers) {
      paintLine(paint, marker.time, RULER_HEIGHT, colours.marker, 2);
      paint.fillText(marker.label, timeToAcross(view, marker.time) + 4, 7);
    }
    paintNotes(paint, RULER_HEIGHT, colours, true);
    paintLine(paint, clock.time, RULER_HEIGHT, colours.head, 2);
  }

  function render(): void {
    pending = 0;
    const tracks = store.tracks();
    const present = [...new Set(tracks.map((track) => track.address.device))];
    const wanted: string[] = ['all', ...present];
    if (!wanted.includes(device)) device = 'all';
    if (devices.dataset.devices !== wanted.join()) {
      devices.dataset.devices = wanted.join();
      devices.replaceChildren(...wanted.map((name) => {
        const made = key(name.toUpperCase(), name === 'all' ? 'Tracks of every device' : `Only the ${name} tracks`, () => { device = name; scroller.scrollTop = 0; schedule(); });
        made.dataset.device = name;
        return made;
      }));
    }
    for (const made of devices.querySelectorAll<HTMLButtonElement>('button')) setState(made, 'aria-pressed', String(made.dataset.device === device));
    setState(selectKey, 'aria-pressed', String(!drawing));
    setState(drawKey, 'aria-pressed', String(drawing));
    setState(followKey, 'aria-pressed', String(follow));
    setState(loopKey, 'aria-pressed', String(loop.on));
    lanes.style.touchAction = drawing ? 'none' : 'pan-y';
    lanes.style.cursor = drawing ? 'crosshair' : 'default';

    rows = inChannelOrder(filterTracks(tracks, device, search));
    empty.style.display = rows.length > 0 ? 'none' : '';
    setText(empty, tracks.length === 0 ? 'NOTHING HAS MOVED YET' : 'NO TRACK MATCHES');
    empty.title = tracks.length === 0 ? 'A track starts the first time its control is moved, while recording' : 'Change the device keys or the FIND words';

    width = Math.max(1, scroller.clientWidth - HEADER_WIDTH);
    height = Math.max(0, scroller.clientHeight);
    spacer.style.height = `${Math.max(height, rows.length * ROW_HEIGHT)}px`;
    sight.style.height = `${height}px`;

    /* Follow the playhead only when time has moved, so a hand on the scroll bar is not fought while stopped. */
    if (follow && !gesture && clock.time !== lastRunningTime) {
      const across = timeToAcross(view, clock.time);
      if (across < 0 || across > width * 0.95) view = { ...view, start: Math.max(0, clock.time - (width * 0.1) / view.scale) };
    }
    lastRunningTime = clock.time;

    /* While a hand is on the scroll bar its track keeps its length. Why: a track that shortened under the thumb as it
     * went left made every movement of the hand count for less (user, 2026-12-25: leftward "is really slow"). */
    const wantedReach = Math.max(endOfTake() + (width * 0.5) / view.scale, view.start + width / view.scale);
    reach = performance.now() - pannedAt < 1500 ? Math.max(reach, wantedReach) : wantedReach;
    const total = reach;
    pan.style.width = `${width}px`;
    panSpacer.style.width = `${Math.min(total * view.scale, 15e6)}px`;
    const panned = Math.round(view.start * view.scale);
    if (Math.abs(pan.scrollLeft - panned) > 1) pan.scrollLeft = panned;

    const colours = coloursOf(root);
    setText(corner, performance.now() < refusedUntil ? 'STOP FIRST' : performance.now() < saidUntil ? said : clock.timeCode(clock.time));
    const scrolled = scroller.scrollTop;
    const [first, after] = rowsInSight(scrolled, height, ROW_HEIGHT, rows.length);
    renderHeaders(first, after, scrolled, colours);
    paintRuler(colours);
    paintLanes(first, after, scrolled, colours);
  }

  /* ── the pointer ── */

  const placeOf = (event: PointerEvent, canvas: HTMLElement): { across: number; down: number; time: number } => {
    const box = canvas.getBoundingClientRect();
    const across = event.clientX - box.left;
    return { across, down: event.clientY - box.top, time: Math.max(0, acrossToTime(view, across)) };
  };
  const rowAt = (down: number): number => Math.floor((down + scroller.scrollTop) / ROW_HEIGHT);
  const topOfRow = (row: number): number => row * ROW_HEIGHT - scroller.scrollTop;

  /** The event whose point is under the pointer. */
  function eventUnder(track: Track, across: number, down: number, row: number): AutomationEvent | undefined {
    const range = laneRange(track);
    let best: AutomationEvent | undefined;
    let nearest = REACH;
    const from = track.kind === 'note' ? 0 : Math.max(0, firstAfter(track.events, acrossToTime(view, across - REACH)) - 1);
    const after = firstAfter(track.events, acrossToTime(view, across + REACH));
    for (let index = from; index < after; index++) {
      const event = track.events[index];
      const numbered = typeof event.value === 'number' && (track.kind === 'level' || track.kind === 'note');
      const pointDown = numbered ? downOf(event.value as number, range, topOfRow(row)) : topOfRow(row) + ROW_HEIGHT / 2;
      const left = timeToAcross(view, event.time);
      const right = track.kind === 'note' ? timeToAcross(view, event.time + (event.over ?? 0)) : left;
      const distance = Math.hypot(across - clamp(across, left, Math.max(left, right)), down - pointDown);
      if (distance <= nearest) { best = event; nearest = distance; }
    }
    return best;
  }

  lanes.addEventListener('pointerdown', (event) => {
    if (event.button !== 0) return;
    const { across, down, time } = placeOf(event, lanes);
    const row = rowAt(down);
    const track = rows[row];
    if (!track) return;
    if (store.passOpen && drawing) { refuse(); return; }
    lanes.setPointerCapture(event.pointerId);
    if (drawing) {
      if (track.kind === 'level') {
        const value = valueOfDown(down, laneRange(track), topOfRow(row));
        gesture = { type: 'draw', key: track.key, kind: track.kind, row, points: [{ time, value }], to: time, flipped: false };
      } else if (track.kind === 'switch') {
        const value = !heldAt(track.events, time);
        gesture = { type: 'draw', key: track.key, kind: track.kind, row, points: [{ time, value }], to: time, flipped: value };
      }
    } else if (selection.to > selection.from && time >= selection.from && time <= selection.to && selection.keys.has(track.key) && !event.ctrlKey && !event.metaKey && !event.shiftKey) {
      gesture = { type: 'block', time, row, later: 0, down: 0, moved: false, copy: event.altKey };
    } else {
      let under = eventUnder(track, across, down, row);
      if (under && store.passOpen) { refuse(); under = undefined; }
      gesture = under
        ? { type: 'point', key: track.key, row, number: under.number, time: under.time, value: under.value, moved: false }
        : { type: 'range', time, row, moved: false, add: event.ctrlKey || event.metaKey };
    }
    if (gesture && gesture.type !== 'range' && gesture.type !== 'block') player.touch(gesture.key, true);
    schedule();
  });

  lanes.addEventListener('pointermove', (event) => {
    if (!gesture) return;
    const { across, down, time } = placeOf(event, lanes);
    if (gesture.type === 'range') {
      if (!gesture.moved && Math.abs(timeToAcross(view, gesture.time) - across) < 4 && rowAt(down) === gesture.row) return;
      gesture.moved = true;
      selectRange(gesture, time, clamp(rowAt(down), 0, rows.length - 1));
    } else if (gesture.type === 'block') {
      if (!gesture.moved && Math.abs(timeToAcross(view, gesture.time) - across) < 4 && rowAt(down) === gesture.row) return;
      gesture.moved = true;
      gesture.later = time - gesture.time;
      gesture.down = clamp(rowAt(down), 0, rows.length - 1) - gesture.row;
    } else {
      const track = store.track(gesture.key);
      if (!track) return;
      const range = laneRange(track);
      if (gesture.type === 'point') {
        const held = gesture;
        const origin = track.events.find((one) => one.number === held.number);
        if (!origin) return;
        if (!gesture.moved && Math.abs(across - timeToAcross(view, origin.time)) < 3 && track.kind !== 'level') return;
        gesture.moved = true;
        gesture.time = time;
        if (typeof origin.value === 'number' && (track.kind === 'level' || track.kind === 'note')) {
          const value = valueOfDown(down, range, topOfRow(gesture.row));
          gesture.value = track.kind === 'note' ? Math.round(value) : value;
        }
      } else if (gesture.kind === 'level') {
        /* A stroke that turns back writes over what it drew. */
        const value = valueOfDown(down, range, topOfRow(gesture.row));
        const last = gesture.points[gesture.points.length - 1];
        if (time < last.time) gesture.points = gesture.points.filter((point) => point.time < time);
        else if (time - last.time < DRAW_SPACING && gesture.points.length > 1) gesture.points.pop();
        gesture.points.push({ time, value });
        gesture.to = time;
      } else {
        const start = gesture.points[0].time;
        gesture.to = Math.max(start, time);
      }
    }
    schedule();
  });

  function selectRange(held: Extract<Gesture, { type: 'range' }>, time: number, row: number): void {
    if (!held.add) selection.keys.clear();
    for (const track of rows.slice(Math.min(held.row, row), Math.max(held.row, row) + 1)) selection.keys.add(track.key);
    selection.from = Math.min(held.time, time);
    selection.to = Math.max(held.time, time);
    context.select();
  }

  /** Writes what the hand did, as one step of undo. */
  function commit(done: Exclude<Gesture, { type: 'range' } | { type: 'block' }>): void {
    if (done.type === 'point' && !done.moved) return;
    if (store.passOpen) { refuse(); return; }
    const label = done.type === 'point' ? 'move a point' : done.kind === 'level' ? 'draw a level' : 'paint a switch';
    store.edit(label, (tracks, take) => {
      const track = tracks.find((one) => one.key === done.key);
      if (!track) return;
      if (done.type === 'point') { track.events = moveEvent(track.events, done.number, done.time, done.value); return; }
      let number = 0;
      let touch = 0;
      for (const one of tracks) for (const event of one.events) {
        number = Math.max(number, event.number);
        touch = Math.max(touch, event.gesture ?? 0);
      }
      /* A press with no drag on a switch is one change that stays; a drag ends where it was let go. */
      const until = done.kind === 'level' || done.to > done.points[0].time ? done.to : undefined;
      track.events = applyStroke(track.events, done.points, { number: number + 1, pass: Math.max(1, take.passes), gesture: touch + 1 }, until);
    });
  }

  function release(cancelled: boolean): void {
    const done = gesture;
    if (!done) return;
    gesture = null;
    if (done.type === 'block') {
      if (done.moved && !cancelled) moveBlock(done);
      else if (!cancelled && rows[done.row]) {
        selection.keys.clear();
        selection.keys.add(rows[done.row]!.key);
        selection.from = selection.to = done.time;
        context.select();
      }
    } else if (done.type === 'range') {
      if (!done.moved && !cancelled && rows[done.row]) {
        if (!done.add) selection.keys.clear();
        selection.keys.add(rows[done.row].key);
        selection.from = selection.to = done.time;
        anchor = rows[done.row].key;
        context.select();
      }
    } else {
      if (!cancelled) commit(done);
      player.touch(done.key, false);
    }
    schedule();
  }
  lanes.addEventListener('pointerup', () => release(false));
  lanes.addEventListener('pointercancel', () => release(true));

  let rulerFrom: number | null = null;
  let rulerSelects = false;
  const onRuler = (event: PointerEvent): void => {
    if (rulerFrom === null) return;
    const { time } = placeOf(event, ruler);
    if (rulerSelects) {
      selection.from = Math.min(rulerFrom, time);
      selection.to = Math.max(rulerFrom, time);
      context.select();
    } else clock.locate(time);
    schedule();
  };
  ruler.addEventListener('pointerdown', (event) => {
    if (event.button !== 0) return;
    ruler.setPointerCapture(event.pointerId);
    rulerFrom = placeOf(event, ruler).time;
    rulerSelects = event.shiftKey;
    onRuler(event);
  });
  ruler.addEventListener('pointermove', onRuler);
  ruler.addEventListener('pointerup', () => { rulerFrom = null; });
  ruler.addEventListener('pointercancel', () => { rulerFrom = null; });

  root.addEventListener('wheel', (event) => {
    const box = lanes.getBoundingClientRect();
    if (event.ctrlKey) {
      event.preventDefault();
      zoom(clamp(event.clientX - box.left, 0, width), Math.exp(-event.deltaY * 0.0025));
    } else if (event.shiftKey || Math.abs(event.deltaX) > Math.abs(event.deltaY)) {
      event.preventDefault();
      view = { ...view, start: Math.max(0, view.start + (event.deltaX || event.deltaY) / view.scale) };
      follow = false;
      schedule();
    }
  }, { passive: false });

  pan.addEventListener('scroll', () => {
    if (Math.abs(pan.scrollLeft - view.start * view.scale) <= 1) return;
    view = { ...view, start: pan.scrollLeft / view.scale };
    pannedAt = performance.now();
    follow = follow && !clock.running;
    schedule();
  });
  scroller.addEventListener('scroll', schedule);
  find.addEventListener('input', () => { search = find.value; scroller.scrollTop = 0; schedule(); });

  const resize = new ResizeObserver(schedule);
  resize.observe(scroller);
  /* A change of look sets a class or style on the page: paint again in the new colours. */
  const looks = new MutationObserver(schedule);
  for (const target of [document.documentElement, document.body]) looks.observe(target, { attributes: true, attributeFilter: ['class', 'style', 'data-theme'] });
  const stops = [store.subscribe(schedule), clock.subscribe(schedule), player.subscribe(schedule), context.onSelect(schedule), review.follow(schedule)];
  render();

  return () => {
    for (const stop of stops) stop();
    document.removeEventListener('keydown', onKeyboard);
    loop.stop();
    resize.disconnect();
    looks.disconnect();
    cancelAnimationFrame(pending);
    root.remove();
  };
}

export const timelinePanel: Panel = { id: 'timeline', title: 'TIMELINE', model: 'M5223', mount };
