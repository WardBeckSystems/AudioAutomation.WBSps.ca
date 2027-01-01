/*! Copyright (c) 2016 Tony Kuzub, contributor and maintainer (i@like.audio). Licensed under the Apache License, Version 2.0 (http://www.apache.org/licenses/LICENSE-2.0). Ward-Beck Systems is a trademark (Ward-Beck.com - Ward-Beck.ca). */
/** The review notes: the queue in the browser, two editors on one Tap, and the notes in the files of a take. The Tap is stood in for. */
import assert from 'node:assert/strict';
import test from 'node:test';
import { createStore } from '../web/store.ts';
import { moveMarkers } from '../web/edit.ts';
import { fromDecisionList, toDecisionList, toMidi, toOtio, toText } from '../web/export/files.ts';
import { createReviewNotes, readUuid, withNotes } from '../web/review-notes.ts';
import { standInTap } from './stand-in-notes.mjs';

const UUID = '019b7212-0000-7000-8000-0000000000f1';
const SOURCE = '019b7212-0000-7000-8000-0000000000f2';

/** The storage of one browser. */
function browser() {
  const kept = new Map();
  return {
    get length() { return kept.size; },
    key: (number) => [...kept.keys()][number] ?? null,
    getItem: (key) => kept.get(key) ?? null,
    setItem: (key, value) => { kept.set(key, String(value)); },
    removeItem: (key) => { kept.delete(key); }
  };
}

const editor = async (tap, storage = browser()) => {
  const review = createReviewNotes({ tap: 'http://stand-in', storage, ask: tap.ask });
  review.open(UUID);
  await review.refresh();
  return { review, storage };
};

test('a note goes to the Tap on its sample, and the other editor sees it, answers it and closes it', async () => {
  const tap = standInTap();
  const { review: first } = await editor(tap);
  const { review: second } = await editor(tap);
  assert.deepEqual([first.status, first.sampleRate, first.cutAway], ['ready', 48000, 1]);
  const identifier = first.add(' Too loud ', 1.5, 0.25);
  assert.equal(first.list()[0].waiting, true, 'it shows before the Tap has it');
  await first.refresh();
  await first.refresh();
  assert.deepEqual(tap.posts[0].note.position, { sample: 72000, sample_rate: 48000, duration_samples: 12000 });
  await second.refresh();
  assert.deepEqual([second.list()[0].text, second.list()[0].places[0], second.waiting], ['Too loud', { from: 1.5, over: 0.25, certain: true, cut: false }, 0]);
  second.answer(identifier, 'Lower now');
  second.setState(identifier, 'done');
  await second.refresh();
  await second.refresh();
  assert.equal(second.said, '', 'its own answer is no change by somebody else');
  await first.refresh();
  assert.deepEqual([first.list()[0].state, first.list()[0].answers.map((each) => each.text)], ['done', ['Lower now']]);
});

test('a change over an answer that was not seen is given up with a message', async () => {
  const tap = standInTap();
  const { review: first } = await editor(tap);
  const { review: second } = await editor(tap);
  const identifier = first.add('Too loud', 1);
  await first.refresh();
  await first.refresh();
  await second.refresh();
  second.answer(identifier, 'Where?');
  await second.refresh();
  await second.refresh();
  first.setState(identifier, 'done');
  await first.refresh();
  await first.refresh();
  assert.match(first.said, /SOMEBODY ELSE CHANGED IT/);
  assert.deepEqual([first.list()[0].state, first.list()[0].answers.length, first.waiting], ['answered', 1, 0]);
});

test('what is written while the Tap is away is kept over a reload and arrives once', async () => {
  const tap = standInTap();
  const { review, storage } = await editor(tap);
  tap.there = false;
  const identifier = review.add('While away', 2);
  review.answer(identifier, 'More');
  review.setState(identifier, 'done');
  await review.refresh();
  assert.deepEqual([review.status, review.waiting, review.list()[0].state], ['away', 3, 'done']);
  // The page is loaded again; the sample rate is still known, so a note can be written.
  const { review: loaded } = await editor(tap, storage);
  assert.deepEqual([loaded.list()[0].text, loaded.sampleRate], ['While away', 48000]);
  tap.there = true;
  await loaded.refresh();
  assert.deepEqual([loaded.waiting, loaded.said, tap.notes.size, loaded.list()[0].state, loaded.list()[0].answers.length], [0, '', 1, 'done', 1]);
  // The Tap took it, and its answer was lost on the way.
  loaded.add('Twice', 3);
  tap.loseNext = true;
  await loaded.refresh();
  await loaded.refresh();
  await loaded.refresh();
  assert.deepEqual([loaded.waiting, tap.notes.size], [0, 2]);
});

test('a refused note stays with its reason until it is given up, and holds nothing else up', async () => {
  const tap = standInTap();
  const { review } = await editor(tap);
  tap.refuse = 'the note is too long';
  const identifier = review.add('No', 1);
  await review.refresh();
  await review.refresh();
  assert.equal(review.list()[0].refused, 'the note is too long');
  tap.refuse = null;
  review.add('Yes', 2);
  await review.refresh();
  await review.refresh();
  assert.deepEqual([tap.notes.size, review.waiting], [1, 1]);
  review.discard(identifier);
  assert.deepEqual([review.list().map((note) => note.text), review.waiting], [['Yes'], 0]);
});

