/*
 * The isolation engine, in the page's own JavaScript world, before any WhatsApp
 * script runs. See src/page/main-world.ts.
 */
import { defineContentScript } from 'wxt/utils/define-content-script';
import { runMainWorld } from '../page/main-world';

export default defineContentScript({
  matches: ['https://web.whatsapp.com/*'],
  world: 'MAIN',
  runAt: 'document_start',
  allFrames: true,
  matchAboutBlank: true,
  main() {
    runMainWorld(window);
  },
});
