# ProfileDeck architecture

How the extension works, where each part runs, what it trusts, and why it's built this way.
For the product plan see [PLAN.md](PLAN.md); for the feasibility spike see
[PHASE0-SPIKE.md](PHASE0-SPIKE.md).

## 1. The problem in one paragraph

A browser keeps one set of storage per site (per *origin*). WhatsApp Web keeps its login and
message cache in that storage (IndexedDB databases such as `wawc` and `signal-storage`, plus
localStorage, Cache Storage, Web Locks and BroadcastChannel), so a second account in a second
tab would overwrite or take over the first. Chrome has no "containers" API that would give a
tab its own copy. ProfileDeck gives each tab one by **renaming** every storage name the page
uses: in profile `p1a2b3c4`, `wawc` becomes `wamp:p1a2b3c4:wawc`, but WhatsApp still sees `wawc`.

## 2. Parts and where they run

| Part | File(s) | Runs in | Job |
|---|---|---|---|
| Isolation engine | `src/entrypoints/isolation.content.ts` → `src/page/main-world.ts`, `src/isolation/*` | Every web.whatsapp.com frame, **MAIN world** (the page's own JavaScript), `document_start` | Decide the tab's profile, wrap the storage APIs, hook WhatsApp's workers, fail closed, keep diagnostics |
| Worker prelude | `public/worker/prelude-{module,classic}.js` → `src/entrypoints/worker-core.ts` | Inside WhatsApp's web workers, before WhatsApp's scripts | Install the same renaming inside the worker |
| Bridge | `src/entrypoints/bridge.content.ts`, `src/page/*` | Top frame of web.whatsapp.com, **isolated world** (extension APIs available, page JS not shared) | Talk to the background; title prefix, unread count, page label, tab icon |
| Background | `src/entrypoints/background.ts`, `src/background/*` | MV3 service worker | Profile registry, tab ↔ profile map, tab groups, badge, shortcuts, data removal |
| Extension pages | `src/entrypoints/{popup,options,welcome,privacy}`, `src/ui/*` | `chrome-extension://` pages (React 19) | Create, open, rename, reorder, remove profiles; settings |

```
Popup / Settings / Welcome (React) ──runtime messages──► Background service worker
                                                           storage.local:   profiles, settings
                                                           storage.session: tab map, wipe permits
                                                                 ▲
                                                                 │ 6 "page" message types
┌── web.whatsapp.com tab ────────────────────────────────────────┼─────────────────┐
│  Bridge (isolated world)  ─────────────────────────────────────┘                 │
│        ▲ ▼  CustomEvents on document, JSON-string details                        │
│  Isolation engine (MAIN world, before any WhatsApp script)                       │
│        │ rewrites the worker start message                                       │
│        ▼                                                                         │
│  WhatsApp worker: prelude → worker-core.js (renaming) → WhatsApp's own scripts   │
└──────────────────────────────────────────────────────────────────────────────────┘
```

## 3. How a tab knows its profile

1. The background opens `https://web.whatsapp.com/#wamp=<profile id>`.
2. At `document_start` the MAIN-world script reads the marker, saves the id under a reserved
   sessionStorage key (sessionStorage belongs to one tab and survives reloads), and removes the
   marker from the address bar with `history.replaceState`. All of this happens before
   WhatsApp's first script runs.
3. On a reload it reads the saved id. A tab without a marker or a saved id is **Main**:
   WhatsApp's real, unprefixed storage, so an existing WhatsApp Web login keeps working.
4. An invalid id stops the page with an error instead of guessing (fail closed).

## 4. The renaming

`makeNamer()` (`src/isolation/naming.ts`) returns three functions:

- `toInner(name)`: page name → real storage name (`wawc` → `wamp:<id>:wawc`).
- `toOuter(name)`: real name → page name, or `null` if the name belongs to someone else
  (another profile, or Main). Everything with a `null` outer name is invisible to the page.
- `isForeign(name)`: only for Main. True for `wamp:*` names, which Main may not open or delete.

A profile tab prefixes *every* name it's given, so even a page name that looks like another
profile's (`wamp:other:x`) stays inside its own profile (`wamp:mine:wamp:other:x`).

Main keeps the real names but runs in **protective mode**: every `wamp:*` name is hidden from
it and can't be deleted by it. This matters because WhatsApp's login page deletes about 20
databases to clean up; without protection that would wipe every profile.

| API | How it's wrapped | Page | Worker |
|---|---|---|---|
| IndexedDB | `open`, `deleteDatabase`, `databases()`, `IDBDatabase.name` | ✓ | ✓ |
| localStorage / sessionStorage | A `Proxy` per storage area, plus patched `Storage.prototype` methods and `storage` events | ✓ | (not in workers) |
| Cache Storage | `open`, `has`, `delete`, `keys`, `match` | ✓ | ✓ |
| Web Locks | `request`, `query`, `Lock.name` | ✓ | ✓ |
| BroadcastChannel | Constructor and `name` (profiles only; channels hold no data) | ✓ | ✓ |
| OPFS (private files) | Profile: `getDirectory()` returns its own folder. Main: `wamp:*` entries hidden | ✓ | ✓ |
| Push | Profiles can't read or replace the site's single push subscription (Main owns it) | ✓ | — |
| Notifications | Title prefixed with the profile label | ✓ | — |
| Same-origin iframes | Isolated before page code can use them (`src/isolation/frames.ts`) | ✓ | — |

Wrapped functions keep their `name`, `length`, `instanceof` behaviour, static members and
subclassing (`src/isolation/patch.ts`), so code that inspects them sees what it expects.

## 5. Workers: the hard part

Extension content scripts **don't run inside web workers**, and WhatsApp's backend runs in
one. WhatsApp's Content Security Policy also forbids `blob:` workers, so the extension can't
wrap a worker in its own code. What works instead:

1. The page wraps the `Worker` constructor. For WhatsApp's own loaders
   (`/static_resources/webworker…/init_script/`) it gives the worker a per-profile name, so
   each profile gets its own "kill-switch" lock and two profiles never take each other over.
2. WhatsApp's first message to the worker lists the scripts it should load
   (`ww-hrp-init` → `rsrcMap`, or `sr-init` → `bundleUrl` for helper workers).
   `rewriteInit()` (`src/isolation/rewrite-init.ts`) points every script at an
   extension-hosted prelude: `chrome-extension://<id>/worker/prelude-module.js?p=<profile>&next=<real URL>`.
3. The prelude loads `worker-core.js`, installs the renaming inside the worker, then loads the
   real script. The classic prelude can't read its own URL, so it reads it from the V8 stack
   trace (`Error.prepareStackTrace`).
4. **Fail closed:** if the start message doesn't have the expected shape, the message is never
   sent. The worker doesn't start, rather than running on shared storage.

The prelude files are `web_accessible_resources` for web.whatsapp.com only.

## 6. Background state

- `storage.local` → `state`: the profile list and settings. Every read goes through
  `migrate()` (`src/shared/profiles.ts`), which turns anything stored into a valid state and
  never throws. Writes run one at a time through a promise queue (`src/background/store.ts`),
  so two quick changes never overwrite each other.
- `storage.session` → the tab ↔ profile map, unread counts, health verdicts, wipe permissions
  and the last storage scan. Session storage survives MV3 service-worker restarts but not a
  browser restart, which is exactly the life of a tab id.
- **Removing a profile** closes its tabs, then opens a background tab at
  `#wamp=<id>&wampAction=wipe`. That page stops before WhatsApp runs, asks the background
  whether this wipe was really requested (a permission with an expiry in `storage.session`),
  deletes only `wamp:<id>:*` data, and reports back. A wipe that finishes after Chrome
  restarted the service worker still completes; one that times out leaves the profile listed.

## 7. Messages and trust boundaries

```
WhatsApp page scripts ─┐
                       ├─ CustomEvents on document ─► Bridge ─ runtime messages ─► Background
Isolation (MAIN world) ┘   (anyone in the page can                (checked in
                            send or read these)                    background/requests.ts)
Extension pages ──────────────────── runtime messages ──────────────────────────► Background
```

The background checks every message before acting on it (`src/background/requests.ts`):

1. **Extension id:** the sender is this extension (there's no `externally_connectable`).
2. **Shape:** `parseRequest()` accepts only the known message types with the expected field
   types. Text and lists that come from a page are cut to fixed limits (`LIMITS`), counts
   are clamped. Anything else gets `invalid-message`.
3. **Sender:** `senderKind()` tells a WhatsApp tab's top frame from an extension page by URL.
   WhatsApp tabs may send only the six page messages (`tab-hello`, `tab-unread`,
   `tab-status`, `wipe-check`, `wipe-done`, `tab-inventory`). Only extension pages may read or
   change profiles and settings. Anything else gets `forbidden`.

On the page side, the bridge accepts only the **first** profile announcement, which the
isolation script makes before any WhatsApp script exists. Later announcements are ignored.

## 8. Threat model

**What the isolation is:** namespacing, so that cooperative site code in one profile never
reads, overwrites or deletes another profile's data **by accident**.

**What it is not:** a security sandbox. All profiles share one origin. Code that *wants* to
cross profiles can do it, for example from a worker the hook doesn't recognise (left
unhooked by design and listed in the diagnostics), or by reaching unwrapped built-ins in a
fresh JavaScript realm. **Chrome profiles are the real security boundary.** Use them if the
accounts must be protected from each other.

| Threat | Covered? | How |
|---|---|---|
| WhatsApp's own clean-up (logout, login page) deleting other profiles' data | Yes | Main's protective mode; profiles only see their own names |
| Two profiles' workers taking each other over | Yes | Per-profile worker names → per-profile kill-switch locks |
| A worker starting without isolation | Yes | Fail closed: the start message is withheld |
| A crafted link (`#wamp=x&wampAction=wipe`) deleting data | Yes | The wipe page asks the background, which only allows wipes it started |
| A page script sending malformed or huge reports | Yes | Shape checks and caps in `requests.ts` (e2e: "Messages from the page are checked") |
| A WhatsApp tab asking the background to delete or change profiles | Yes | Per-sender message permissions |
| A page script sending a **well-formed but false** health report | **No, by design** | The bridge can't tell page scripts from the isolation script (both use DOM events). Verdicts are only displayed, never acted on |
| Malicious code running in web.whatsapp.com reading another profile | **No** | Not a sandbox (see above) |
| Other extensions, malware, or someone with access to the Chrome profile | **No** | Out of scope for any extension |

**Privacy:** the extension makes no network requests. Storage scans report counts only, never
content. The diagnostics report scrubs every run of 7+ digits, which removes phone numbers.
Details: [PRIVACY.md](PRIVACY.md).

## 9. Key decisions

| Decision | Why | Alternatives considered |
|---|---|---|
| Rename storage per tab (Architecture A) | All accounts live at once, with their own notifications and unread counts | B: swap one account's data in and out (only one live at a time). C: iframes or a side panel (WhatsApp forbids framing, and extension iframes share the site's storage anyway) |
| MAIN world at `document_start` | The renaming must exist before WhatsApp's first storage call | Isolated world can't wrap the page's built-ins |
| sessionStorage for the tab's profile | Per tab, survives reloads, gone when the tab closes | URL marker only (lost on reload); background lookup (asynchronous, too late at `document_start`) |
| Fail closed everywhere | The worst outcome is a profile running on another account's storage. A stopped page is better | Falling back to shared storage |
| Main keeps the real names | Existing users keep their login, no migration | Making every tab a profile |
| Hand-written message checks | No dependency, same style as `migrate()`, small bundle | Zod or Valibot schemas |
| oxlint | typescript-eslint doesn't support TypeScript 7 yet | ESLint |