test('a recording that the Tap does not know is found and registered', async () => {
  const tap = standInTap();
  tap.known = false;
  const { review } = await editor(tap);
  assert.equal(review.status, 'unknown');
  assert.throws(() => review.add('Early', 1), /SAMPLE RATE/);
  await review.register();
  assert.deepEqual([review.status, tap.posts], ['ready', [{ action: 'register', path: '/audio/take.wav' }]]);
});

test('a name is sent, and is shown only when its owner agreed', async () => {
  const tap = standInTap();
  const { review } = await editor(tap);
  review.writer = { name: 'A. Person', agreed: false };
  review.add('Private', 1);
  review.writer = { name: 'A. Person', agreed: true };
  review.add('Agreed', 2);
  await review.refresh();
  await review.refresh();
  assert.deepEqual(review.list().map((note) => note.writer), [null, 'A. Person']);
  assert.deepEqual(tap.posts.map((post) => post.note.agent.agreed), [undefined, true]);
});

test('a note of a source, one with no place, and answers of any form are read safely', async () => {
  const tap = standInTap();
  tap.others = [
    { asset: SOURCE, steps: 1, revision: 1, note: { identifier: 'a', text: '<img src=x>', state: 'open' }, places: [{ sample: 44100, sample_rate: 44100, certainty: 'nearest', cut: true }], reason: null },
    { asset: SOURCE, steps: 1, revision: 1, note: { identifier: 'b', text: 'Where', state: 'odd' }, places: [], reason: 'no recipe' }, null, 7
  ];
  const { review } = await editor(tap);
  const [placed, lost] = review.list().filter((note) => note.identifier);
  assert.deepEqual([placed.asset, placed.places], [SOURCE, [{ from: 1, over: 0, certain: false, cut: true }]]);
  assert.deepEqual([lost.reason, lost.state, lost.places], ['no recipe', 'open', []]);
  review.answer('a', 'Seen');
  await review.refresh();
  await review.refresh();
  assert.equal(tap.posts[0].uuid, SOURCE, 'the answer goes to the recording that has the note');
});

const empty = { format: 'wbs-automation', version: 1, project: '', title: 'T', comment: '', started: null, frameRate: 25, passes: 0, tracks: [], markers: [{ time: 1, label: 'CUE 1' }], sets: {} };
const note = (identifier, from, more = {}) => ({ identifier, asset: UUID, text: `text of ${identifier}`, state: 'open', writer: null, writtenAt: '', answers: [], places: from === null ? [] : [{ from, over: 0, certain: true, cut: false }], reason: null, waiting: false, refused: null, ...more });

test('the files of a take have the notes as markers, once', () => {
  const take = { ...empty, recording: { uuid: UUID, start: 10 } };
  const notes = [note('one', 2, { places: [{ from: 2, over: 0.5, certain: true, cut: false }] }), note('closed', 3, { state: 'done' }), note('lost', null)];
  const given = withNotes(take, notes);
  assert.deepEqual(given.markers, [{ time: 1, label: 'CUE 1' }, { time: 12, label: 'NOTE OPEN: text of one', over: 0.5, note: 'one' }]);
  assert.equal(take.markers.length, 1, 'the take itself is left alone');
  const back = fromDecisionList(toDecisionList(given));
  assert.deepEqual([back.markers, back.recording], [given.markers, take.recording]);
  assert.deepEqual(withNotes(back, [note('one', 2, { state: 'done' })]).markers, [{ time: 1, label: 'CUE 1' }], 'the note as it is now takes the place of the marker');
  const [, marker] = JSON.parse(toOtio(given)).tracks.markers;
  assert.deepEqual([marker.marked_range.start_time.value, marker.marked_range.duration.value], [300, 13]);
  assert.match(toText(given), /MARKER {2}00:00:12:00 {2}NOTE OPEN: text of one {2}\(0\.500 s\)/);
  assert.ok(new TextDecoder().decode(toMidi(given)).includes('NOTE OPEN: text of one'));
});

test('a take of before has no recording, and a take with one keeps it', () => {
  const store = createStore();
  store.load(empty);
  assert.equal('recording' in store.take(), false);
  store.edit('RECORDING', (_tracks, take) => { take.recording = { uuid: UUID, start: 4 }; });
  store.edit('CUT', (_tracks, take) => moveMarkers(take, 1, 2));
  assert.deepEqual(store.take().recording, { uuid: UUID, start: 6 });
  store.undo();
  store.undo();
  assert.equal('recording' in store.take(), false);
  const line = (recording) => toDecisionList({ ...empty, recording });
  assert.throws(() => fromDecisionList(line({ uuid: '<b>', start: 0 })), /line 1: the recording has no UUID/);
  assert.equal(readUuid(` urn:uuid:${UUID.toUpperCase()} `), UUID);
});
