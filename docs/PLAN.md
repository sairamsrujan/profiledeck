# Multi-Profile Extension for WhatsApp Web — Project Plan

> Product name: **ProfileDeck** (decided 2026-12-06). The name must never contain "WhatsApp" (see §9).
> Status: **v1.1 built** (see [CHANGELOG.md](../CHANGELOG.md)): v1.0 plus the profile tab
> icon (a v1.0 item that had been left out), Open all, a next-profile shortcut, restoring
> profiles from an earlier install, and OPFS isolation. Every automated check passes. Before
> submission it still needs the real-account QA ([QA-CHECKLIST.md](QA-CHECKLIST.md)) and your
> store account ([STORE-LISTING.md](STORE-LISTING.md)).
> Last updated: 2026-12-07

---

## 1. Goal

A Chrome extension that lets one person use **several WhatsApp accounts in one Chrome
profile**, each in its own tab, **all signed in and receiving messages at the same time**,
without Chrome profiles, incognito windows or a second browser.

What makes it worth installing:

- **Simple:** click a profile and its WhatsApp tab opens. You link each account once with a QR code.
- **Live:** every profile stays connected, with its own notifications and unread count.
- **Private:** the extension never reads, sends or uploads messages. It has no servers or analytics, and all data stays in the browser.
- **Safe for accounts:** it has no automation and no bulk messaging, so it never does anything that WhatsApp's anti-spam systems punish.

---

## 2. What already exists

| Product | How it works | Weak spots we can beat |
|---|---|---|
| **Chrome profiles / Incognito / a second browser** | Native and fully isolated | Separate windows, clumsy switching, Incognito loses the session on close |
| **SessionBox** (extension) | General "multi-login for any site" | Not focused on WhatsApp, freemium upsell, general-purpose permissions |
| **ChatPanel** (extension) | Side-panel sidebar for WhatsApp, Telegram and Discord, multi-account | Has to strip WhatsApp's anti-framing headers (see §3) and asks for broad scope |
| **"WhatsApp Web Multiple Sessions"**-type extensions | Several WhatsApp tabs | Usually lightly maintained; uses WhatsApp's name in the extension name, which is a trademark risk |
| **Ferdium / Rambox / Franz** (desktop apps) | Electron apps with a separate storage partition per account | A whole separate app instead of the browser you already use |
| **Antidetect browsers** (Multilogin, GoLogin, BitBrowser) | Fingerprint-isolated browser profiles | Aimed at bulk marketing, paid, and carries ban risk |
| **Official WhatsApp** | The phone app supports 2 accounts | **WhatsApp Web still allows 1 account per browser.** This gap is what we fill |
| **Firefox Multi-Account Containers** | Native storage containers | Firefox only; Chrome has no container API (a future port target, §10) |

**Our angle:** a focused, polished, privacy-first tool for WhatsApp Web that uses minimal
permissions, works with Chrome's own tabs (tab groups, colours, keyboard shortcuts), and has no
upsell traps. Malicious WhatsApp extensions are a known problem (131 spam-automation clones were
reported in Oct 2025), so a trustworthy, open source "does one thing" tool helps us stand out.

---

## 3. What I checked on the live WhatsApp Web (2026-12-05)

I inspected `web.whatsapp.com` and its 13 MB of JS bundles without logging in.

