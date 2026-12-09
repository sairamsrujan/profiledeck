/*
 * page/bridge.js: isolated-world content script (Phase 0 spike).
 * The MAIN-world script cannot call chrome.* APIs, so this one:
 *   - tells it the extension's base URL (needed for the worker prelude)
 *   - reports the tab's profile to the background, and passes back its name/colour
 *   - prefixes the tab title with the profile name so tabs are easy to tell apart
 */
(function () {
  'use strict';

  const base = chrome.runtime.getURL('');
  const sendBase = () => document.dispatchEvent(new CustomEvent('wamp:ext', { detail: base }));
  document.addEventListener('wamp:need-ext', sendBase);
  sendBase();

  let label = null;

  document.addEventListener('wamp:profile', (e) => {
    let profile = null;
    try { profile = JSON.parse(e.detail).profile; } catch (_) { return; }
    chrome.runtime.sendMessage({ type: 'tab-profile', profile }).then((info) => {
      if (!info) return;
      document.dispatchEvent(new CustomEvent('wamp:info', { detail: JSON.stringify(info) }));
      label = profile ? info.name : null;
      fixTitle();
    }).catch(() => { /* extension reloaded; ignore */ });
  });
  // In case the MAIN-world script announced itself before this script was ready.
  document.dispatchEvent(new CustomEvent('wamp:hello'));

  // Keep "[Name] " in front of WhatsApp's own title, e.g. "[Work] (3) WhatsApp".
  function fixTitle() {
    if (!label) return;
    const want = '[' + label + '] ';
    const t = document.title;
    if (!t.startsWith(want)) document.title = want + t.replace(/^\[[^\]]*\] /, '');
  }
  const observer = new MutationObserver(fixTitle);
  const watch = () => {
    const head = document.head || document.documentElement;
    if (!head) return;
    observer.observe(head, { subtree: true, childList: true, characterData: true });
    fixTitle();
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', watch, { once: true });
  else watch();
})();
