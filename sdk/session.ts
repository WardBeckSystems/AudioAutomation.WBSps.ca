/*! Copyright (c) 2016 Tony Kuzub, contributor and maintainer (i@like.audio). Licensed under the Apache License, Version 2.0 (http://www.apache.org/licenses/LICENSE-2.0). Ward-Beck Systems is a trademark (Ward-Beck.com - Ward-Beck.ca). */
/** A store, a clock and a player wired to their sources, as web/main.ts wires them, without any face. */
import { createClock } from '../web/clock.ts';
import type { ClockEnvironment } from '../web/clock.ts';
import { createPlayer } from '../web/player.ts';
import { createStore } from '../web/store.ts';
import type { PassStore } from '../web/store.ts';
import type { Clock, Player, Source } from '../web/model.ts';

export interface SessionOptions {
  /** What is recorded and played back to. */
  sources: readonly Source[];
  /** The address of the Audio Tap, for its SPROCKETS time code. Without one the clock runs by itself. */
  tap?: string;
  /** What the clock needs from the machine; a test gives its own. */
  environment?: ClockEnvironment;
  /** A clock of your own, such as createChaseClock(); then `tap` and `environment` are not used. */
  clock?: Clock;
}

export interface Session {
  store: PassStore;
  clock: Clock;
  player: Player;
  /** Begins listening to every source. */
  start(): void;
  /** Keeps an open pass, lets every held key go and stops all timers. */
  close(): void;
}

/** The clock of a program with no Audio Tap: it asks nothing of any server. */
const aloneEnvironment: ClockEnvironment = {
  fetch: () => Promise.reject(new Error('no Audio Tap')),
  now: () => performance.now() / 1000,
  every: (milliseconds, task) => {
    const timer = setInterval(task, milliseconds);
    return () => clearInterval(timer);
  }
};

export function createSession({ sources, tap, environment, clock: given }: SessionOptions): Session {
  const store = createStore();
  const clock = given ?? createClock(tap ?? '', environment ?? (tap ? undefined : aloneEnvironment));
  const player = createPlayer(store, clock, sources);
  return {
    store,
    clock,
    player,
    start() { for (const source of sources) source.start((change) => player.incoming(change)); },
    close() {
      player.halt();
      for (const source of sources) source.stop();
      store.flush();
      (clock as { dispose?(): void }).dispose?.();
    }
  };
}
