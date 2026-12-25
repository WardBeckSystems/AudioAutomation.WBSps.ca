/*! Copyright (c) 2016 Tony Kuzub, contributor and maintainer (i@like.audio). Licensed under the Apache License, Version 2.0 (http://www.apache.org/licenses/LICENSE-2.0). Ward-Beck Systems is a trademark (Ward-Beck.com - Ward-Beck.ca). */
/**
 * A clock that chases time code from anywhere. Feed it times (seconds, or time code text) or MIDI (Musical Instrument
 * Digital Interface) Time Code bytes, MTC (MIDI Time Code). Between two feeds it runs by itself. When the feeds end it
 * stops.
 *
 * Time never goes back by itself: a small step back holds the time until the source catches up. A large step back is
 * a locate and is followed.
 */
import { DROP_FRAME_RATE, formatTimeCode, parseTimeCode } from '../web/clock.ts';
import type { Clock } from '../web/model.ts';

export interface ChaseClock extends Clock {
  /** The time code now, from outside: seconds, or hours:minutes:seconds:frames. False when the text is no time code. */
  feed(time: number | string): boolean;
  /** One MIDI message as it came in. Gives true when it was part of MIDI Time Code. */
  midi(data: ArrayLike<number>): boolean;
  /** Stops the ticks. */
  dispose(): void;
}

export interface ChaseOptions {
  frameRate?: number;
  /** How long without a feed before the clock stops, in seconds. */
  dropoutSeconds?: number;
  /** A steady time in seconds; a test gives its own. */
  now?: () => number;
  /** Runs a task again and again and gives the way to stop; a test gives its own. */
  every?: (milliseconds: number, task: () => void) => () => void;
}

const TICK_MILLISECONDS = 20;
/** A step back smaller than this is unevenness of the source, not a locate. In seconds. */
const TOLERANCE_SECONDS = 0.25;
/** The frame rate of each rate code of MIDI Time Code. */
const RATE_OF_CODE = [24, 25, DROP_FRAME_RATE, 30];

const browserEvery = (milliseconds: number, task: () => void): (() => void) => {
  const timer = setInterval(task, milliseconds);
  return () => clearInterval(timer);
};

export function createChaseClock(options: ChaseOptions = {}): ChaseClock {
  const { dropoutSeconds = 0.5, now = () => performance.now() / 1000, every = browserEvery } = options;
  const listeners = new Set<() => void>();
  let frameRate = options.frameRate ?? 30;
  let running = false;
  /** While running, the time is anchorTime + (now - anchorAt). */
  let anchorTime = 0;
  let anchorAt = 0;
  let floor = 0;
  /** When the last feed came; null while the clock runs by hand (play) or stands. */
  let fedAt: number | null = null;
  /** The quarter frame pieces of the message group now coming in. */
  let pieces: number[] = [];

  const current = (): number => {
    if (running) floor = Math.max(floor, anchorTime + now() - anchorAt);
    return floor;
  };
  const tell = (): void => listeners.forEach((listener) => listener());
  const place = (seconds: number): void => {
    floor = anchorTime = Math.max(0, seconds);
    anchorAt = now();
  };

  const feed = (time: number | string): boolean => {
    const seconds = typeof time === 'string' ? parseTimeCode(time, frameRate) : time;
    if (seconds === null || !Number.isFinite(seconds)) return false;
    const behind = current() - seconds;
    fedAt = now();
    if (!running || behind > TOLERANCE_SECONDS) place(seconds);
    else {
      anchorTime = seconds;
      anchorAt = fedAt;
    }
    running = true;
    tell();
    return true;
  };

  /** Hours, minutes, seconds and frames of a message, fed in with the frames that passed while it was sent. */
  const takeIn = (hours: number, minutes: number, seconds: number, frames: number, framesLate: number): void => {
    const text = [hours & 0x1f, minutes, seconds, frames].map((part) => String(part).padStart(2, '0')).join(':');
    frameRate = RATE_OF_CODE[(hours >> 5) & 3]!;
    const at = parseTimeCode(text, frameRate);
    if (at !== null) feed(at + framesLate / frameRate);
  };

  const midi = (data: ArrayLike<number>): boolean => {
    if (data[0] === 0xf1) {
      const piece = data[1]! >> 4;
      /* Only a whole group in forward order counts. */
      if (piece !== pieces.length) pieces = [];
      if (piece === pieces.length) pieces.push(data[1]! & 0x0f);
      if (pieces.length === 8) {
        const [frames, seconds, minutes, hours] = [0, 2, 4, 6].map((low) => pieces[low]! | (pieces[low + 1]! << 4));
        /* The group names its first frame; the last piece arrives one and three quarter frames later. */
        takeIn(hours!, minutes!, seconds!, frames!, 1.75);
        pieces = [];
      }
      return true;
    }
    if (data.length === 10 && data[0] === 0xf0 && data[1] === 0x7f && data[3] === 0x01 && data[4] === 0x01) {
      /* A full frame places the clock and does not start it. */
      const text = [data[5]! & 0x1f, data[6]!, data[7]!, data[8]!].map((part) => String(part).padStart(2, '0')).join(':');
      frameRate = RATE_OF_CODE[(data[5]! >> 5) & 3]!;
      const at = parseTimeCode(text, frameRate);
      if (at !== null) {
        running = false;
        fedAt = null;
        pieces = [];
        place(at);
        tell();
      }
      return true;
    }
    return false;
  };

  const stopTicks = every(TICK_MILLISECONDS, () => {
    if (!running) return;
    if (fedAt !== null && now() - fedAt > dropoutSeconds) {
      current();
      running = false;
      fedAt = null;
    }
    tell();
  });

  return {
    feed,
    midi,
    get time() { return current(); },
    get running() { return running; },
    get source() { return fedAt === null ? 'page' : 'external'; },
    get frameRate() { return frameRate; },
    set frameRate(rate: number) {
      if (rate > 0) frameRate = rate;
      tell();
    },
    play() {
      if (running) return;
      place(floor);
      running = true;
      tell();
    },
    stop() {
      if (!running) return;
      current();
      running = false;
      fedAt = null;
      tell();
    },
    locate(seconds: number) {
      if (!Number.isFinite(seconds)) return;
      place(seconds);
      tell();
    },
    timeCode: (seconds: number) => formatTimeCode(seconds, frameRate),
    subscribe(listener) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    dispose() {
      stopTicks();
      listeners.clear();
    }
  };
}
