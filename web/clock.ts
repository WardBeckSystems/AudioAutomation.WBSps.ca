/*! Copyright (c) 2016 Tony Kuzub, contributor and maintainer (i@like.audio). Licensed under the Apache License, Version 2.0 (http://www.apache.org/licenses/LICENSE-2.0). Ward-Beck Systems is a trademark (Ward-Beck.com - Ward-Beck.ca). */
/**
 * The clock of AudioAutomation. Take time comes from the SPROCKETS time code of the Audio Tap while SPROCKETS is
 * locked and rolling, and from the page's own clock at all other times. SPROCKETS only sets the pace and the place of
 * the take time: play, stop and locate belong to this page and are never sent to the Tap.
 *
 * Time never goes back by itself. A small step back of the source holds the time until the source catches up. A large
 * one is not followed: the take time runs on, and the step is kept in `discontinuity` and written to the console.
 *
 * Also here, as plain functions: time code text, the eight time registers and local zero.
 */
import type { Clock } from './model';

/** 29.97 frames a second, counted with drop frame. */
export const DROP_FRAME_RATE = 29.97;
/** 29.97 frames a second without drop frame: the exact rate, so that a saved take tells the two apart. */
export const NON_DROP_FRAME_RATE = 30000 / 1001;
export const FRAME_RATES: readonly { rate: number; label: string }[] = [
  { rate: 24, label: '24' },
  { rate: 25, label: '25' },
  { rate: DROP_FRAME_RATE, label: '29.97 DROP' },
  { rate: NON_DROP_FRAME_RATE, label: '29.97' },
  { rate: 30, label: '30' }
];

// ── time code ────────────────────────────────────────────────────────────────────────────────────────────────────────

/** Frame labels in ten minutes and in one dropped minute of drop frame. */
const TEN_MINUTE_FRAMES = 17982;
const DROPPED_MINUTE_FRAMES = 1798;

const framesPerSecond = (frameRate: number): number => frameRate === 24 || frameRate === 25 ? frameRate : 30;
const actualRate = (frameRate: number): number => frameRate === DROP_FRAME_RATE ? NON_DROP_FRAME_RATE : frameRate;
const twoDigits = (value: number): string => String(value).padStart(2, '0');

/** Gives hours:minutes:seconds:frames of a time (drop frame: `;` before the frames; before zero: a leading `-`). */
export function formatTimeCode(seconds: number, frameRate: number): string {
  const perSecond = framesPerSecond(frameRate);
  // The small addition keeps a time made from a frame number inside that frame.
  let frameCount = Math.floor(Math.abs(seconds) * actualRate(frameRate) + 1e-6);
  const sign = seconds < 0 && frameCount > 0 ? '-' : '';
  const drop = frameRate === DROP_FRAME_RATE;
  if (drop) {
    const tenMinuteBlocks = Math.floor(frameCount / TEN_MINUTE_FRAMES);
    const framesIntoBlock = frameCount % TEN_MINUTE_FRAMES;
    frameCount += 18 * tenMinuteBlocks + (framesIntoBlock < 2 ? 0 : 2 * Math.floor((framesIntoBlock - 2) / DROPPED_MINUTE_FRAMES));
  }
  const wholeSeconds = Math.floor(frameCount / perSecond);
  const hours = Math.floor(wholeSeconds / 3600) % 24;
  const minutes = Math.floor(wholeSeconds / 60) % 60;
  return `${sign}${twoDigits(hours)}:${twoDigits(minutes)}:${twoDigits(wholeSeconds % 60)}${drop ? ';' : ':'}${twoDigits(frameCount % perSecond)}`;
}

/**
 * Reads hours:minutes:seconds or hours:minutes:seconds:frames (with `:`, `;`, `.` or `,` between) and gives the
 * seconds at the start of that frame. Gives null for text that is not a time code, also for a frame that drop frame skips.
 */
