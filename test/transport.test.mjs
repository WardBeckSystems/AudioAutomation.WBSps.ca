// The TRANSPORT panel's choice of cue marker. The note finder is stood in for, so nothing reaches an Audio Tap.
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import test from 'node:test';

registerHooks({
  resolve: (specifier, context, next) => specifier.endsWith('/sources/notes.ts')
    ? { url: 'data:text/javascript,export const MASTER_FLOW = 0; export const noteFeed = () => 0; export const setNoteFeed = () => {}; export const noteListening = () => false; export const setNoteListening = () => {};', shortCircuit: true }
    : next(specifier, context)
});
const { neighbourMarker } = await import('../web/panels/transport.ts');

test('previous and next cue marker', () => {
  const markers = [{ time: 10, label: 'B' }, { time: 2, label: 'A' }];
  assert.equal(neighbourMarker(markers, 2, 1, false).label, 'B');
  assert.equal(neighbourMarker(markers, 10, 1, false), undefined);
  assert.equal(neighbourMarker(markers, 10.5, -1, false).label, 'B');
  assert.equal(neighbourMarker(markers, 10.5, -1, true).label, 'A');
  assert.equal(neighbourMarker(markers, 2, -1, false), undefined);
});
