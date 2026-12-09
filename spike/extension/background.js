/*
 * background.js: service worker (Phase 0 spike).
 * Keeps the profile list, remembers which tab shows which profile, and opens or
 * focuses profile tabs for the popup.
 */
'use strict';

const WA = 'https://web.whatsapp.com/';
const ID_RE = /^[a-z0-9][a-z0-9-]{0,31}$/;
const COLORS = ['#2563eb', '#d97706', '#7c3aed', '#db2777', '#0891b2', '#16a34a', '#dc2626', '#4f46e5'];
const DEFAULT_PROFILES = [
  { id: 'a', name: 'Profile A', color: COLORS[0] },
  { id: 'b', name: 'Profile B', color: COLORS[1] },
];

async function getProfiles() {
  const { profiles } = await chrome.storage.local.get('profiles');
  return Array.isArray(profiles) ? profiles : DEFAULT_PROFILES;
}
async function setProfiles(profiles) {
  await chrome.storage.local.set({ profiles });
}
async function getTabMap() {
  const { tabs } = await chrome.storage.session.get('tabs');
  return tabs || {};
}
async function setTabMap(tabs) {
  await chrome.storage.session.set({ tabs });
}

// Tabs that still exist, grouped by profile id ("main" for Main).
async function openTabs() {
  const map = await getTabMap();
  const live = {};
  let changed = false;
  for (const [tabId, profile] of Object.entries(map)) {
    try {
      const tab = await chrome.tabs.get(Number(tabId));
      if (!tab.url || !tab.url.startsWith(WA)) throw new Error('navigated away');
      const key = profile || 'main';
      (live[key] = live[key] || []).push(Number(tabId));
    } catch (_) {
      delete map[tabId];
      changed = true;
    }
  }
  if (changed) await setTabMap(map);
  return live;
}

async function focusTab(tabId) {
  const tab = await chrome.tabs.update(tabId, { active: true });
  await chrome.windows.update(tab.windowId, { focused: true });
}

async function openProfile(id) {
  const live = await openTabs();
  const existing = live[id];
  if (existing && existing.length) {
    await focusTab(existing[0]);
    return { focused: existing[0] };
  }
  const tab = await chrome.tabs.create({ url: WA + '#wamp=' + id });
  return { created: tab.id };
}

async function wipeProfile(id) {
  if (id === 'main' || !ID_RE.test(id)) throw new Error('Only extra profiles can be wiped here.');
  const live = await openTabs();
  if (live[id] && live[id].length) await chrome.tabs.remove(live[id]);
  await chrome.tabs.create({ url: WA + '#wamp=' + id + '&wampAction=wipe' });
  return { ok: true };
}

async function addProfile(name) {
  const profiles = await getProfiles();
  const clean = String(name || '').trim().slice(0, 40);
  if (!clean) throw new Error('Give the profile a name.');
  let base = clean.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 24) || 'profile';
  if (!/^[a-z0-9]/.test(base)) base = 'p' + base;
  let id = base;
  for (let i = 2; profiles.some((p) => p.id === id) || id === 'main'; i++) id = base + '-' + i;
  profiles.push({ id, name: clean, color: COLORS[profiles.length % COLORS.length] });
  await setProfiles(profiles);
  return { id };
}

async function removeProfile(id) {
  const profiles = await getProfiles();
  await setProfiles(profiles.filter((p) => p.id !== id));
  return { ok: true };
}

async function handle(msg, sender) {
  switch (msg && msg.type) {
    case 'tab-profile': {
      if (!sender.tab) return null;
      const map = await getTabMap();
      map[sender.tab.id] = msg.profile || null;
      await setTabMap(map);
      if (!msg.profile) return { name: 'Main', color: '#6b7280' };
      const p = (await getProfiles()).find((x) => x.id === msg.profile);
      return p ? { name: p.name, color: p.color } : { name: msg.profile, color: '#6b7280' };
    }
    case 'list':
      return { profiles: await getProfiles(), open: await openTabs() };
    case 'open':
      return openProfile(msg.id);
    case 'wipe':
      return wipeProfile(msg.id);
    case 'add':
      return addProfile(msg.name);
    case 'remove':
      return removeProfile(msg.id);
    default:
      return null;
  }
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  handle(msg, sender).then(
    (res) => sendResponse(res),
    (err) => sendResponse({ error: String((err && err.message) || err) }),
  );
  return true; // async response
});

chrome.tabs.onRemoved.addListener(async (tabId) => {
  const map = await getTabMap();
  if (tabId in map) {
    delete map[tabId];
    await setTabMap(map);
  }
});
