/*! Copyright (c) 2016 Tony Kuzub, contributor and maintainer (i@like.audio). Licensed under the Apache License, Version 2.0 (http://www.apache.org/licenses/LICENSE-2.0). Ward-Beck Systems is a trademark (Ward-Beck.com - Ward-Beck.ca). */
/** Writes the other file forms of an EDL (edit decision list). Run: node sdk/examples/convert-take.mjs take.edl.jsonl [folder] */
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { exportFile, fromDecisionList } from '../index.ts';

const [input, folder = '.'] = process.argv.slice(2);
if (!input) {
  console.error('use: node sdk/examples/convert-take.mjs take.edl.jsonl [folder]');
  process.exit(1);
}
const take = fromDecisionList(readFileSync(input, 'utf8'));
for (const kind of ['csv', 'otio', 'midi', 'text']) {
  const file = exportFile(kind, take);
  writeFileSync(join(folder, file.name), file.data);
  console.log(join(folder, file.name));
}