| Finding | Why it matters |
|---|---|
| The session lives in **IndexedDB** databases: `wawc`, `wawc_db_enc` (local encryption keys, stored as `CryptoKey` objects), `signal-storage`, `model-storage`, `offd-storage`, `worker-storage`, `status-storage`, `sw`, `persisted_queues`, `guest-events-storage`, `pb_detect`, `AsyncStorage`… plus `localStorage` | One browser origin means one shared set of databases, which is why only one account fits today. Isolation has to cover all of these |
| The connection runs in a **dedicated Web Worker** ("WAWebBackendWorker" / comms worker) | Extension content scripts **cannot run inside workers**. This is the hardest part (§5.4) |
| It uses **Web Locks**: `…-kill-switch-lock` with `steal: true` → "tab taken over" | Two WhatsApp tabs fight over this lock. We must give each profile its own lock names |
| **BroadcastChannel** (Dexie DB library) | Cross-tab messages must be split per profile |
| **Service worker** `/sw.js` with its own `sw` database, plus Cache Storage | A single service worker is shared by every tab. It needs testing with media (images, video, voice notes) |
| CSP `worker-src` only allows WhatsApp's own worker URLs, **no `blob:`** | We cannot wrap WhatsApp's worker in a blob that loads our code first |
| A separate CSP header: `frame-ancestors https://*.whatsapp.com` | WhatsApp **cannot be framed** (side panel, iframe) unless we strip its whole security header. **Ruled out** |
| Chrome rule: when an extension page iframes a site it has host permission for, the iframe shares that site's normal storage | The iframe approach would not isolate accounts anyway |
| COEP `require-corp`, COOP `same-origin-allow-popups` | Constrains how extension files can be loaded into the page/worker (part of the spike) |

The built-in test browser here gets WhatsApp's "update your browser" page because of its user
agent, so **logged-in behaviour has to be tested in your real Chrome with real accounts**
(Phase 0).

---

## 4. Architecture options

### A. Live profiles with per-tab storage namespacing — **recommended**
A script runs in the page's own JavaScript context (`world: "MAIN"`, at `document_start`)
before any WhatsApp code. It renames every storage key: in profile "work",
`indexedDB.open("signal-storage")` actually opens `wamp:work:signal-storage`, and the same goes
for localStorage, Web Locks, BroadcastChannel and Cache Storage. Each tab therefore sees its own
private copy of WhatsApp's storage, and every profile runs at the same time.
- ✅ The best experience: all accounts live, notifications and unread counts for each
- ⚠️ Must also reach WhatsApp's backend worker (§5.4). **This is what the Phase 0 spike proves**
- ⚠️ When WhatsApp changes its internals we may need fast updates. Mitigated by renaming *everything* generically instead of a hard-coded list of names, plus a self-test (§5.5)

### B. Session switcher — **fallback if A's worker problem can't be solved**
Only one account is live at a time. Switching closes WhatsApp, copies its databases into
per-profile slots inside the same origin (copying in place keeps the `CryptoKey` encryption keys
intact), restores the other profile's copy and reloads the tab.
- ✅ WhatsApp's code runs completely unmodified, so it is less fragile
- ❌ No notifications for inactive accounts; each switch takes seconds; the message cache can be hundreds of MB

### C. WhatsApp inside a side panel or iframes — **rejected**
Needs WhatsApp's `frame-ancestors` CSP removed (the whole header goes, weakening its security),
and an extension-page iframe does not get separate storage anyway.

### D. Chrome profiles — not an extension; it is what users are trying to avoid.

---

## 5. How Architecture A works

```
┌──────────────── Chrome (one profile) ────────────────────────────────────┐
│  Popup / Options (React)          Background service worker              │
│  • profile list, unread badges ◄──► • profile registry (storage.local)   │
│  • add / rename / colour / delete   • tab ↔ profile map (storage.session)│
│                                     • tab groups, toolbar badge, hotkeys │
│                                              ▲  runtime messages         │
│  ┌── Tab: web.whatsapp.com (profile "Work") ─┼─────────────────────────┐ │
│  │  bridge.content.ts (isolated world)  ─────┘                         │ │
│  │   • reads unread count from <title> (never message content)         │ │
│  │   • profile badge in page, title prefix, favicon tint               │ │
│  │  isolation.main.ts (MAIN world, document_start)                     │ │
│  │   • indexedDB / localStorage / sessionStorage → "wamp:work:*"       │ │
│  │   • navigator.locks / BroadcastChannel / caches → "wamp:work:*"     │ │
│  │   • Worker hook → same renaming inside the backend worker (§5.4)    │ │
│  │   • Notification titles → "[Work] …"                                │ │
│  └─────────────────────────────────────────────────────────────────────┘ │
│  ┌── Tab: web.whatsapp.com (profile "Personal") … same, "wamp:personal:*" │
└──────────────────────────────────────────────────────────────────────────┘
```

