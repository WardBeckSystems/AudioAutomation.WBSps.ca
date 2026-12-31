/*! Copyright (c) 2016 Tony Kuzub, contributor and maintainer (i@like.audio). Licensed under the Apache License, Version 2.0 (http://www.apache.org/licenses/LICENSE-2.0). Ward-Beck Systems is a trademark (Ward-Beck.com - Ward-Beck.ca). */
/**
 * MIDI (Musical Instrument Digital Interface) Time Code (MTC) out of the take clock, so that other machines
 * follow this editor. It goes only to the MIDI output that the user picks: nothing is sent before that.
 *
 * While time runs: quarter frame messages, sent a little ahead with their times. At a start, a stop and a locate: one
 * full frame message.
 */
import type { Clock } from './model';

/** The part of a MIDI output that is used. */
export interface MidiSink { send(data: number[], timestamp?: number): void }

/** How far ahead quarter frames are handed to the MIDI output. */
const AHEAD_SECONDS = 0.1;
/** A difference this large between the clock and what was sent is a locate. */
const LOCATE_SECONDS = 0.3;

/** The rate code of MIDI Time Code. 29.97 non-drop has none of its own and goes as 30. */
export const rateCode = (frameRate: number): number => (frameRate === 24 ? 0 : frameRate === 25 ? 1 : frameRate === 29.97 ? 2 : 3);
const actualRate = (frameRate: number): number => (frameRate === 29.97 || (frameRate > 29.9 && frameRate < 30) ? 30000 / 1001 : frameRate);

/** Hours, minutes, seconds and frames from the clock's time code text. */
export const parts = (timeCode: string): number[] => timeCode.replace('-', '').split(/[:;]/).map(Number);

export function fullFrame(timeCode: string, frameRate: number): number[] {
  const [hours, minutes, seconds, frames] = parts(timeCode);
  return [0xf0, 0x7f, 0x7f, 0x01, 0x01, (rateCode(frameRate) << 5) | hours!, minutes!, seconds!, frames!, 0xf7];
}

/** Piece 0 to 7 of the eight quarter frame messages that carry one time code. */
export function quarterFrame(piece: number, timeCode: string, frameRate: number): number[] {
  const [hours, minutes, seconds, frames] = parts(timeCode);
  const values = [frames!, seconds!, minutes!, hours!];
  const value = values[piece >> 1]!;
  let half = piece & 1 ? value >> 4 : value & 0x0f;
  if (piece === 7) half = (half & 1) | (rateCode(frameRate) << 1);
  return [0xf1, (piece << 4) | half];
}

/** Sends the clock's time to the output until the returned stop is called. */
export function generateTimeCode(clock: Clock, output: MidiSink, now: () => number = () => performance.now()): () => void {
  /** The next quarter frame to send, counted from second 0 (null: time is not running). */
  let next: number | null = null;
  const tick = (): void => {
    const time = clock.time;
    const rate = actualRate(clock.frameRate);
    const perSecond = 4 * rate;
    if (!clock.running) {
      next = null;
      output.send(fullFrame(clock.timeCode(time), clock.frameRate));
      return;
    }
    if (next === null || next / perSecond - time > LOCATE_SECONDS || time - next / perSecond > LOCATE_SECONDS) {
      output.send(fullFrame(clock.timeCode(time), clock.frameRate));
      next = Math.ceil((time * perSecond) / 8) * 8;
    }
    for (; next / perSecond <= time + AHEAD_SECONDS; next++) {
      /* The eight pieces of a group all say the time of its first frame. */
      const start = ((next - (next % 8)) / 4) / rate;
      output.send(quarterFrame(next % 8, clock.timeCode(start), clock.frameRate), now() + Math.max(0, next / perSecond - time) * 1000);
    }
  };
  tick();
  return clock.subscribe(tick);
}