export function parseTimeCode(text: string, frameRate: number): number | null {
  const found = /^(-?)(\d{1,2})[:;.,](\d{1,2})[:;.,](\d{1,2})(?:[:;.,](\d{1,2}))?$/.exec(text.trim());
  if (!found) return null;
  const [hours, minutes, seconds] = [Number(found[2]), Number(found[3]), Number(found[4])];
  const perSecond = framesPerSecond(frameRate);
  let frames = Number(found[5] ?? 0);
  if (hours > 23 || minutes > 59 || seconds > 59 || frames >= perSecond) return null;
  const totalMinutes = 60 * hours + minutes;
  let skipped = 0;
  if (frameRate === DROP_FRAME_RATE) {
    if (seconds === 0 && frames < 2 && minutes % 10 !== 0) {
      if (found[5] !== undefined) return null;
      frames = 2;
    }
    skipped = 2 * (totalMinutes - Math.floor(totalMinutes / 10));
  }
  const total = ((totalMinutes * 60 + seconds) * perSecond + frames - skipped) / actualRate(frameRate);
  return found[1] && total ? -total : total;
}

// ── time registers and local zero ────────────────────────────────────────────────────────────────────────────────────

export const REGISTER_COUNT = 8;
/** Eight take times; null: nothing stored. Register 1 is the first. */
export type TimeRegisters = readonly (number | null)[];

export const emptyRegisters = (): TimeRegisters => Array<number | null>(REGISTER_COUNT).fill(null);

/** Gives new registers with `seconds` (or null, to clear) in register `register` (1 to 8). A wrong number changes nothing. */
export function storeRegister(registers: TimeRegisters, register: number, seconds: number | null): TimeRegisters {
  return registers.map((held, position) => position === register - 1 ? seconds : held);
}

/** Gives the time in register `register` (1 to 8), or null. */
export const recallRegister = (registers: TimeRegisters, register: number): number | null => registers[register - 1] ?? null;

/** The time to show when local zero is at take time `zero` (null: local zero is off). */
export const toLocalTime = (seconds: number, zero: number | null): number => seconds - (zero ?? 0);
/** The take time of a shown time: the way back from toLocalTime. */
export const fromLocalTime = (local: number, zero: number | null): number => local + (zero ?? 0);

// ── the clock ────────────────────────────────────────────────────────────────────────────────────────────────────────

const SAMPLE_RATE = 48000;
const DAY_SECONDS = 86400;
/** Time between two looks at SPROCKETS, and between two ticks, in milliseconds. */
const POLL_MILLISECONDS = 200;
const TICK_MILLISECONDS = 40;
const REQUEST_LIMIT_MILLISECONDS = 1000;
/** How long the time code stays the source without an answer, in seconds. */
const FLYWHEEL_SECONDS = 2;
/** A larger difference than this is a discontinuity; a smaller one is the unevenness of the network. In seconds. */
const TOLERANCE_SECONDS = 0.25;

/** A step of the SPROCKETS time code. `seconds` is its size: below zero, it was not followed. */
export interface Discontinuity { at: number; seconds: number; timeCode: string }

export interface SprocketsClock extends Clock {
  /** The last step of the time code since play or locate, or null. */
  readonly discontinuity: Discontinuity | null;
  /** Stops the polls and the ticks. */
  dispose(): void;
}

/** What the clock needs from the browser; a test gives its own. */
export interface ClockEnvironment {
  fetch: (address: string, options?: RequestInit) => Promise<{ ok: boolean; json(): Promise<unknown> }>;
  /** A steady time in seconds. */
  now: () => number;
  /** Runs `task` again and again; gives the way to stop. */
  every: (milliseconds: number, task: () => void) => () => void;
  /** The time of day in seconds since 1970; left out: the clock of this machine. */
  wall?: () => number;
}

const browser: ClockEnvironment = {
  fetch: (address, options) => fetch(address, options),
  now: () => performance.now() / 1000,
  every: (milliseconds, task) => {
    const timer = setInterval(task, milliseconds);
    return () => clearInterval(timer);
  }
};

