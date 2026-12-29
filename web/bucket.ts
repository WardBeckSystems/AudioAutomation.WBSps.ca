/*! Copyright (c) 2016 Tony Kuzub, contributor and maintainer (i@like.audio). Licensed under the Apache License, Version 2.0 (http://www.apache.org/licenses/LICENSE-2.0). Ward-Beck Systems is a trademark (Ward-Beck.com - Ward-Beck.ca). */
/** AUTOMATION in a bucket of the XTM (Ward-Beck XTM console): the editor itself in a frame, and a key for a window of its own. */
import './bucket.css';

export function buildAutomationBucket(host: HTMLElement): void {
  const editor = new URL('automation.html', document.baseURI).href;
  host.innerHTML = '<div class="au-bucket"><button type="button" class="wbs-key au-pop" title="Open the editor in a window of its own, to fill a screen">POP OUT</button><iframe class="au-frame" title="Audio automation editor" allow="fullscreen; midi"></iframe></div>';
  host.querySelector<HTMLIFrameElement>('iframe')!.src = editor;
  host.querySelector('button')!.addEventListener('click', () => {
    // the editor has its window: the console leaves this view (user, 2026-12-25; lower-unit-switcher.ts). A window the
    // browser refused leaves the bucket as it is.
    if (window.open(editor, 'wbs-automation', 'popup,width=1920,height=1080')) window.dispatchEvent(new CustomEvent('xtm-popped-out', { detail: { view: 'automation' } }));
  });
}