### 5.1 How a tab knows its profile
1. The background opens `https://web.whatsapp.com/#wamp-profile=<id>`.
2. At `document_start` the MAIN-world script reads the marker, saves it under a reserved
   `sessionStorage` key (sessionStorage belongs to one tab and survives reloads), and removes the
   marker from the address bar with `history.replaceState`, all before WhatsApp boots.
3. On a reload it reads the saved key. A plain `web.whatsapp.com` tab is the **"Main"**
   profile, so the user's existing session keeps working with no migration.

### 5.2 What gets renamed per profile
- `indexedDB.open / deleteDatabase / databases()`: databases get a prefix, and the list only
  shows the current profile's own databases
- `localStorage`, `sessionStorage`: keys get a prefix; `clear()`, `key()`, `length` and `storage`
  events are limited to the profile's own keys
- `navigator.locks.request / query`, `new BroadcastChannel(name)`, `caches.*`: names get a prefix
- `document.cookie`: only if the spike shows cookies matter for the session

### 5.3 Protecting the Main profile
A plain WhatsApp tab also gets a **protective** patch. When it logs out, WhatsApp may call
`localStorage.clear()` or delete every database, which would **wipe every other profile**. In the
Main tab, `clear()` / `databases()` / `deleteDatabase()` ignore and protect `wamp:*` names.

### 5.4 The backend worker (the hard part, settled by the spike)
> **Spike result:** approach 2 works on live WhatsApp Web. All three workers (backend, search,
> performance) load through the extension prelude, in module and classic mode, under WhatsApp's
> CSP and COEP. Details: [PHASE0-SPIKE.md](PHASE0-SPIKE.md).

In order, try:
1. **Measure:** after linking two profiles, check whether un-prefixed databases or locks get
   created. That tells us exactly what the worker touches.
2. **Worker hook:** in the page, wrap the `Worker` constructor. Tag the worker with its profile
   (through its `name` option) and catch the first message, which carries the `bundleUrl` the
   worker will load. Send that load through an extension-hosted prelude
   (`web_accessible_resources`) that installs the same renaming inside the worker and then loads
   the real bundle. Open questions: whether the worker's CSP and COEP allow it.
3. If both fail, **switch to Architecture B.**

### 5.5 Fail closed and self-test
If a profile tab cannot install its patches, the extension **stops the page from loading** and
shows an error, so WhatsApp never boots on shared storage. After load, a self-test checks that
no un-prefixed WhatsApp databases appeared. If any did, it warns the user and asks them to report
it, which is our early warning when WhatsApp changes its internals.

---

## 6. Scope

### v1.0 (MVP)
- Create, rename, recolour (Chrome tab-group colours), add an emoji to, reorder and delete profiles
- Open a profile to get its own tab, or switch to that tab if already open (no duplicates, so no "Use here" conflicts)
- All profiles live at once, with WhatsApp's own notifications prefixed with the profile name
- Unread count for each profile in the popup and a total on the toolbar badge (read from tab titles only)
- Profile badge inside the page, plus a title prefix and favicon tint, so you always know which account you are using
- Optional tab grouping per profile; optional "keep profile tabs from being discarded" (Chrome Memory Saver otherwise pauses them)
- Keyboard shortcuts: open the popup; jump to profile 1–4 (Chrome allows 4 suggested shortcuts, users can add more)
- Delete a profile, including its stored session, with a reminder to also unlink the device on the phone
- First-run onboarding: what the extension does, how to link with a QR code, limits (§8), privacy promise

