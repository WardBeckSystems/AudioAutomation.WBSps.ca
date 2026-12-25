/*! Copyright (c) 2016 Tony Kuzub, contributor and maintainer (i@like.audio). Licensed under the Apache License, Version 2.0 (http://www.apache.org/licenses/LICENSE-2.0). Ward-Beck Systems is a trademark (Ward-Beck.com - Ward-Beck.ca). */
/**
 * Do things at a time code. Each cue is a time and an action. An action runs when time runs forward over its time; a
 * locate past it runs nothing, and running over it again runs it again.
 */
import { parseTimeCode } from '../web/clock.ts';
import type { Clock } from '../web/model.ts';

export interface Cue {
  /** Seconds of the take, or time code text hours:minutes:seconds:frames. */
  at: number | string;
  label?: string;
  action: (cue: Cue) => void;
}

/** A larger step forward than this is a locate. In seconds. */
const LOCATE_SECONDS = 2;
/** So that a cue at the very place where time starts is run. */
const EDGE_SECONDS = 1e-6;

/** Runs the cues from the clock until the returned stop is called. A cue with no good time throws at once. */
export function runCues(clock: Clock, cues: readonly Cue[]): () => void {
  const list = cues.map((cue) => {
    const time = typeof cue.at === 'string' ? parseTimeCode(cue.at, clock.frameRate) : cue.at;
    if (time === null || !Number.isFinite(time)) throw new Error(`BAD CUE TIME ${cue.at}`);
    return { time, cue };
  }).sort((first, second) => first.time - second.time);
  let last = clock.time - EDGE_SECONDS;
  return clock.subscribe(() => {
    const time = clock.time;
    if (!clock.running || time < last || time - last > LOCATE_SECONDS) {
      last = time - EDGE_SECONDS;
      if (!clock.running) return;
    }
    const from = last;
    last = time;
    for (const each of list) if (each.time > from && each.time <= time) each.cue.action(each.cue);
  });
}
