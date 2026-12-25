/*! Copyright (c) 2016 Tony Kuzub, contributor and maintainer (i@like.audio). Licensed under the Apache License, Version 2.0 (http://www.apache.org/licenses/LICENSE-2.0). Ward-Beck Systems is a trademark (Ward-Beck.com - Ward-Beck.ca). */
/** Records two fader moves, writes the EDL (edit decision list), then plays the take back. Run: node sdk/examples/record-and-play.mjs */
import { createSession, toDecisionList } from '../index.ts';
import { memorySource } from './memory-source.mjs';

const sleep = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds));
const desk = memorySource();
const session = createSession({ sources: [desk] });
session.start();

session.player.recording = true;
await sleep(200);
desk.move('CH001', -4);
await sleep(700);
desk.move('CH001', 0);
await sleep(300);
session.player.recording = false;
session.player.halt();

console.log(toDecisionList(session.store.take()));

desk.move('CH001', -60);
await sleep(700);
session.clock.locate(0);
session.player.run();
await sleep(2000);
console.log('CH001 after playback:', desk.level('CH001'));
session.close();
