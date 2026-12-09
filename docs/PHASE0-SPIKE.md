# Phase 0: Feasibility spike

**Question:** can one Chrome profile run several WhatsApp Web accounts at the same time, each in
its own tab, by giving every tab its own copy of WhatsApp's browser storage?

**Status (2026-12-05):** everything that can be tested without an account **passes**.
The logged-in tests below need your two WhatsApp numbers.

> **Update 2026-12-06:** the real extension is now built (`npm run build` → `.output/chrome-mv3`).
> For real-account testing, load that folder instead of `spike/extension` and follow
> [QA-CHECKLIST.md](QA-CHECKLIST.md), which covers everything below plus the new features.

---

## 1. What was verified automatically

### Mock site: 34/34 checks pass (`spike/harness`, `npm run test:mock`)
The local mock copies WhatsApp's storage use, its worker loaders (v4 module, v4 classic, v1
helper) and its security headers (no `blob:` scripts, `COEP: require-corp`). Checked:

- The profile marker is read and removed from the address bar, and it survives reloads
- IndexedDB, localStorage, sessionStorage, Cache Storage: same names, separate data per profile
- `databases()`, `db.name`, `Object.keys(localStorage)`, `key(i)`, `length`, property access all
  look normal to the page
- Storage events reach only tabs of the same profile
- Web Locks and BroadcastChannel are separate per profile (so no "tab taken over")
- Worker storage is isolated in all three loader types. Two profiles' workers with the
  *same name* don't kick each other out
- Main's `clear()` / `deleteDatabase()` can't touch other profiles
- Profiles can't read or replace the site's push subscription
- A malformed worker init message is blocked: the page fails closed and never falls back to shared storage
- Wipe deletes one profile's data only, without running WhatsApp

### Live WhatsApp Web, no account (`npm run check:whatsapp`)
Main + Profile A + Profile B open **at the same time**, all three show the QR code:

| | Main | Profile A | Profile B |
|---|---|---|---|
| QR code shown | ✅ | ✅ | ✅ |
| Backend worker (209 scripts) loaded through our prelude | n/a | ✅ | ✅ |
| Search worker (`WAWebFtsWorkerBundle`) isolated | n/a | ✅ | ✅ |
| Performance worker (`RSTWebWorker`) isolated | n/a | ✅ | ✅ |
| Own databases / localStorage keys / caches / locks | 8 / 11 / 2 / 1 | 8 / 11 / 1 / 1 | 8 / 11 / 1 / 1 |
| Workers left unhooked | n/a | none | none |

On the login page WhatsApp deletes about 20 databases to clean up. Without the Main tab's
protection, that would wipe every other profile.

---

## 2. How it works (short version)

1. The popup opens `https://web.whatsapp.com/#wamp=<id>`. Before any WhatsApp script runs, the
   extension reads `<id>`, remembers it for that tab and removes it from the address bar.
2. In that tab, every storage name gets a prefix: `wawc` → `wamp:<id>:wawc`. That covers
   IndexedDB, localStorage, sessionStorage, Cache Storage, Web Locks and BroadcastChannel.
3. WhatsApp's workers load their scripts from a list the page sends them. The extension routes
   each script through a small "prelude" file that installs the same prefixes inside the worker
   first. If the prelude can't load, the worker fails to start, so it never runs on shared storage.
4. A plain WhatsApp tab is **Main**: real names, but every `wamp:*` item is hidden from it and
   protected from deletion.

### Design decisions found during the spike
- **Service worker:** `/sw.js` is shared by all tabs. Its `sw` database stays **per profile on the
  page side**, so a profile can never change Main's service-worker state. The worst case for a
  profile is a cache miss (stickers, profile pictures), which falls back to the network. *Needs
  the media tests below.*
- **Offline push notifications:** a site has only one push subscription, and Main owns it. Profiles
  get notifications **while their tab is open**, but not WhatsApp's "offline" push.
- **Tab titles:** profile tabs show `[Name] WhatsApp`.

---

## 3. Your part: test with real accounts

### Before you start
- **Use a separate Chrome profile** for testing (Chrome menu → profile icon → *Add*). Your
  normal WhatsApp Web session then stays completely untouched.
- You need **two WhatsApp numbers** (two phones, or one phone with two accounts). Each profile
  becomes a *linked device* of that number.
- Nothing is sent anywhere. The "Copy report" button only copies storage names, with every long
  number replaced by `#`. It never includes messages, contacts or phone numbers.

### Install the spike
1. In the test Chrome profile, open `chrome://extensions`.
2. Turn on **Developer mode** (top right).
3. Click **Load unpacked** and choose the folder `spike/extension` in this project.
4. Pin the extension (puzzle icon → pin). Its popup lists **Main**, **Profile A** and **Profile B**.

### Tests
At each ✱, click the small pill in the bottom-left of that tab, then **Copy report**, and paste
it into the chat.

| # | Test | Expected |
|---|---|---|
| 1 | Popup → **Open** Profile A → link phone 1 (WhatsApp → Linked devices → Link a device) | Chats load. Pill dot is **green** ✱ |
| 2 | Popup → **Open** Profile B → link phone 2 | Chats load. A stays connected, no "use here" message ✱ |
| 3 | Send a message *to* each account from another phone, and send one *from* each tab | Each message shows up only in the right tab |
| 4 | Reload both tabs | Both stay logged in to the right account |
| 5 | Media in each tab: photo, **video (play it)**, voice note (record + play), document, sticker, a status | All work ✱ (note anything that doesn't) |
| 6 | Notifications: view tab B, get a message on A | A notification appears for A |
| 7 | Quit Chrome completely, reopen, open both profiles from the popup | Both still logged in (no QR) |
| 8 | Leave both tabs open for about 24 h | Both still connected the next day ✱ |
| 9 | In Profile B: WhatsApp menu → **Log out**. Then reload Profile A | B shows the QR code; A is still logged in |
| 10 | Popup → **Wipe** Profile B | Page lists deleted databases; opening B shows a fresh QR |

When you're done, you can remove the test devices on each phone (WhatsApp → Linked devices).

### If something goes wrong
- The worst case is a profile needing its QR code scanned again. Messages live on the phone.
- A **red** pill means the profile detected a problem and stopped. Copy the report and send it.
- To remove everything: Wipe each profile in the popup, then remove the extension.

---

## 4. Running the automated checks yourself

```bash
cd spike/harness
npm install
npx playwright install chromium
npm run test:mock
npm run check:whatsapp
```

`check:whatsapp` only opens the public login page and never logs in. Add `HEADED=1` in front to
watch it.

---

## 5. Go / no-go

| Outcome of section 3 | Decision |
|---|---|
| Tests 1–9 pass | **Go:** Architecture A. Start Phase 1 (proper project setup) |
| Only media (5) or notifications (6) misbehave | Go, with a targeted fix for the service worker in Phase 2 |
| Accounts kick each other out or log out (2, 4, 7, 9) | Investigate with the reports; fall back to Architecture B if it can't be fixed |
