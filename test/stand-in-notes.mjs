/*! Copyright (c) 2016 Tony Kuzub, contributor and maintainer (i@like.audio). Licensed under the Apache License, Version 2.0 (http://www.apache.org/licenses/LICENSE-2.0). Ward-Beck Systems is a trademark (Ward-Beck.com - Ward-Beck.ca). */
/**
 * A Tap that keeps review notes as the catalogue of the Audio Tap does (apps/catalogue/src/notes.rs): each identifier once,
 * and a revision for each note. `there`: it answers. `known`: the recording is in its catalogue. `refuse`: why it takes no
 * edit. `others`: notes that it gives as they are.
 */
export function standInTap() {
  const tap = { there: true, known: true, notes: new Map(), revision: 0, posts: [], loseNext: false, refuse: null, others: [] };
  const edit = (body) => {
    const kept = tap.notes.get(body.action === 'add' ? body.note.identifier : body.note);
    if (body.action === 'add') {
      if (kept) return [200, { ...kept, known: true }];
      const made = { asset: body.uuid, revision: ++tap.revision, note: { state: 'open', ...body.note } };
      tap.notes.set(body.note.identifier, made);
      return [200, { ...made, known: false }];
    }
    if (!kept) return [404, { error: 'no such note' }];
    const before = kept.revision;
    if (body.action === 'answer') {
      kept.note.answers ??= [];
      if (kept.note.answers.some((each) => each.identifier === body.answer.identifier)) return [200, { ...kept, known: true }];
      kept.note.answers.push(body.answer);
      if (kept.note.state === 'open') kept.note.state = 'answered';
    } else {
      if (kept.note.state === body.state) return [200, { ...kept, known: true }];
      if (body.revision !== before) return [409, { error: 'somebody changed the note' }];
      kept.note.state = body.state;
    }
    kept.revision = ++tap.revision;
    return [200, { ...kept, 'revision_before': before, known: false }];
  };
  /** Gives the status and the body of an answer. */
  tap.answer = (method, path, query, fields) => {
    if (method === 'POST') {
      tap.posts.push(fields);
      if (path === '/api/catalogue') { tap.known = true; return [200, {}]; }
      if (!tap.known) return [404, { error: 'no such asset' }];
      return tap.refuse ? [400, { error: tap.refuse }] : edit(fields);
    }
    if (query.has('address')) return [200, { files: [{ path: '/audio/take.wav' }] }];
    if (!tap.known) return [404, {}];
    const notes = [...tap.notes.values()].map((kept) => ({ ...kept, steps: 0, places: [{ ...kept.note.position, certainty: 'exact' }], reason: null }));
    return [200, { 'sample_rate': 48000, notes: [...notes, ...tap.others], 'cut_away': 1, 'not_followed': [] }];
  };
  /** In the place of fetch. */
  tap.ask = async (address, { method, body }) => {
    if (!tap.there) throw new TypeError('fetch failed');
    const { pathname, 'searchParams': query } = new URL(address);
    const [status, reply] = tap.answer(method, pathname, query, body && JSON.parse(body));
    if (tap.loseNext) { tap.loseNext = false; throw new TypeError('the answer is lost'); }
    return new Response(JSON.stringify(reply), { status });
  };
  return tap;
}
