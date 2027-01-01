/*! Copyright (c) 2016 Tony Kuzub, contributor and maintainer (i@like.audio). Licensed under the Apache License, Version 2.0 (http://www.apache.org/licenses/LICENSE-2.0). Ward-Beck Systems is a trademark (Ward-Beck.com - Ward-Beck.ca). */
/**
 * MIDI (Musical Instrument Digital Interface) Machine Control (MMC), both ways (XTM (Ward-Beck XTM console) issue 350):
 * the transport of this editor tells other machines to stop, play, record and locate, and obeys the same commands
 * from them. Nothing is sent before the user picks a MIDI output, and nothing is obeyed before the user turns MMC on.
 *
 * The messages are universal real time system exclusive messages, to and from every device (device 127):
 *
 *   F0 7F 7F 06 01 F7                          STOP
 *   F0 7F 7F 06 02 F7                          PLAY (03, DEFERRED PLAY, is obeyed as PLAY)
 *   F0 7F 7F 06 06 F7                          RECORD STROBE: record from here
 *   F0 7F 7F 06 07 F7                          RECORD EXIT: go on without recording
 *   F0 7F 7F 06 44 06 01 … F7                  LOCATE: the five bytes are hours, minutes, seconds, frames and parts of
 *                                              a frame; the hours byte holds the frame rate as in MIDI Time Code
 */
import type { Clock } from './model';
import { parseTimeCode } from './clock.ts';
import { parts, rateCode, type MidiSink } from './mtc.ts';

const EVERY_DEVICE = 0x7f;
const MACHINE_CONTROL = 0x06;
const STOP = 0x01, PLAY = 0x02, DEFERRED_PLAY = 0x03, RECORD_STROBE = 0x06, RECORD_EXIT = 0x07, LOCATE = 0x44;
/** A step of the time larger than this, that is not time running, is a locate. */
const LOCATE_SECONDS = 0.3;

export type MachineCommand =
  | { kind: 'stop' | 'play' | 'record' | 'record-exit' }
  | { kind: 'locate'; timeCode: string };

const message = (...bytes: number[]): number[] => [0xf0, 0x7f, EVERY_DEVICE, MACHINE_CONTROL, ...bytes, 0xf7];
const two = (value: number): string => String(value).padStart(2, '0');

/** The message of a command. A locate takes the time code text of the clock and its frame rate. */
export function machineMessage(command: MachineCommand, frameRate: number): number[] {
  switch (command.kind) {
    case 'stop': return message(STOP);
    case 'play': return message(PLAY);
    case 'record': return message(RECORD_STROBE);
    case 'record-exit': return message(RECORD_EXIT);
    case 'locate': {
      const [hours, minutes, seconds, frames] = parts(command.timeCode);
      return message(LOCATE, 0x06, 0x01, (rateCode(frameRate) << 5) | hours!, minutes!, seconds!, frames!, 0);
    }
  }
}

/** The command in a MIDI message, or null when it is none of the five. Every device number is taken. */
export function readMachineMessage(data: ArrayLike<number>): MachineCommand | null {
  if (data.length < 6 || data[0] !== 0xf0 || data[1] !== 0x7f || data[3] !== MACHINE_CONTROL) return null;
  switch (data[4]) {
    case STOP: return { kind: 'stop' };
    case PLAY: case DEFERRED_PLAY: return { kind: 'play' };
    case RECORD_STROBE: return { kind: 'record' };
    case RECORD_EXIT: return { kind: 'record-exit' };
    case LOCATE:
      if (data.length < 13 || data[5] !== 0x06 || data[6] !== 0x01) return null;
      return { kind: 'locate', timeCode: `${two(data[7]! & 0x1f)}:${two(data[8]!)}:${two(data[9]!)}:${two(data[10]!)}` };
    default: return null;
  }
}

/** What the commands act on: the transport of the editor. */
export interface Machine {
  clock: Clock;
  recording: () => boolean;
  setRecording: (on: boolean) => void;
  run: () => void;
  stop: () => void;
}

/**
 * Sends what the transport does to `output`, until the returned `stop` is called. `look` compares the transport with
 * what was sent last: the clock calls it, and the caller calls it when RECORD changes. A command that `obey` carried
 * out is not sent back.
 */
export function machineControl(machine: Machine, output: () => MidiSink | undefined, now: () => number = () => performance.now()): { look(): void; obey(data: ArrayLike<number>): boolean; stop(): void } {
  const { clock } = machine;
  let running = clock.running;
  let recording = machine.recording();
  let time = clock.time;
  let lookedAt = now();
  const send = (command: MachineCommand): void => output()?.send(machineMessage(command, clock.frameRate));
  /** Takes the state as told already, with nothing sent. */
  const settle = (): void => {
    running = clock.running;
    recording = machine.recording();
    time = clock.time;
    lookedAt = now();
  };
  /** True while a command from outside is carried out: what it changes is not sent back. */
  let obeying = false;
  const look = (): void => {
    if (obeying) return;
    const at = now();
    // Time that ran since the last look is no locate, however long the page was held up.
    const ran = running && clock.running ? (at - lookedAt) / 1000 : 0;
    if (Math.abs(clock.time - time - ran) > LOCATE_SECONDS) send({ kind: 'locate', timeCode: clock.timeCode(clock.time) });
    if (clock.running !== running) send(clock.running ? { kind: machine.recording() ? 'record' : 'play' } : { kind: 'stop' });
    else if (clock.running && machine.recording() !== recording) send({ kind: machine.recording() ? 'record' : 'record-exit' });
    settle();
  };
  const obey = (data: ArrayLike<number>): boolean => {
    const command = readMachineMessage(data);
    if (!command) return false;
    const seconds = command.kind === 'locate' ? parseTimeCode(command.timeCode, clock.frameRate) : 0;
    if (seconds === null) return false;
    look();
    obeying = true;
    try {
      if (command.kind === 'stop') machine.stop();
      else if (command.kind === 'play') machine.run();
      else if (command.kind === 'record') { machine.setRecording(true); machine.run(); }
      else if (command.kind === 'record-exit') machine.setRecording(false);
      else clock.locate(seconds);
    } finally {
      obeying = false;
      settle();
    }
    return true;
  };
  const stopClock = clock.subscribe(look);
  return { look, obey, stop: stopClock };
}
