/*! Copyright (c) 2016 Tony Kuzub, contributor and maintainer (i@like.audio). Licensed under the Apache License, Version 2.0 (http://www.apache.org/licenses/LICENSE-2.0). Ward-Beck Systems is a trademark (Ward-Beck.com - Ward-Beck.ca). */
/**
 * The found notes, chord, tempo and beat as changes, for reference beside the console moves. The note finder is the one
 * of CM-2 (Scanalyzers.WBSps.ca web/engine.ts in web/worker.ts). It hears one named flow of the Audio Tap, over the
 * flow's listening socket, and only after the user starts it. No sound card and no default input is ever opened.
 *
 * Tracks (device 'notes'): NOTE.V1 … NOTE.V5 'note' (MIDI (Musical Instrument Digital Interface) note number), CHORD
 * 'chord', TEMPO 'tempo' (BPM (beats per minute)) and TEMPO 'beat' (1 … 4 in the bar). null: nothing there.
 * A change that ends something is one with value null; how long it sounded is the time since the change before it.
 * (`over` is not used: on an event it means a ramp that starts there.)
 *
 * Delay: a change comes after the sound by about NOTE_DELAY_SECONDS (a chord: CHORD_DELAY_SECONDS), plus the network.
 * Each change names that delay (`delay`), and the recorder stamps it that much earlier; the network's part stays in.
 */
import type { Address, Change, ControlKind, Source, Value } from '../model';
import type { AnalysisWindow } from '../../../SUB MODULE - Scanalyzers.WBSps.ca/web/engine';

/** Half of the 8192 sample window of the finder at 48 kilohertz. */
export const NOTE_DELAY_SECONDS = 0.085;
/** A chord must also stay for two more windows of 0.1 seconds. */
export const CHORD_DELAY_SECONDS = 0.285;

/** The flow that is heard, unless this browser keeps another under FLOW_KEY: the master output of the Audio Tap. */
export const MASTER_FLOW = 'wbs-flow-master-stereo';
const FLOW_KEY = 'au.notes.flow';
/** The finder steps through its fine analysis once for each 1024 samples, so a longer block would repeat one step. */
const BLOCK_LENGTH = 1024;
const HELLO_WAIT_MILLISECONDS = 4000;
const RETRY_WAIT_MILLISECONDS = 2000;

/** What the worker of the finder sends for each window. */
interface Found { analysisWindow: AnalysisWindow; bpm: number; beatInBar: number }
/** What is now on one control. */
interface Held { address: Address; kind: ControlKind; value: Value }

let current: { listen(on: boolean): Promise<string>; readonly wanted: boolean } | null = null;

/** Starts or stops listening. Gives the name of the audio heard, or the fault ('' after stop). Ask noteListening() which it is. */
export function setNoteListening(on: boolean): Promise<string> {
  return current ? current.listen(on) : Promise.resolve('NO NOTE SOURCE');
}
export function noteListening(): boolean { return current?.wanted ?? false; }

/** The flow that the finder hears. */
export function noteFeed(): string {
  try { return localStorage.getItem(FLOW_KEY) || MASTER_FLOW; } catch { return MASTER_FLOW; }
}

/**
 * Picks the flow that the finder hears, and keeps the choice in this browser ('' or the master output: the choice is
 * forgotten). While it listens it goes over to the new flow. Gives the name of the audio heard, or the fault ('' when
 * it does not listen).
 */
export async function setNoteFeed(flow: string): Promise<string> {
  try {
    if (!flow || flow === MASTER_FLOW) localStorage.removeItem(FLOW_KEY); else localStorage.setItem(FLOW_KEY, flow);
  } catch { /* storage is full or shut: the choice holds for nothing */ }
  if (!noteListening()) return '';
  await setNoteListening(false);
  return setNoteListening(true);
}

