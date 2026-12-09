# ProfileDeck

[![CI](https://github.com/sairamsrujan/profiledeck/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/sairamsrujan/profiledeck/actions/workflows/ci.yml)

A Chrome extension (Manifest V3) that runs several WhatsApp Web accounts at the same time in
one Chrome profile, each in its own tab.

Not affiliated with, endorsed or sponsored by WhatsApp or Meta.

## How it works (short)
A script runs in each web.whatsapp.com tab before WhatsApp's own code and gives the tab's
profile its own copy of the site's storage by prefixing every storage name
(`wawc` → `wamp:<profile>:wawc`): IndexedDB, localStorage, sessionStorage, Cache Storage,
Web Locks, BroadcastChannel and the private file system (OPFS), also inside WhatsApp's workers. A plain WhatsApp tab is the
**Main** profile, which keeps the real names and can't see or delete other profiles' data.
Details, including what the isolation does and doesn't protect against:
[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md). Background: [docs/PLAN.md](docs/PLAN.md) §5 and
[docs/PHASE0-SPIKE.md](docs/PHASE0-SPIKE.md).

## Develop
```bash
npm install
npx playwright install chromium   # once, for the e2e tests
npm run dev                       # Chrome with the extension and hot reload
npm run build                     # → .output/chrome-mv3 (Load unpacked in chrome://extensions)
```

## Test
| Command | What it does |
|---|---|
| `npm run typecheck` | Strict TypeScript |
| `npm run lint` | oxlint (correctness + suspicious, React hooks, a11y) |
| `npm test` | Unit tests (Vitest): naming, worker init rewriting, profile data, titles, tab icon, saved names, every locale file matches English (keys, placeholders, store limits) |
| `npm run test:e2e` | Builds, then drives the real extension in Chromium against a local mock of WhatsApp Web (served at `https://web.whatsapp.com` inside the test browser only): isolation of every storage API (including OPFS) and worker type, Main protection, fail-closed paths, popup/settings flows, tabs, groups, badge, tab icons, notifications, Open all, restoring earlier profiles, removal |
| `npm run check:whatsapp` | Opens the **real** public WhatsApp Web login page as Main + 2 profiles (no account, nothing sent) and checks each boots with isolation |
| `npm run check` | typecheck + lint + unit + e2e |

Real accounts can't be automated: before each release run [docs/QA-CHECKLIST.md](docs/QA-CHECKLIST.md).

## Release
```bash
npm run icons          # after changing assets/icon.svg
npm run store-assets   # store screenshots + promo tile → store-assets/
npm run zip            # → .output/profiledeck-<version>-chrome.zip
```
Step-by-step publishing: [docs/RELEASE-GUIDE.md](docs/RELEASE-GUIDE.md).
Listing text, permission justifications and the privacy form answers:
[docs/STORE-LISTING.md](docs/STORE-LISTING.md). Privacy policy: [docs/PRIVACY.md](docs/PRIVACY.md).

## Languages
English is the source (`public/_locales/en/messages.json`); Spanish, Brazilian Portuguese, Hindi
and Indonesian sit next to it. To add a language, copy the English file to
`public/_locales/<code>/messages.json` and translate each `message`, keeping every `$NAME$`-style
placeholder. `npm test` fails if a locale misses a key, changes a placeholder or breaks a
Chrome Web Store length limit. Store descriptions per language:
[docs/STORE-LISTING-TRANSLATIONS.md](docs/STORE-LISTING-TRANSLATIONS.md).

## Layout
```
src/
  entrypoints/   background, isolation (MAIN world), bridge (isolated world), worker-core,
                 popup/, options/, welcome/, privacy/
  isolation/     the storage-renaming engine (shared by page and workers)
  page/          MAIN-world bootstrap, halt page, in-page profile label
  background/    profile store, tabs, groups, badge, removal
  shared/        constants, messages, profile model, i18n
  ui/            React components and styles
public/          icons, _locales/<lang>/messages.json (en, es, pt_BR, hi, id), worker preludes
tests/unit/      Vitest
tests/e2e/       Playwright suites and the mock WhatsApp site
spike/           Phase 0 prototype (reference only)
```

## Licence
There is no licence yet, so all rights are reserved: you can read the code here, but not
copy, change or redistribute it.
