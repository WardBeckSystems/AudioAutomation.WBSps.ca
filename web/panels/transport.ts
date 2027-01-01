/*! Copyright (c) 2016 Tony Kuzub, contributor and maintainer (i@like.audio). Licensed under the Apache License, Version 2.0 (http://www.apache.org/licenses/LICENSE-2.0). Ward-Beck Systems is a trademark (Ward-Beck.com - Ward-Beck.ca). */
/** TRANSPORT: the bar at the top. Time code, record, run, stop, abort, locate, cue markers, time registers, local zero,
 *  frame rate, undo and redo, the note listening key and the source lamps. */
import type { Context, Marker, Panel } from '../model';
import { generateTimeCode } from '../mtc.ts';
import { machineControl } from '../mmc.ts';
import { FRAME_RATES, REGISTER_COUNT, emptyRegisters, fromLocalTime, parseTimeCode, recallRegister, storeRegister, toLocalTime } from '../clock.ts';
import type { TimeRegisters } from '../clock.ts';
import { MASTER_FLOW, noteFeed, noteListening, setNoteFeed, setNoteListening } from '../sources/notes.ts';

const abortWaitMilliseconds = 4000;
const lampRefreshMilliseconds = 500;

/** The marker to go to: the nearest one after the time, or before it (with room to step back while running). */
export function neighbourMarker(markers: readonly Marker[], time: number, direction: 1 | -1, running: boolean): Marker | undefined {
  const sorted = [...markers].sort((first, second) => first.time - second.time);
  if (direction === 1) return sorted.find((marker) => marker.time > time + 0.02);
  const limit = time - (running ? 1 : 0.02);
  return sorted.reverse().find((marker) => marker.time < limit);
}

const key = (action: string, lettering: string, tooltip: string, extra = ''): string =>
  `<button type="button" class="wbs-key ${extra}" data-action="${action}" title="${tooltip}">${lettering}</button>`;

