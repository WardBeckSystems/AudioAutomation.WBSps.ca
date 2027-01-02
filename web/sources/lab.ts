/*! Copyright (c) 2016 Tony Kuzub, contributor and maintainer (i@like.audio). Licensed under the Apache License, Version 2.0 (http://www.apache.org/licenses/LICENSE-2.0). Ward-Beck Systems is a trademark (Ward-Beck.com - Ward-Beck.ca). */
/**
 * The instruments of the LAB TEST BENCH as a source: what they measure, and their settings, set on the instrument itself or
 * with a key or a knob of its panel. The console window that asks the instruments tells the values (src/core/lab-channel.ts):
 * this source asks no instrument, so that each question goes out once.
 *
 * A reading is recorded while the take runs. It starts no take and it is never played back. A setting is a control like one
 * of any other module: playback sets it, when the lab host can.
 */
import { LAB_CHANNEL, LISTENER_GONE_MILLISECONDS, LISTENING_EVERY_MILLISECONDS, type LabMessage, type LabValue } from '../../../src/core/lab-channel.ts';
import { trackKey } from '../model.ts';
import type { Change, Source, Value } from '../model.ts';

const HOST = 'http://127.0.0.1:8791/api/lab';

interface Held { instrument: string; change: Change; setter: LabValue['setter'] }

export function labSource(): Source {
  const held = new Map<string, Held>();
  let channel: BroadcastChannel | null = null;
  let timer: ReturnType<typeof setInterval> | undefined;
  let heard = 0;

  function take(instrument: string, name: string, { control, label, unit, value, isReading, setter, isPress }: LabValue, emit: (change: Change) => void): void {
    const change: Change = {
      address: { device: 'lab', id: name, control: control.replaceAll('/', '.') }, kind: typeof value === 'number' ? 'level' : typeof value === 'boolean' ? 'switch' : 'choice',
      value, from: 'lab', label: `${name} ${label}`, unit, isReading
    };
    const key = trackKey(change.address), before = held.get(key);
    held.set(key, { instrument, change, setter });
    // the first answer is only what it is now
    if (isPress || (before && before.change.value !== value)) emit({ ...change, was: before?.change.value });
  }

  return {
    name: 'lab',
    device: 'lab',
    get online() { return Date.now() - heard < LISTENER_GONE_MILLISECONDS; },
    start(emit) {
      this.stop();
      const open = channel = new BroadcastChannel(LAB_CHANNEL);
      open.onmessage = ({ data }: MessageEvent<LabMessage>) => {
        if (data.kind === 'listening') return;
        heard = Date.now();
        if (data.kind === 'values') for (const value of data.values) take(data.instrument, data.name, value, emit);
      };
      const say = (all: boolean): void => open.postMessage({ kind: 'listening', all } satisfies LabMessage);
      say(true);
      // a console window that opens later has told nothing yet
      timer = setInterval(() => say(!held.size), LISTENING_EVERY_MILLISECONDS);
    },
    stop() {
      clearInterval(timer);
      channel?.close();
      channel = null;
      heard = 0;
    },
    present() { return [...held.values()].map(({ change }) => change); },
    async apply(address, value: Value) {
      const known = held.get(trackKey(address));
      if (!known?.setter || known.change.isReading || value === null) return false;
      try {
        const reply = await fetch(`${HOST}/instruments/${known.instrument}/set`, {
          method: 'POST', headers: { 'X-Lab-Manager': '1' }, body: JSON.stringify({ ...known.setter, ...(typeof value === 'number' ? { value } : { key: String(value) }) })
        });
        if (reply.ok) known.change = { ...known.change, value };
        return reply.ok;
      } catch { return false; }
    }
  };
}
