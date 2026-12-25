/*! Copyright (c) 2016 Tony Kuzub, contributor and maintainer (i@like.audio). Licensed under the Apache License, Version 2.0 (http://www.apache.org/licenses/LICENSE-2.0). Ward-Beck Systems is a trademark (Ward-Beck.com - Ward-Beck.ca). */
/** The full window automation editor: makes the store, clock, player and sources, and lays out the panels. */
import '../../css/xtm.css';
import './automation.css';
import { followLook } from './look';
import { dotScreens } from './dots';
import { tapBase } from '../../src/core/tap-base';
import type { Context, Panel, Source } from './model';
import { createStore } from './store';
import { linkStrips } from './strips';
import { linkWindows } from './link';
import { createClock } from './clock';
import { createPlayer } from './player';
import { consoleSource } from './sources/console';
import { routingSource } from './sources/routing';
import { intercomSource } from './sources/intercom';
import { statebaseSource } from './sources/statebase';
import { notesSource } from './sources/notes';
import { transportPanel } from './panels/transport';
import { modesPanel } from './panels/modes';
import { timelinePanel } from './panels/timeline';
import { eventListPanel } from './panels/event-list';
import { editPanel } from './panels/edit';
import { takesPanel } from './panels/takes';

/* the page's own rules in automation.css hang from this name, not from :has(), which restyles a whole page (#76) */
document.documentElement.id = 'automationPage';
followLook();
const tap = tapBase();
const store = createStore();
const link = linkWindows(createClock(tap), store, new BroadcastChannel('xtm.automation.windows'));
const clock = link.clock;
const sources: Source[] = [consoleSource(tap), routingSource(tap), intercomSource(tap), statebaseSource(tap), notesSource(tap)];
const player = createPlayer(store, clock, sources);
link.join(player);
const listeners = new Set<() => void>();
const context: Context = {
  store, clock, player, sources, tap,
  selection: { keys: new Set(), from: 0, to: 0 },
  select: () => listeners.forEach((listener) => listener()),
  onSelect: (listener) => { listeners.add(listener); return () => listeners.delete(listener); }
};

/** Each panel in its place (automation.css names the areas). */
const panels: Panel[] = [transportPanel, modesPanel, timelinePanel, eventListPanel, editPanel, takesPanel];
const root = document.getElementById('automation')!;
dotScreens(root);
for (const panel of panels) {
  const section = document.createElement('section');
  section.className = `au-panel au-${panel.id}`;
  section.setAttribute('aria-label', panel.title);
  section.innerHTML = '<h2 class="au-title"></h2><div class="au-body"></div>';
  section.querySelector('h2')!.textContent = panel.title;
  root.append(section);
  panel.mount(section.querySelector<HTMLElement>('.au-body')!, context);
}
const startSources = (): void => {
  for (const source of sources) source.start((change) => player.incoming(change));
};
startSources();
setInterval(linkStrips(store, player, localStorage), 250);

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
