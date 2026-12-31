/*! Copyright (c) 2016 Tony Kuzub, contributor and maintainer (i@like.audio). Licensed under the Apache License, Version 2.0 (http://www.apache.org/licenses/LICENSE-2.0). Ward-Beck Systems is a trademark (Ward-Beck.com - Ward-Beck.ca). */
/** The EDIT panel on a small stand-in page: FOLD and NO TRIM do their work and say so, with no fault on the screen. */
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import test from 'node:test';
import { createStore } from '../web/store.ts';

// The one import from the XTM (Ward-Beck XTM console), which is not here when this repository stands alone.
registerHooks({
  resolve: (name, context, next) => (name.endsWith('/src/core/escape-markup')
    ? { url: 'data:text/javascript,export const escapeMarkup = String;', shortCircuit: true } : next(name, context))
});
const { editPanel } = await import('../web/panels/edit.ts');

/** One element of the page that takes everything the panel does to it. */
const element = () => ({
  value: '', textContent: '', title: '', hidden: false, attributes: {},
  setAttribute(name, value) { this.attributes[name] = value; },
  classList: { toggle() {} }
});

function page() {
  const found = new Map();
  const listeners = new Map();
  return {
    innerHTML: '',
    querySelector(query) {
      if (!found.has(query)) found.set(query, element());
      return found.get(query);
    },
    addEventListener: (name, listener) => listeners.set(name, listener),
    removeEventListener: (name) => listeners.delete(name),
    replaceChildren() {},
    press: (action) => listeners.get('click')({ target: { closest: () => ({ dataset: { action } }) } })
  };
}

const KEY = 'console/CH001/fader';

function trimmedTake() {
  const store = createStore();
  store.beginPass();
  store.record({ address: { device: 'console', id: 'CH001', control: 'fader' }, kind: 'level', value: -10, was: -20, from: 'tap' }, 1);
  store.commitPass();
  store.beginPass();
  store.recordTrim(KEY, 3, 0);
  store.commitPass();
  assert.ok(store.track(KEY).trim?.length, 'the take has a trim layer');
  return store;
}

for (const [action, says, last] of [['fold-trim', 'FOLD TRIM 1 TRACK', -7], ['clear-trim', 'CLEAR TRIM 1 TRACK', -10]]) {
  test(`${says}: done, and said without a fault`, () => {
    globalThis.document = { activeElement: null };
    const store = trimmedTake();
    const host = page();
    const leave = editPanel.mount(host, {
      store, clock: { time: 0, timeCode: String }, selection: { keys: new Set([KEY]), from: 0, to: 0 }, select() {}, onSelect: () => () => {}
    });
    host.press(action);
    assert.equal(store.track(KEY).trim, undefined);
    assert.equal(store.track(KEY).events.at(-1).value, last);
    assert.equal(host.querySelector('.au-message').textContent, says);
    assert.equal(host.querySelector('.au-message').attributes.role, 'status');
    leave();
  });
}