export function notesSource(tap: string): Source {
  let emit: ((change: Change) => void) | null = null;
  let wanted = false;
  let online = false;
  let audioName = '';
  let rate = 0;
  let socket: WebSocket | null = null;
  let worker: Worker | null = null;
  let retry: ReturnType<typeof setTimeout> | undefined;
  let answer: ((text: string) => void) | null = null;
  let pending: Promise<string> | null = null;
  const held = new Map<string, Held>();

  const changeOf = (item: Held, was?: Value): Change => ({
    address: item.address, kind: item.kind, value: item.value, label: audioName, from: 'note-finder', delay: item.address.id === 'CHORD' ? CHORD_DELAY_SECONDS : NOTE_DELAY_SECONDS,
    ...(was === undefined ? {} : { was }),
    ...(item.kind === 'note' ? { minimum: 28, maximum: 100 } : {}),
    ...(item.address.control === 'tempo' ? { unit: 'BPM' } : {})
  });

  /** Reports a control only when its value is new. A control that never sounded starts no track. */
  function set(id: string, control: string, kind: ControlKind, value: Value): void {
    const key = `${id}/${control}`;
    const before = held.get(key);
    const was = before?.value ?? null;
    if (value === was) return;
    const item: Held = { address: { device: 'notes', id, control }, kind, value };
    held.set(key, item);
    emit?.(changeOf(item, was));
  }

  function found({ analysisWindow, bpm, beatInBar }: Found): void {
    analysisWindow.voices.forEach((note, voice) => set(`NOTE.V${voice + 1}`, 'note', 'note', Number.isNaN(note) ? null : Math.round(note)));
    set('CHORD', 'chord', 'choice', analysisWindow.chord);
    const tempo = held.get('TEMPO/tempo')?.value;
    // Less than one beat each minute of wander keeps the number that is there.
    set('TEMPO', 'tempo', 'choice', !(bpm > 0) ? null : typeof tempo === 'number' && Math.abs(bpm - tempo) < 1 ? tempo : Math.round(bpm));
    set('TEMPO', 'beat', 'choice', beatInBar < 0 ? null : beatInBar + 1);
  }

  /** Ends everything that sounds, so that no note hangs after the audio goes. */
  function release(): void {
    for (const item of [...held.values()]) set(item.address.id, item.address.control, item.kind, null);
  }

  function say(text: string): void {
    answer?.(text);
    answer = null;
    pending = null;
  }

  function close(): void {
    clearTimeout(retry);
    if (socket) {
      socket.onmessage = socket.onclose = null;
      socket.close();
      socket = null;
    }
    online = false;
  }

  /** Stops for good: the user said so, or the first try failed. */
  function end(text: string): void {
    wanted = false;
    close();
    release();
    held.clear();
    worker?.terminate();
    worker = null;
    say(text);
  }

  /** A fault of the first try ends listening; a later one tries again, so that a take goes on when the Tap comes back. */
  function fault(text: string): void {
    if (answer) return end(text);
    close();
    release();
    retry = setTimeout(open, RETRY_WAIT_MILLISECONDS);
  }

  function hear(data: ArrayBuffer): void {
    if (!rate || !worker) return;
    const stereo = new Float32Array(data);
    const frames = stereo.length >> 1;
    for (let start = 0; start < frames; start += BLOCK_LENGTH) {
      const samples = new Float32Array(Math.min(BLOCK_LENGTH, frames - start));
      for (let frame = 0; frame < samples.length; frame++) samples[frame] = (stereo[2 * (start + frame)]! + stereo[2 * (start + frame) + 1]!) * 0.5;
      worker.postMessage({ samples, rate }, [samples.buffer]);
    }
  }

  function greet(text: string): void {
    let hello: { found?: boolean; label?: string; rate?: number };
    try { hello = JSON.parse(text); } catch { return; }
    if (!hello.found || !hello.rate) return fault('NO SUCH AUDIO ON THE TAP');
    rate = hello.rate;
    audioName = hello.label || noteFeed();
    online = true;
    clearTimeout(retry);
    say(audioName);
  }

  function open(): void {
    rate = 0;
    try { socket = new WebSocket(`${tap.replace(/^http/, 'ws')}/api/egress/${encodeURIComponent(noteFeed())}`); } catch { return fault('NO AUDIO TAP'); }
    socket.binaryType = 'arraybuffer';
    socket.onmessage = (message) => { if (typeof message.data === 'string') greet(message.data); else hear(message.data as ArrayBuffer); };
    socket.onclose = () => fault('NO AUDIO TAP');
  }

  function listen(on: boolean): Promise<string> {
    if (!on) {
      end('');
      return Promise.resolve('');
    }
    if (wanted) return pending ?? Promise.resolve(audioName);
    try {
      worker = new Worker(new URL('../../../SUB MODULE - Scanalyzers.WBSps.ca/web/worker.ts', import.meta.url), { type: 'module' });
    } catch { return Promise.resolve('NO NOTE FINDER'); }
    worker.onmessage = (message: MessageEvent<Found>) => { if (wanted) found(message.data); };
    wanted = true;
    const reply = new Promise<string>((resolve) => { answer = resolve; });
    pending = reply;
    retry = setTimeout(() => end('THE AUDIO TAP DOES NOT ANSWER'), HELLO_WAIT_MILLISECONDS);
    open();
    return reply;
  }

  current = { listen, get wanted() { return wanted; } };

  return {
    name: 'NOTE FINDER',
    device: 'notes',
    start(listener) { emit = listener; },
    stop() {
      end('');
      emit = null;
    },
    present: () => [...held.values()].map((item) => changeOf(item)),
    apply: () => Promise.resolve(false),
    get online() { return online; }
  };
}