### Later (v1.x / v2)
- Side panel with a profile list and unread counts (a launcher only, WhatsApp itself can't load there)
- Per-profile notification sound or mute; profile lock with a PIN
- Edge Add-ons release; Firefox port using native containers
- Localisation (English first; then languages that match the audience)
- Only if decided: a paid tier (§12)

### Never
Bulk or scheduled messaging, contact scraping, auto-replies, reading or exporting chats, cloud sync of sessions.

---

## 7. Tech stack & layout

- **WXT** (Vite-based extension framework: MV3, TypeScript, hot reload, builds for Chrome, Edge and Firefox)
- **TypeScript (strict)**, **React** with plain CSS (light/dark) for popup, settings and welcome
- **Vitest** for unit tests of the pure logic (naming, worker-init rewriting, profile data)
- **Playwright** with the unpacked extension against a **local mock "WhatsApp-like" page** that
  uses IndexedDB, Web Locks with `steal`, BroadcastChannel and a Worker the same way the real site
  does. This tests isolation in CI without logging into WhatsApp
- **Manual QA checklist** for the real site with real accounts before every release
- npm, GitHub Actions (typecheck → lint → unit → e2e → zip). Lint is oxlint: typescript-eslint
  does not support TypeScript 7 yet

```
entrypoints/
  background.ts            profile registry, tabs, groups, badge, commands
  isolation.content.ts     MAIN world, document_start: the isolation engine
  bridge.content.ts        isolated world: unread count, page badge, title
  worker-prelude.ts        web-accessible: renaming inside the backend worker
  popup/  options/  onboarding/
src/
  isolation/               idb.ts storage.ts locks.ts broadcast.ts caches.ts workers.ts bootstrap.ts selftest.ts
  profiles/                schema.ts repository.ts colors.ts
  shared/                  messages.ts constants.ts
tests/
  unit/  e2e/  mock-site/
docs/
  PLAN.md  PRIVACY.md  QA-CHECKLIST.md  STORE-LISTING.md
```

---

## 8. Limits to tell users up front

- Each profile is a **linked device** of that WhatsApp account: up to 4 linked devices per phone
  number, and linked devices disconnect if the phone stays offline for about 14 days.
- Each live WhatsApp tab uses a few hundred MB of RAM; 5+ profiles is heavy on low-end machines.
- Each profile keeps its own message cache, so disk use grows with each profile.
- Unofficial tool: WhatsApp updates can occasionally need an extension update.
- WhatsApp's "offline" push notifications (when no tab is open) work for the Main profile only.
  A site gets one push subscription, so other profiles notify while their tab is open.

---

## 9. Permissions, privacy, trademark

**Permissions (minimal):** `storage`, `tabGroups`, and host access to `https://web.whatsapp.com/*`
only. No `<all_urls>`, no `webRequest`, no `cookies`, no `declarativeNetRequest`, no remote code,
no analytics. Narrow permissions also speed up store review.

**Privacy:** the extension makes no network requests of its own. Profile names and colours live
in `chrome.storage.local`. We publish a short privacy policy and keep the source open.

**Trademark (Meta brand guidelines):** WhatsApp's name or logo must not be part of a product
name, combined with other words, or used in a way that implies endorsement. So the name must be
our own, the icon has no WhatsApp logo or green bubble look-alike, and the description may say
"works with WhatsApp Web" plus a clear "not affiliated with WhatsApp or Meta" disclaimer.
Name ideas to check for availability later: *ProfileDeck*, *ChatSwitch*, *TwinTab*.

---

## 10. Roadmap

Every phase ends in something you can load in Chrome and check.

| # | Phase | Deliverable | Done when |
|---|---|---|---|
| **0** | **Feasibility spike** | A small unpacked extension with the isolation layer and a diagnostics log (every database, lock, channel and worker, and which context opened it) | Two real accounts stay live in two tabs for 24 h: reloads, browser restart, send and receive, media (photos, video, voice notes, documents), no "tab taken over". **Go/no-go for A vs B** |
| 1 | Foundation | WXT project, strict TypeScript, lint, unit tests, CI, manifest, placeholder icons | `npm run build` produces a loadable extension; CI green |
| 2 | Isolation engine | `src/isolation/*` with unit tests, mock-site e2e tests, Main-profile protection, fail-closed self-test | Mock site proves 3 profiles + Main never share data; real-site QA passes |
| 3 | Profile manager | Background: registry, open/focus, no duplicates, tab groups, discard protection, delete profile data | Lifecycle e2e tests pass |
| 4 | UI | Popup, page badge, title/favicon, notification prefix, unread badges, hotkeys, options, onboarding | Usable end to end by a non-technical person |
| 5 | Hardening | 5–10 profiles, memory checks, upgrade and migration path, error states, accessibility | Full QA checklist passes on a clean Chrome |
| 6 | Store launch | Name, icon, screenshots (1280×800), promo tile (440×280), listing copy, privacy policy page, permission justifications, data-use form, trader declaration; Edge Add-ons too | Submitted, then approved |
| 7 | After launch | Watch reviews, quick-fix process for WhatsApp updates, Firefox port, optional paid tier | — |

---

## 11. Risks

| Risk | Likelihood | Mitigation |
|---|---|---|
| Backend worker can't be reached | Medium | Spike first; Architecture B fallback |
| WhatsApp update breaks isolation | Medium, recurring | Rename everything generically (no fixed list), fail-closed self-test, fast release pipeline, users can still fall back to Main |
| Two profiles end up sharing storage | Low (with fail-closed) | Messages live on the phone, so the worst case is re-linking with a QR code; self-test prevents it |
| Store rejection | Medium | No WhatsApp name or logo, minimal permissions, working privacy-policy link, clear single purpose |
| Account restrictions | Low | No automation or traffic changes; we only rename storage on the user's own machine |
| RAM with many profiles | Certain at scale | Document it; optional discard protection only where the user wants it |
| Crowded market | — | Stand out on trust, polish and native Chrome tab integration |

---

## 12. Decisions

| Decision | When | Recommendation |
|---|---|---|
| Go with Architecture A, gated by the Phase 0 spike | **Now** | Yes |
| Two WhatsApp accounts (two numbers) for real testing | **Before Phase 0** | Needed; I can't log into WhatsApp myself |
| Product name | Before Phase 6 | **Decided 2026-12-06: ProfileDeck** |
| Free + open source vs freemium | Before Phase 6 | Start free and open source to build trust; decide on paid extras after launch |
| Chrome Web Store developer account ($5 one-time, 2-step verification) | Before Phase 6 | You register it yourself |

---

## Sources

- Chrome docs, storage partitioning and extensions: https://developer.chrome.com/docs/extensions/develop/concepts/storage-and-cookies
- Chrome storage partitioning: https://developer.chrome.com/docs/privacy-sandbox/storage-partitioning
- Chrome Web Store review process: https://developer.chrome.com/docs/webstore/review-process
- Chrome Web Store registration: https://developer.chrome.com/docs/webstore/register
- Review-time PSA (Apr 2026): https://groups.google.com/a/chromium.org/g/chromium-extensions/c/VJ6DcpEn51Y
- Meta WhatsApp brand guidelines: https://www.meta.com/brand/resources/whatsapp/whatsapp-brand/
- Spam-automation extensions (Oct 2025): https://www.malwarebytes.com/blog/news/2025/10/over-100-chrome-extensions-break-whatsapps-anti-spam-rules
- Socket research on the 131 clones: https://socket.dev/blog/131-spamware-extensions-targeting-whatsapp-flood-chrome-web-store
- ChatPanel listing: https://chromewebstore.google.com/detail/afmfhfnbfkfgmhcldpiiiohagikgjmcj
- Multi-account guide (SessionBox, profiles): https://technastic.com/multiple-whatsapp-web-account-chrome/
- WXT framework: https://github.com/wxt-dev/wxt
- Live inspection of `web.whatsapp.com` headers and JS bundles, 2026-12-05 (this session)
