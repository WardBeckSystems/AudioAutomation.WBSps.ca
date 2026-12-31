/*! Copyright (c) 2016 Tony Kuzub, contributor and maintainer (i@like.audio). Licensed under the Apache License, Version 2.0 (http://www.apache.org/licenses/LICENSE-2.0). Ward-Beck Systems is a trademark (Ward-Beck.com - Ward-Beck.ca). */
/**
 * Runs a task again and again, also while the page is hidden. Chrome runs the timers of a hidden page once a second, and
 * once a minute after five minutes: the take then stood still between two beats and the strips lost their WRITING mark.
 * The timers of a worker are not slowed. Where there is no worker (Node.js, a page that refuses it) the page's own
 * timer does the work.
 */
import type { Order } from './ticker-worker';

interface Beat { milliseconds: number; task: () => void; timer?: ReturnType<typeof setInterval> }

const beats = new Map<number, Beat>();
let lastNumber = 0;
let worker: Worker | null = null;
/** True when the page has to use its own timers. */
let alone = typeof Worker === 'undefined';

const order = (message: Order): void => worker?.postMessage(message);
const useOwnTimer = (beat: Beat): void => { beat.timer = setInterval(beat.task, beat.milliseconds); };

function startWorker(): void {
  try {
    worker = new Worker(new URL('./ticker-worker.ts', import.meta.url), { type: 'module' });
  } catch {
    alone = true;
    return;
  }
  worker.onmessage = ({ data: number }: MessageEvent<number>) => {
    try { beats.get(number)?.task(); } finally { order({ done: number }); }
  };
  worker.onerror = () => {
    worker?.terminate();
    worker = null;
    alone = true;
    beats.forEach(useOwnTimer);
  };
}

/** Runs `task` every so many milliseconds; gives the way to stop. */
export function every(milliseconds: number, task: () => void): () => void {
  const number = ++lastNumber;
  const beat: Beat = { milliseconds, task };
  beats.set(number, beat);
  if (!alone && !worker) startWorker();
  if (alone) useOwnTimer(beat);
  else order({ start: number, milliseconds });
  return () => {
    beats.delete(number);
    clearInterval(beat.timer);
    order({ stop: number });
  };
}