export function createClock(tap: string, environment: ClockEnvironment = browser): SprocketsClock {
  const listeners = new Set<() => void>();
  let frameRate = DROP_FRAME_RATE;
  let running = false;
  /** While running, take time = anchorTime + (now - anchorAt). This is the flywheel. */
  let anchorTime = 0;
  let anchorAt = 0;
  /** The highest time given out since play or locate: the clock never gives less. While stopped, it is the time. */
  let floor = 0;
  /** Time of day of take second 0 by SPROCKETS, in seconds (null: not yet taken). */
  let origin: number | null = null;
  /** When SPROCKETS last answered that it is locked and rolling. */
  let heardAt = -Infinity;
  let discontinuity: Discontinuity | null = null;
  let shownSource: Clock['source'] = 'page';
  let asking = false;
  let disposed = false;

  const current = (): number => {
    if (running) floor = Math.max(floor, anchorTime + environment.now() - anchorAt);
    return floor;
  };
  const source = (): Clock['source'] => environment.now() - heardAt <= FLYWHEEL_SECONDS ? 'sprockets' : 'page';
  const tell = (): void => listeners.forEach((listener) => listener());
  /** Sets the time and drops what was known of the time code place. */
  const place = (seconds: number): void => {
    floor = anchorTime = seconds;
    anchorAt = environment.now();
    origin = null;
    discontinuity = null;
  };

  /** Takes one answer: the time of day of SPROCKETS in seconds. */
  const follow = (timeOfDay: number): void => {
    heardAt = environment.now();
    if (!running) return;
    const predicted = anchorTime + heardAt - anchorAt;
    if (origin === null) {
      // Joining: the take time goes on from where it is.
      origin = timeOfDay - predicted;
      return;
    }
    // The difference over the shortest way round the day, so that midnight is not a step.
    let difference = (timeOfDay - origin - predicted) % DAY_SECONDS;
    if (difference > DAY_SECONDS / 2) difference -= DAY_SECONDS;
    if (difference < -DAY_SECONDS / 2) difference += DAY_SECONDS;
    if (Math.abs(difference) > TOLERANCE_SECONDS) {
      discontinuity = { at: predicted, seconds: difference, timeCode: formatTimeCode(predicted, frameRate) };
      console.warn(`SPROCKETS time code stepped ${difference.toFixed(3)} seconds at ${discontinuity.timeCode}`);
      if (difference < 0) {
        origin = timeOfDay - predicted;
        return;
      }
    }
    anchorTime = predicted + difference;
    anchorAt = heardAt;
  };

  const poll = async (): Promise<void> => {
    if (asking) return;
    asking = true;
    try {
      const answer = await environment.fetch(`${tap}/api/sprockets`, { cache: 'no-store', signal: AbortSignal.timeout(REQUEST_LIMIT_MILLISECONDS) });
      if (!answer.ok || disposed) return;
      const status = await answer.json() as { sod?: unknown; lock?: unknown; state?: unknown };
      if (status.lock === true && status.state === 'roll' && typeof status.sod === 'number') follow(status.sod / SAMPLE_RATE);
      else {
        // SPROCKETS says it does not roll: the page's own clock takes over at once.
        heardAt = -Infinity;
        origin = null;
      }
    } catch {
      // A missed poll: the flywheel carries the time.
    } finally {
      asking = false;
    }
  };

  const tick = (): void => {
    const now = source();
    const changed = now !== shownSource;
    shownSource = now;
    if (running || changed) tell();
  };

  const stopPolls = environment.every(POLL_MILLISECONDS, () => void poll());
  const stopTicks = environment.every(TICK_MILLISECONDS, tick);
  void poll();

  /** See Clock.zeroTimeOfDay. SPROCKETS tells the time of day only: the date is the one nearest to this machine's clock. */
  const zeroTimeOfDay = (): number | null => {
    const byMachine = (environment.wall?.() ?? Date.now() / 1000) - current();
    if (source() !== 'sprockets') return byMachine;
    // Running, locked and rolling, but no answer yet since play or locate: wait for it.
    if (origin === null) return null;
    const ofDay = ((origin % DAY_SECONDS) + DAY_SECONDS) % DAY_SECONDS;
    return Math.round((byMachine - ofDay) / DAY_SECONDS) * DAY_SECONDS + ofDay;
  };

  return {
    get time() { return current(); },
    get zeroTimeOfDay() { return zeroTimeOfDay(); },
    get running() { return running; },
    get source() { return source(); },
    get discontinuity() { return discontinuity; },
    get frameRate() { return frameRate; },
    set frameRate(rate: number) {
      // A saved take may hold the rate rounded: take the nearest known one.
      const known = FRAME_RATES.find((choice) => Math.abs(choice.rate - rate) < 0.00001);
      if (!known) return;
      frameRate = known.rate;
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
      origin = null;
      tell();
    },
    locate(seconds: number) {
      if (!Number.isFinite(seconds)) return;
      place(Math.max(0, seconds));
      tell();
    },
    timeCode: (seconds: number) => formatTimeCode(seconds, frameRate),
    subscribe(listener) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    dispose() {
      disposed = true;
      stopPolls();
      stopTicks();
      listeners.clear();
    }
  };
}
