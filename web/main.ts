/*! Copyright (c) 2016 Tony Kuzub, contributor and maintainer (i@like.audio). Licensed under the Apache License, Version 2.0 (http://www.apache.org/licenses/LICENSE-2.0). Ward-Beck Systems is a trademark (Ward-Beck.com - Ward-Beck.ca). */
/** The full window automation editor: makes the store, clock, player and sources, and lays out the panels. */
import '../../css/xtm.css';
import './automation.css';
import { followLook } from './look';
import { dotScreens } from './dots';
import { tapBase } from '../../src/core/tap-base';
import { startScreenDark } from '../../src/core/screen-dark';
import type { Context, Panel, Source } from './model';
import { createStore } from './store';
import { linkStrips, STRIP_ENTRIES } from './strips';
import { acrossWindows, windowChannel, windowsApart } from './across-windows';
import { linkWindows } from './link';
import { createClock } from './clock';
import { createPlayer } from './player';
import { createReviewNotes, REFRESH_MILLISECONDS } from './review-notes';
import { every } from './ticker';
import { consoleSource } from './sources/console';
import { routingSource } from './sources/routing';
import { intercomSource } from './sources/intercom';
import { statebaseSource } from './sources/statebase';
import { notesSource } from './sources/notes';
import { labSource } from './sources/lab';
import { followRecording } from './notes-follow';
import { transportPanel } from './panels/transport';
import { modesPanel } from './panels/modes';
import { timelinePanel } from './panels/timeline';
import { eventListPanel } from './panels/event-list';
import { editPanel } from './panels/edit';
import { takesPanel } from './panels/takes';
import { snapshotsPanel } from './panels/snapshots';

/* the page's own rules in automation.css hang from this name, not from :has(), which restyles a whole page (#76) */
document.documentElement.id = 'automationPage';
followLook();
const tap = tapBase();
const store = createStore();
const link = linkWindows(createClock(tap), store, new BroadcastChannel('xtm.automation.windows'));
const clock = link.clock;
const sources: Source[] = [consoleSource(tap), routingSource(tap), intercomSource(tap), statebaseSource(tap), notesSource(tap), labSource()];
const player = createPlayer(store, clock, sources);
link.join(player);
const listeners = new Set<() => void>();
const context: Context = {
  store, clock, player, sources, tap,
  review: createReviewNotes({ tap, storage: localStorage }),
  selection: { keys: new Set(), from: 0, to: 0 },
  select: () => listeners.forEach((listener) => listener()),
  onSelect: (listener) => { listeners.add(listener); return () => listeners.delete(listener); }
};

/** Each panel is a module face in its place (XTM (Ward-Beck XTM console) docs/MODULE-CONTRACT.md; automation.css names the areas). */
const panels: Panel[] = [transportPanel, modesPanel, timelinePanel, eventListPanel, editPanel, takesPanel, snapshotsPanel];
const root = document.getElementById('automation')!;
dotScreens(root);
for (const panel of panels) {
  const section = document.createElement('section');
  section.className = `wbs-mod au-panel au-${panel.id}`;
  section.setAttribute('aria-label', `${panel.model} ${panel.title}`);
  /* the brand at the top left is the look's own (--mod-brand); the name stands at the foot, beside the screw */
  section.innerHTML = '<div class="wbs-mod-top"><span>WBS</span><i class="wbs-screw"></i><span></span></div><div class="au-body"></div><div class="wbs-mod-does"></div>';
  section.querySelector('.wbs-mod-top > span:last-child')!.textContent = panel.model;
  section.querySelector('.wbs-mod-does')!.textContent = panel.title;
  root.append(section);
  panel.mount(section.querySelector<HTMLElement>('.au-body')!, context);
}
const startSources = (): void => {
  for (const source of sources) source.start((change) => player.incoming(change));
};
startSources();
/* A window of its own has a storage of its own until the user chooses ALLOW MEMORY: the strip link then goes on a channel between the windows. */
every(250, linkStrips(store, player, acrossWindows(localStorage, STRIP_ENTRIES, windowChannel(), windowsApart)));
followRecording(player);
/* The notes of others, and those of this page that wait for the Tap. */
every(REFRESH_MILLISECONDS, () => { if (!document.hidden) void context.review?.refresh(); });
/* DARK for all windows (XTM issue 448): this editor goes dark and is lit with the console windows; the automation plays on. */
startScreenDark();
/* A console window says when a pointer is down on one of its faders or knobs (XTM src/core/hand-on-control.ts). */
window.addEventListener('online', () => void context.review?.refresh());
window.addEventListener('storage', (event) => {
  if (event.key !== 'xtm.automation.hand.v1' || event.newValue === null) return;
  player.hand(event.newValue.startsWith('down'));
});

/** The page goes: the pass is kept, and every key this page holds down is let go. */
window.addEventListener('pagehide', () => {
  /* A window that follows goes silently: it must not stop the one that leads. */
  if (!link.leading) link.leave();
  player.halt();
  link.leave();
  for (const source of sources) source.stop();
  store.flush();
});
/** Back out of the browser's page cache: listen again. */
window.addEventListener('pageshow', (event) => { if (event.persisted) { link.back(); startSources(); } });
