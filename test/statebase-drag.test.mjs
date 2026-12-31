/*! Copyright (c) 2016 Tony Kuzub, contributor and maintainer (i@like.audio). Licensed under the Apache License, Version 2.0 (http://www.apache.org/licenses/LICENSE-2.0). Ward-Beck Systems is a trademark (Ward-Beck.com - Ward-Beck.ca). */
/**
 * A drag seen between the two requests of one look: the values are read first and the history second, and the drag goes
 * on in between. The stand-in Audio Tap keeps the rules of the real one (core/plugin/src/params.rs and rewindle.rs):
 * the values hold what changed after a revision, and the steps of one drag are one entry of the history, with the
 * newest value and revision.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { statebaseSource } from '../web/sources/statebase.ts';

const waitUntil = async (condition, what) => {
  const limit = Date.now() + 10000;
  while (!condition()) {
    assert.ok(Date.now() < limit, `waited ten seconds: ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
};

/** A Tap with one parameter, PREMIX 1 GAIN. `drag` holds two values: one that the next read of the values finds, and one
 *  that the hand reaches directly after it, so before the history is read. */
function standInTap() {
  const parameter = { path: 'premix/1/gain', label: 'PREMIX 1 GAIN', module: 'premix', kind: 'number', min: -80, max: 0, get: { path: '/api/premix' }, set: {}, value: -20 };
  let revision = 1;
  let changedAt = 1;
  let entry = null;
  const tap = {
    drag: null,
    looks: 0,
    set(value, who = 'studio') {
      const old = entry?.who === who ? entry.old : parameter.value;
      parameter.value = value;
      changedAt = ++revision;
      entry = { rev: revision, path: parameter.path, old, new: value, who };
    },
    answer(route) {
      const address = new URL(route, 'http://stand-in');
      const since = Number(address.searchParams.get('since') ?? 0);
      if (address.pathname === '/api/params') {
        const steps = tap.drag;
        tap.drag = null;
        if (steps) tap.set(steps[0]);
        const answer = { rev: revision, params: changedAt > since ? [{ ...parameter, rev: changedAt }] : [] };
        if (steps) tap.set(steps[1]);
        return answer;
      }
      if (address.pathname === '/api/params/history') {
        tap.looks++;
        return { rev: entry?.rev ?? 0, changes: entry && entry.rev > since ? [entry] : [] };
      }
      return { rev: 1, values: {} };
    }
  };
  return tap;
}

test('a drag that goes on between the values and the history gives no move back to an older value', async () => {
  const tap = standInTap();
  globalThis.localStorage = { length: 0, key: () => null, getItem: () => null };
  globalThis.window = { addEventListener() {}, removeEventListener() {} };
  globalThis.fetch = async (address) => {
    const answer = structuredClone(tap.answer(address.replace('http://stand-in', '')));
    return { ok: true, json: async () => answer };
  };
  const source = statebaseSource('http://stand-in');
  const moves = [];
  source.start((change) => moves.push([change.value, change.was, change.from]));
  try {
    await waitUntil(() => tap.looks >= 2, 'the first two looks');
    assert.deepEqual(moves, [], 'the start is silent');
    // The drag upward: -15 when the values are read, -10 when the history is.
    tap.drag = [-15, -10];
    const looksBefore = tap.looks;
    await waitUntil(() => tap.looks >= looksBefore + 3, 'three more looks');
    assert.deepEqual(moves, [[-10, -20, 'studio']]);

    // A value that the history no longer names is still taken from the values.
    tap.set(-12);
    const kept = tap.answer;
    tap.answer = (route) => (route.startsWith('/api/params/history') ? { ...kept(route), changes: [] } : kept(route));
    await waitUntil(() => moves.length > 1, 'the value that only the values show');
    assert.deepEqual(moves[1], [-12, -10, 'tap']);
  } finally {
    source.stop();
  }
});
