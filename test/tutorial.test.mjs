/*! Copyright (c) 2016 Tony Kuzub, contributor and maintainer (i@like.audio). Licensed under the Apache License, Version 2.0 (http://www.apache.org/licenses/LICENSE-2.0). Ward-Beck Systems is a trademark (Ward-Beck.com - Ward-Beck.ca). */
/** The tutorial of README.md runs as it is written, and every link in the documents leads to a file. */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

const at = (path) => fileURLToPath(new URL(`../${path}`, import.meta.url));

test('the tutorial runs', () => {
  const tutorial = readFileSync(at('README.md'), 'utf8').split('\n## Tutorial\n')[1].split('\n## The SDK\n')[0];
  const program = [...tutorial.matchAll(/```js\n([\s\S]*?)```/g)].map((block) => block[1]).join('\n');
  const file = at(`tutorial-under-test-${process.pid}.mjs`);
  writeFileSync(file, program);
  try {
    const output = execFileSync(process.execPath, [file], { encoding: 'utf8', timeout: 30000 });
    assert.match(output, /"type":"header"/);
    assert.match(output, /stopped at 00:00:0\d:\d\d with the fan at 90\n/);
    assert.match(output, /CUE LIGHTS/);
    assert.match(output, /highest speed now 80\n/);
    assert.match(output, /take\.edl\.jsonl: 1 track loaded/);
  } finally {
    rmSync(file, { force: true });
  }
});

test('links in the documents lead somewhere', () => {
  for (const [document, folder] of [['README.md', ''], ['docs/MANUAL.md', 'docs/'], ['docs/API.md', 'docs/']]) {
    for (const [, link] of readFileSync(at(document), 'utf8').matchAll(/\]\(([^)#:]+)(?:#[^)]*)?\)/g)) {
      assert.ok(existsSync(at(folder + link)), `${document}: ${link}`);
    }
  }
});