### Open decision: `maskToString()`

`maskToString()` (`src/isolation/patch.ts`) makes every wrapped function report
`function open() { [native code] }` from `toString()`, like a real built-in. No reason was
recorded when it was written. The plausible one is that some libraries test whether a built-in
is native by reading its source text, and might take a different code path if it isn't. The
e2e check "wrapped APIs still look native" asserts it.

**Experiment, 2026-12-09:** the live check against the real login page (Main + 2 profiles)
passed with masking switched off. Both profiles' workers were hooked and isolated, with green
verdicts. So **the login page doesn't need it.** Whether logged-in WhatsApp does is unknown.

**Recommendation:** run the real-account QA once on a build with masking off. If everything
passes, remove it (simpler code, and it can't be mistaken for hiding the extension). If
something breaks, keep it and record what broke here.

## 10. Known limitations

- WhatsApp's "offline" push notifications work for Main only: a site has one push subscription.
- Each profile is a linked device; WhatsApp allows 4 per phone number.
- Each profile is a full WhatsApp tab, and memory grows with each one.
- A profile's WhatsApp data stays in Chrome after uninstalling unless the profile is removed
  first (`PRIVACY.md` says how to clear it).
- Chrome 111+ only (`world: 'MAIN'` content scripts).
- WhatsApp can change its worker protocol at any time. The extension then stops profile tabs
  (fail closed) until it's updated. `npm run check:whatsapp` is the early warning.
