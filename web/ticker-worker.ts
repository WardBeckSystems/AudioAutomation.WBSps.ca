/*! Copyright (c) 2016 Tony Kuzub, contributor and maintainer (i@like.audio). Licensed under the Apache License, Version 2.0 (http://www.apache.org/licenses/LICENSE-2.0). Ward-Beck Systems is a trademark (Ward-Beck.com - Ward-Beck.ca). */
/**
 * The timer of ticker.ts, in a thread of its own. It gives a beat only after the page has done the last one, so a page
 * that was busy does not get all the missed ones at once.
 */
export type Order = { start: number; milliseconds: number } | { stop: number } | { done: number };

const timers = new Map<number, ReturnType<typeof setInterval>>();
const underWay = new Set<number>();

self.onmessage = ({ data }: MessageEvent<Order>) => {
  if ('start' in data) {
    const { start: number, milliseconds } = data;
    timers.set(number, setInterval(() => {
      if (underWay.has(number)) return;
      underWay.add(number);
      self.postMessage(number);
    }, milliseconds));
  } else if ('stop' in data) {
    clearInterval(timers.get(data.stop));
    timers.delete(data.stop);
    underWay.delete(data.stop);
  } else underWay.delete(data.done);
};
