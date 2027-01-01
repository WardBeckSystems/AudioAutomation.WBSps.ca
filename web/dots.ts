/*! Copyright (c) 2016 Tony Kuzub, contributor and maintainer (i@like.audio). Licensed under the Apache License, Version 2.0 (http://www.apache.org/licenses/LICENSE-2.0). Ward-Beck Systems is a trademark (Ward-Beck.com - Ward-Beck.ca). */
/**
 * The screens of the page as red dot matrix, drawn by the XTM's (Ward-Beck XTM console) own screen painter. The panels
 * write plain text on a screen; this file sees it and draws the dots. The text stays the screen's text content.
 */
import { setDotName } from '../../src/views/xtm/lib/dot-name';

/** Each kind of screen with the count of characters it shows. */
const COLUMNS: Record<string, number> = {
  'au-time-code': 11, 'au-cue': 10, 'au-target': 14, 'au-safe-count': 8, 'au-return': 5, 'au-state': 12, 'au-tap-state': 12,
  'au-message': 26, 'au-tracks': 26, 'au-source': 26, 'au-edl-count': 12, 'au-timeline-time': 12,
  'au-timeline-empty': 26, 'au-timeline-id': 12, 'au-timeline-control': 12, 'au-timeline-label': 18, 'au-review-state': 26,
  'au-review-recording': 36, 'au-review-start': 11, 'au-review-text': 26, 'au-review-name': 12
};
const SCREENS = Object.keys(COLUMNS).map((name) => `.au-screen.${name}`).join(',');

function paint(screen: HTMLElement): void {
  if (screen.querySelector(':scope > svg')) return;
  const columns = COLUMNS[Object.keys(COLUMNS).find((name) => screen.classList.contains(name))!]!;
  const title = screen.title;
  const drawnBefore = screen.dataset.dm;
  delete screen.dataset.dm;
  setDotName(screen, screen.textContent ?? '', columns);
  // the painter makes the text the tooltip: a panel's own tooltip stays
  if (title && title !== drawnBefore) screen.title = title;
}

export function dotScreens(root: HTMLElement): () => void {
  const observer = new MutationObserver((changes) => {
    const touched = new Set<HTMLElement>();
    for (const change of changes) {
      const target = change.target instanceof Element ? change.target : change.target.parentElement;
      const screen = target?.closest<HTMLElement>(SCREENS);
      if (screen) touched.add(screen);
      for (const added of change.addedNodes) {
        if (!(added instanceof HTMLElement)) continue;
        if (added.matches(SCREENS)) touched.add(added);
        for (const inside of added.querySelectorAll<HTMLElement>(SCREENS)) touched.add(inside);
      }
    }
    touched.forEach(paint);
  });
  observer.observe(root, { childList: true, subtree: true, characterData: true });
  root.querySelectorAll<HTMLElement>(SCREENS).forEach(paint);
  return () => observer.disconnect();
}