function mount(host: HTMLElement, context: Context): () => void {
  const { store, clock, player, sources } = context;
  host.innerHTML = `
    <div class="au-screen au-time-code" data-part="time" role="timer" title="Time code of the take"></div>
    <div class="au-row au-lamps">
      <span class="au-lamp" data-part="lock" title="Lit when locked to the SPROCKETS time code of the Audio Tap">LOCK</span>
      <span class="au-lamp" data-part="clock-source" title="Where the time comes from"></span>
    </div>
    <div class="au-row au-run">
      ${key('record', 'RECORD', 'Record the changes that come in', 'au-record')}
      ${key('run', 'RUN', 'Run / play (space bar)')}
      ${key('stop', 'STOP', 'Stop and keep the pass (space bar)')}
      ${key('abort', 'ABORT', 'Discard this pass: press twice', 'au-abort')}
    </div>
    <div class="au-row au-locate">
      <input class="au-screen au-locate-field" data-part="locate" aria-label="LOCATE" spellcheck="false" autocomplete="off"
        title="Hours:minutes:seconds or hours:minutes:seconds:frames, then the Enter key">
      ${key('locate', 'LOCATE', 'Go to the typed time code')}
    </div>
    <div class="au-row au-cues">
      <div class="au-screen au-cue" data-part="cue" title="The cue marker at or before this time"></div>
      ${key('previous-cue', 'PREVIOUS', 'Go to the cue marker before')}
      ${key('add-cue', 'CUE', 'Add a cue marker at this time')}
      ${key('next-cue', 'NEXT', 'Go to the next cue marker')}
    </div>
    <div class="au-row au-registers">
      ${Array.from({ length: REGISTER_COUNT }, (_unused, register) =>
        `<button type="button" class="wbs-key au-register" data-action="register" data-register="${register + 1}">${register + 1}</button>`).join('')}
      ${key('store-register', 'STORE', 'Then press a register to keep this time in it (or shift and press the register)')}
    </div>
    <div class="au-row au-zero">
      ${key('grab-zero', 'GRAB ZERO', 'Make this time the local zero')}
      ${key('local-zero', 'LOCAL ZERO', 'Show every time counted from the local zero')}
    </div>
    <div class="au-row au-rates" role="group" aria-label="FRAME RATE">
      ${FRAME_RATES.map(({ rate, label }) => `<button type="button" class="wbs-key" data-action="rate" data-rate="${rate}" title="${label} frames each second">${label}</button>`).join('')}
    </div>
    <div class="au-row au-history">
      ${key('undo', 'UNDO', 'Undo (Control+Z)')}
      ${key('redo', 'REDO', 'Redo (Control+Shift+Z)')}
      ${key('notes', 'NOTES', 'Listen for notes in the audio')}
      <select class="au-screen au-notes-feed" aria-label="Audio that the note finder hears" title="The audio that the note finder hears" hidden></select>
      ${key('time-code', 'MTC OUT', 'Send MIDI Time Code from this clock, so that other machines follow it')}
      ${key('machine-control', 'MMC', 'MIDI Machine Control: stop, play, record and locate go to the picked MIDI output, and are obeyed from every MIDI input')}
      <select class="au-screen au-midi-output" aria-label="MIDI output for the time code and the machine control" hidden></select>
      ${key('full-screen', 'FULL SCREEN', 'The editor over the whole screen; press again, or Escape, to leave')}
    </div>
    <div class="au-row au-sources"></div>`;

  const part = <Kind extends HTMLElement = HTMLElement>(name: string) => host.querySelector<Kind>(`[data-part="${name}"]`)!;
  const button = (action: string) => host.querySelector<HTMLButtonElement>(`[data-action="${action}"]`)!;
  const registerButtons = [...host.querySelectorAll<HTMLButtonElement>('.au-register')];
  const rateButtons = [...host.querySelectorAll<HTMLButtonElement>('[data-action="rate"]')];
  const locateField = part<HTMLInputElement>('locate');
  const sourceLamps = sources.map((source) => {
    const lamp = document.createElement('span');
    lamp.className = 'au-lamp';
    lamp.textContent = source.name.toUpperCase();
    host.querySelector('.au-sources')!.append(lamp);
    return lamp;
  });

  /** The take time of the local zero, and whether it is shown. */
  let zero = 0;
  let localZero = false;
  let storing = false;
  let abortTimer: ReturnType<typeof setTimeout> | undefined;
  let registers: TimeRegisters = emptyRegisters();
  let registersKey = '';
  let takeRate: number | undefined;

  const shownZero = () => (localZero ? zero : null);
  const shown = (seconds: number) => clock.timeCode(toLocalTime(seconds, shownZero()));
  const press = (element: Element, down: boolean) => element.setAttribute('aria-pressed', String(down));
  const write = (element: Element, text: string) => { if (element.textContent !== text) element.textContent = text; };

  /** The registers are kept in this browser, one set for each take. */
  function readRegisters(): void {
    const take = store.take();
    const wantedKey = `au-registers:${take.project}/${take.title}`;
    if (wantedKey === registersKey) return;
    registersKey = wantedKey;
    let saved: unknown = [];
    try { saved = JSON.parse(localStorage.getItem(wantedKey) ?? '[]'); } catch { /* no storage, or spoiled: start empty */ }
    registers = emptyRegisters().map((_empty, position) => {
      const value: unknown = Array.isArray(saved) ? saved[position] : null;
      return typeof value === 'number' ? value : null;
    });
  }

  /** Registers count from 1. An empty register takes the time; a full one is gone to, unless it is to be written over. */
  function useRegister(register: number, keep: boolean): void {
    const held = recallRegister(registers, register);
    if (keep || held === null) {
      registers = storeRegister(registers, register, clock.time);
      try { localStorage.setItem(registersKey, JSON.stringify(registers)); } catch { /* kept until the page closes */ }
      storing = false;
    } else clock.locate(held);
  }

  function disarmAbort(): void {
    clearTimeout(abortTimer);
    abortTimer = undefined;
    write(button('abort'), 'ABORT');
    press(button('abort'), false);
  }

  function drawTime(): void {
    write(part('time'), shown(clock.time));
    const cue = [...store.take().markers].sort((first, second) => first.time - second.time)
      .filter((marker) => marker.time <= clock.time + 0.02).pop();
    write(part('cue'), cue?.label ?? '');
    press(button('run'), clock.running);
    press(button('stop'), !clock.running);
  }

  function draw(): void {
    const take = store.take();
    if (take.frameRate !== takeRate) {
      takeRate = take.frameRate;
      if (takeRate > 0) clock.frameRate = takeRate;
    }
    readRegisters();
    drawTime();
    const locked = clock.source === 'sprockets';
    part('lock').dataset.on = String(locked);
    part('clock-source').dataset.on = 'true';
    write(part('clock-source'), locked ? 'SPROCKETS' : 'PAGE CLOCK');
    sources.forEach((source, position) => {
      const lamp = sourceLamps[position];
      lamp.dataset.on = String(source.online);
      lamp.title = `${source.name}: ${source.online ? 'online' : 'offline'}`;
    });
    press(button('record'), player.recording);
    machine.look();
    button('abort').disabled = !store.passOpen;
    if (!store.passOpen && abortTimer !== undefined) disarmAbort();
    button('undo').disabled = button('redo').disabled = store.passOpen;
    press(button('store-register'), storing);
    registerButtons.forEach((element, position) => {
      const held = registers[position];
      element.dataset.held = String(held !== null);
      element.title = held === null ? `Register ${position + 1}: empty, press to keep this time` : `Register ${position + 1}: ${shown(held)}`;
    });
    press(button('local-zero'), localZero);
    rateButtons.forEach((element) => press(element, Number(element.dataset.rate) === clock.frameRate));
    press(button('notes'), noteListening());
    press(button('full-screen'), !!host.ownerDocument.fullscreenElement);
  }

  function run(): void {
    player.run();
    if (!clock.running) clock.play();
  }
  function stop(): void {
    player.halt();
    if (clock.running) clock.stop();
  }
  function locate(): void {
    const seconds = parseTimeCode(locateField.value, clock.frameRate);
    locateField.setAttribute('aria-invalid', String(seconds === null));
    if (seconds === null) return;
    clock.locate(fromLocalTime(seconds, shownZero()));
    locateField.value = '';
    locateField.blur();
  }
  function history(direction: 'undo' | 'redo'): void {
    if (store.passOpen) return;
    const label = direction === 'undo' ? store.undo() : store.redo();
    if (label !== null) button(direction).title = `Last ${direction}: ${label}`;
  }
  function goToMarker(direction: 1 | -1): void {
    const marker = neighbourMarker(store.take().markers, clock.time, direction, clock.running);
    if (marker) clock.locate(marker.time);
  }

  const actions: Record<string, (element: HTMLElement, shift: boolean) => void> = {
    record: () => { player.recording = !player.recording; },
    run,
    stop,
    abort: () => {
      if (abortTimer !== undefined) { disarmAbort(); player.abort(); return; }
      write(button('abort'), 'ABORT?');
      press(button('abort'), true);
      abortTimer = setTimeout(disarmAbort, abortWaitMilliseconds);
    },
    locate,
    'previous-cue': () => goToMarker(-1),
    'next-cue': () => goToMarker(1),
    'add-cue': () => {
      const time = clock.time;
      const markers = store.take().markers;
      let number = markers.length + 1;
      while (markers.some((marker) => marker.label === `CUE ${number}`)) number += 1;
      const marker = { time, label: `CUE ${number}` };
      // An edit would end the pass being written.
      if (store.passOpen) store.addMarker(marker);
      else store.edit('ADD CUE', (_tracks, take) => {
        take.markers.push(marker);
        take.markers.sort((first, second) => first.time - second.time);
      });
    },
    register: (element, shift) => useRegister(Number(element.dataset.register), storing || shift),
    'store-register': () => { storing = !storing; },
    'grab-zero': () => { zero = clock.time; localZero = true; },
    'local-zero': () => { localZero = !localZero; },
    rate: (element) => {
      const rate = Number(element.dataset.rate);
      clock.frameRate = rate;
      takeRate = rate;
      if (store.take().frameRate !== rate && !store.passOpen) store.edit('FRAME RATE', (_tracks, take) => { take.frameRate = rate; });
      else takeRate = store.take().frameRate;
    },
    'full-screen': () => {
      const page = host.ownerDocument;
      // A browser that refuses (a frame that may not) leaves the key as it is, with the reason on it.
      void (page.fullscreenElement ? page.exitFullscreen() : page.documentElement.requestFullscreen())
        .catch(() => { button('full-screen').title = 'This window may not fill the screen: use POP OUT first'; });
    },
    undo: () => history('undo'),
    redo: () => history('redo'),
    'time-code': () => void openMidi('time-code'),
    'machine-control': () => void openMidi('machine-control'),
    notes: () => {
      // The answer is the name of the audio heard, or the fault: it goes on the key's tooltip.
      void setNoteListening(!noteListening()).then(heardNotes);
      void listFeeds();
    }
  };

  /* The list beside NOTES picks the audio that the finder hears: the master output unless another flow is picked. It is
     filled and shown at the first press of NOTES, not at the start. */
  const feeds = host.querySelector<HTMLSelectElement>('.au-notes-feed')!;
  const heardNotes = (heard: string): void => {
    button('notes').title = heard ? `Listen for notes: ${heard}` : 'Listen for notes in the audio';
    draw();
  };
  const listFeeds = async (): Promise<void> => {
    let flows: { id: string; label?: string }[] = [];
    try {
      const answer = await fetch(`${context.tap}/api/racks/flows`, { cache: 'no-store', signal: AbortSignal.timeout(4000) });
      if (answer.ok) flows = ((await answer.json()) as { flows?: { id: string; label?: string }[] }).flows ?? [];
    } catch { /* no Audio Tap: the list holds the master output and the kept choice */ }
    const chosen = noteFeed();
    const names = new Map<string, string>([[MASTER_FLOW, 'MASTER OUTPUT'], ...flows.filter((flow) => flow.id !== MASTER_FLOW).map((flow) => [flow.id, flow.label || flow.id] as [string, string])]);
    if (!names.has(chosen)) names.set(chosen, chosen);
    feeds.replaceChildren(...[...names].map(([id, name]) => new Option(name, id)));
    feeds.value = chosen;
    feeds.hidden = false;
  };
  feeds.addEventListener('change', () => void setNoteFeed(feeds.value).then((heard) => { if (noteListening() || heard) heardNotes(heard); }));

  /* The MTC OUT and MMC keys ask the browser for a MIDI (Musical Instrument Digital Interface) connection, then the
     list picks the output for both. No output is picked by itself. The list has a class of its own: with the class of
     the time screen it was taken for that screen, and painted over as one. MTC OUT sends the time code (mtc.ts). MMC (MIDI
     Machine Control, mmc.ts) sends stop, play, record and locate to that output and obeys them from every MIDI input. */
  const outputs = host.querySelector<HTMLSelectElement>('.au-midi-output')!;
  let midi: MIDIAccess | undefined;
  let stopTimeCode: (() => void) | undefined;
  let timeCodeOn = false;
  let machineOn = false;
  const pickedOutput = (): MIDIOutput | undefined => midi?.outputs.get(outputs.value);
  const machine = machineControl({
    clock, run, stop,
    recording: () => player.recording,
    setRecording: (on) => { player.recording = on; }
  }, () => (machineOn ? pickedOutput() : undefined));
  const heard = (event: MIDIMessageEvent): void => { if (machineOn && event.data && machine.obey(event.data)) draw(); };
  const listOutputs = (): void => {
    const chosen = outputs.value;
    outputs.replaceChildren(new Option('PICK A MIDI OUTPUT', ''), ...[...(midi?.outputs.values() ?? [])].map((port) => new Option(port.name ?? port.id, port.id)));
    outputs.value = chosen;
    if (outputs.value !== chosen) { outputs.value = ''; pickOutput(); }
    // Each input, also one that is plugged in later, is listened to; `heard` obeys only while MMC is on.
    for (const port of midi?.inputs.values() ?? []) port.onmidimessage = heard;
  };
  const pickOutput = (): void => {
    stopTimeCode?.();
    const port = pickedOutput();
    stopTimeCode = timeCodeOn && port ? generateTimeCode(clock, port) : undefined;
    press(button('time-code'), timeCodeOn && !!port);
    press(button('machine-control'), machineOn);
    outputs.hidden = !timeCodeOn && !machineOn;
  };
  outputs.addEventListener('change', pickOutput);
  /** Turns MTC OUT or MMC on or off. The first one that goes on asks the browser for MIDI. */
  const openMidi = async (key: 'time-code' | 'machine-control'): Promise<void> => {
    const on = key === 'time-code' ? !timeCodeOn : !machineOn;
    if (on && !midi) {
      try {
        midi = await navigator.requestMIDIAccess({ sysex: true });
      } catch {
        button(key).title = 'This browser gave no MIDI: allow it for this page';
        return;
      }
      midi.onstatechange = listOutputs;
    }
    if (key === 'time-code') timeCodeOn = on; else machineOn = on;
    listOutputs();
    pickOutput();
  };

  const clicked = (event: MouseEvent) => {
    const element = (event.target as Element).closest<HTMLButtonElement>('button[data-action]');
    if (!element || element.disabled) return;
    actions[element.dataset.action!]?.(element, event.shiftKey);
    draw();
  };
  /** A mouse press leaves the focus where it was, so the space bar stays with the transport. */
  const pointerPressed = (event: MouseEvent) => { if ((event.target as Element).closest('button')) event.preventDefault(); };
  const fieldKey = (event: KeyboardEvent) => { if (event.key === 'Enter') { locate(); draw(); } };

  const shortcut = (event: KeyboardEvent) => {
    if (event.defaultPrevented || event.altKey) return;
    const target = event.target instanceof Element ? event.target : null;
    if (target?.closest('input, textarea, select, dialog, [contenteditable]:not([contenteditable="false"])')) return;
    const command = event.ctrlKey || event.metaKey;
    const letter = event.key.toLowerCase();
    if (command && (letter === 'z' || letter === 'y')) history(letter === 'y' || event.shiftKey ? 'redo' : 'undo');
    else if (!command && !event.shiftKey && event.code === 'Space') {
      // A key reached with the keyboard keeps its own space bar press.
      if (target?.matches('button:focus-visible')) return;
      if (!event.repeat) (clock.running ? stop : run)();
    } else return;
    event.preventDefault();
    draw();
  };

  host.addEventListener('click', clicked);
  host.addEventListener('mousedown', pointerPressed);
  locateField.addEventListener('keydown', fieldKey);
  document.addEventListener('keydown', shortcut);
  const stopClock = clock.subscribe(drawTime);
  const stopStore = store.subscribe(draw);
  const stopPlayer = player.subscribe(draw);
  const lampTimer = setInterval(draw, lampRefreshMilliseconds); // the sources do not say when they go on or off line
  draw();

  return () => {
    stopTimeCode?.();
    machine.stop();
    for (const port of midi?.inputs.values() ?? []) port.onmidimessage = null;
    stopClock();
    stopStore();
    stopPlayer();
    clearInterval(lampTimer);
    clearTimeout(abortTimer);
    host.removeEventListener('click', clicked);
    host.removeEventListener('mousedown', pointerPressed);
    document.removeEventListener('keydown', shortcut);
    host.replaceChildren();
  };
}

export const transportPanel: Panel = { id: 'transport', title: 'TRANSPORT', model: 'M5220', mount };
