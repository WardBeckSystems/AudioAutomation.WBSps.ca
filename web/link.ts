/*! Copyright (c) 2016 Tony Kuzub, contributor and maintainer (i@like.audio). Licensed under the Apache License, Version 2.0 (http://www.apache.org/licenses/LICENSE-2.0). Ward-Beck Systems is a trademark (Ward-Beck.com - Ward-Beck.ca). */
/**
 * Two or more windows of the editor share one time code (user, 2026-12-25). The window in which RUN, STOP, RECORD,
 * LOCATE or an edit was last used leads. The others follow its clock and show its take; they neither drive the
 * controls nor record, so that nothing is played or written twice.
 */
import type { Clock, Player, Store, TakeFile } from './model';

/** The part of a BroadcastChannel that is used. */
export interface Wire {
  postMessage(message: unknown): void;
  onmessage: ((event: { data: unknown }) => void) | null;
}

type Message =
  | { type: 'hello' | 'lead' }
  | { type: 'clock'; time: number; running: boolean; frameRate: number; sent: number }
  | { type: 'take'; take: TakeFile };

export interface Link {
  /** The clock to hand to everything: using it makes this window lead. */
  clock: Clock;
  /** True in a window that has the lead. */
  readonly leading: boolean;
  /** Says nothing from now on; for a page that goes away while it follows. */
  leave(): void;
}

/** How often the leading window says the time while it runs. */
const SAY_MILLISECONDS = 200;
/** A follower that is off by more than this is put right. In seconds. */
const TOLERANCE_SECONDS = 0.1;
/** The take is sent when it has been still this long. */
const TAKE_QUIET_MILLISECONDS = 300;

export function linkWindows(inner: Clock, store: Store, wire: Wire, now: () => number = () => Date.now()) {
  let player: Player | undefined;
  let leading = false;
  let left = false;
  let waiting: ReturnType<typeof setTimeout> | undefined;
  const load = store.load.bind(store);

  const post = (message: Message): void => { if (!left) wire.postMessage(message); };
  const sayClock = (): void => {
    if (leading) post({ type: 'clock', time: inner.time, running: inner.running, frameRate: inner.frameRate, sent: now() });
  };
  const sayTake = (): void => {
    clearTimeout(waiting);
    /* Not while a pass is open: a long take is heavy to send, and it goes when the pass is closed. */
    if (leading) waiting = setTimeout(() => { if (leading && !store.passOpen) post({ type: 'take', take: store.take() }); }, TAKE_QUIET_MILLISECONDS);
  };
  const lead = (): void => {
    if (left) return;
    if (player) player.following = false;
    if (leading) return;
    leading = true;
    post({ type: 'lead' });
  };
  const follow = (): void => {
    leading = false;
    clearTimeout(waiting);
    if (!player) return;
    player.recording = false;
    player.following = true;
  };

  const clock: Clock = {
    get time() { return inner.time; },
    get running() { return inner.running; },
    get source() { return inner.source; },
    get zeroTimeOfDay() { return inner.zeroTimeOfDay; },
    get frameRate() { return inner.frameRate; },
    set frameRate(rate: number) { inner.frameRate = rate; },
    play() { lead(); inner.play(); sayClock(); },
    stop() { lead(); inner.stop(); sayClock(); },
    locate(seconds) { lead(); inner.locate(seconds); sayClock(); },
    timeCode: (seconds) => inner.timeCode(seconds),
    subscribe: (listener) => inner.subscribe(listener)
  };

  wire.onmessage = ({ data }) => {
    const message = data as Message;
    if (message.type === 'hello') {
      sayClock();
      sayTake();
    } else if (message.type === 'lead') follow();
    else if (message.type === 'take') {
      follow();
      load(message.take);
    } else if (message.type === 'clock') {
      follow();
      if (message.frameRate !== inner.frameRate) inner.frameRate = message.frameRate;
      const time = message.time + (message.running ? Math.max(0, now() - message.sent) / 1000 : 0);
      const off = Math.abs(inner.time - time);
      if (off > (message.running ? TOLERANCE_SECONDS : 0.001)) inner.locate(time);
      if (message.running && !inner.running) inner.play();
      if (!message.running && inner.running) inner.stop();
    }
  };

  const timer = setInterval(() => { if (inner.running) sayClock(); }, SAY_MILLISECONDS);

  return {
    clock,
    get leading() { return leading; },
    /** Gives the player and the store their part: what a hand does there takes the lead. */
    join(joined: Player): void {
      player = joined;
      const run = joined.run.bind(joined), halt = joined.halt.bind(joined), abort = joined.abort.bind(joined);
      joined.run = () => { lead(); run(); sayClock(); };
      joined.halt = () => { if (!left) lead(); halt(); sayClock(); };
      joined.abort = () => { lead(); abort(); sayClock(); sayTake(); };
      const edit = store.edit.bind(store), undo = store.undo.bind(store), redo = store.redo.bind(store);
      store.edit = (label, mutate) => { lead(); edit(label, mutate); };
      store.undo = () => { lead(); return undo(); };
      store.redo = () => { lead(); return redo(); };
      store.load = (file) => { lead(); load(file); };
      store.subscribe(sayTake);
      post({ type: 'hello' });
    },
    leave(): void {
      left = true;
      clearTimeout(waiting);
      clearInterval(timer);
    },
    /** A page back from the browser's page cache says and hears again, as a follower until it is used. */
    back(): void {
      left = false;
      post({ type: 'hello' });
    }
  };
}
