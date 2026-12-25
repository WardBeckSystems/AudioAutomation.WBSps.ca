/*! Copyright (c) 2016 Tony Kuzub, contributor and maintainer (i@like.audio). Licensed under the Apache License, Version 2.0 (http://www.apache.org/licenses/LICENSE-2.0). Ward-Beck Systems is a trademark (Ward-Beck.com - Ward-Beck.ca). */
/** A source of your own, in full: a desk of two faders that lives in memory. It touches no hardware. */
export function memorySource(levels = { CH001: -10, CH002: -20 }) {
  let emit = null;
  const change = (id, value, was) => ({
    address: { device: 'console', id, control: 'fader' }, kind: 'level', value, was,
    unit: 'dB', minimum: -80, maximum: 15, from: 'tap'
  });
  return {
    name: 'MEMORY', device: 'console', online: true,
    start(listener) { emit = listener; },
    stop() { emit = null; },
    present: () => Object.entries(levels).map(([id, value]) => change(id, value)),
    async apply(address, value) {
      if (!(address.id in levels) || address.control !== 'fader') return false;
      levels[address.id] = value;
      return true;
    },
    /** A person moves a fader. */
    move(id, value) {
      const was = levels[id];
      levels[id] = value;
      emit?.(change(id, value, was));
    },
    level: (id) => levels[id]
  };
}
