/*! Copyright (c) 2016 Tony Kuzub, contributor and maintainer (i@like.audio). Licensed under the Apache License, Version 2.0 (http://www.apache.org/licenses/LICENSE-2.0). Ward-Beck Systems is a trademark (Ward-Beck.com - Ward-Beck.ca). */
/**
 * The loop: an IN point, an OUT point and a switch. While it is on and time runs, reaching OUT goes back to IN.
 */
import type { Clock } from './model';

export interface Loop {
  /** Seconds of the take; null while not set. */
  from: number | null;
  to: number | null;
  on: boolean;
  /** True when both points are set, OUT after IN. */
  readonly ready: boolean;
  setIn(time: number): void;
  setOut(time: number): void;
  stop(): void;
}

export function createLoop(clock: Clock): Loop {
  let last = clock.time;
  const loop: Loop = {
    from: null,
    to: null,
    on: false,
    get ready() { return loop.from !== null && loop.to !== null && loop.to > loop.from; },
    /* A point put past the other one drops the other: the two never cross. */
    setIn(time) { loop.from = time; if (loop.to !== null && loop.to <= time) loop.to = null; },
    setOut(time) { loop.to = time; if (loop.from === null || loop.from >= time) loop.from = 0; },
    stop: () => {}
  };
  loop.stop = clock.subscribe(() => {
    const before = last;
    last = clock.time;
    /* Only the crossing of OUT goes back: a locate past the loop by hand stays where it was put. */
    if (!loop.on || !loop.ready || !clock.running || before >= loop.to! || last < loop.to! || last - before > 1) return;
    last = loop.from!;
    clock.locate(loop.from!);
  });
  return loop;
}
