# Progress log

The work is planned in five stages:

1. **Essentials:** version control, CI on GitHub, security fixes at the message boundary,
   a written threat model.
2. **Industry-standard tooling:** Playwright Test, a fake browser API for unit tests,
   coverage, Dependabot and CodeQL.
3. **Testing and reliability:** failure paths, invariants, performance and flakiness runs.
4. **Production readiness:** testing and security docs, a release workflow.
5. **Final review:** a demo and a last check that every doc matches the code.

Each entry records what was done, how it was verified, and what is still open. Numbers come
from real runs on the dates given.

## Stage 1: Essentials (started 2026-12-09, branch `stage-1/essentials`)

### Done

| Task | Result | Verified by |
|---|---|---|
| Version control | Git repository; baseline commit of 1.1.0 on `main`; Stage 1 work on `stage-1/essentials` in small commits | `git log` |
| Public repository | https://github.com/sairamsrujan/profiledeck; `main` holds the 1.1.0 baseline, and Stage 1 is [pull request #1](https://github.com/sairamsrujan/profiledeck/pull/1); CI badge in the README | GitHub |
| CI green on GitHub | First runs on 2026-12-09, all passing on Ubuntu: typecheck, lint, unit tests, e2e checks and the extension zip. The 1.1.0 baseline on `main`: 56 unit, 71 e2e. Stage 1: 79 unit, 75 e2e. About 1 minute per run | [Baseline run](https://github.com/sairamsrujan/profiledeck/actions/runs/48262180587), [Stage 1 run](https://github.com/sairamsrujan/profiledeck/actions/runs/48262299538) |
| Per-sender message permissions | WhatsApp tabs may send only the 6 page messages; only extension pages may read or change profiles and settings (`src/background/requests.ts`) | 23 new unit tests (`tests/unit/requests.test.ts`); a compile-time check fails the build if a message type is missing from the lists (tested by deleting one: `tsc` failed as expected) |
| Message shape checks and caps | Unknown tones or codes are rejected; page text is cut to fixed limits; counts are clamped | 2 new e2e checks. **Both failed on the old build** (it stored `{tone: "good", code: "pwned"}` and a 100,000-character detail) and pass now |
| First profile announcement wins | Already true in the code; now covered by a test | New e2e check |
| Threat model | Written: what the isolation protects against, and what it doesn't (it's namespacing, not a sandbox) | [ARCHITECTURE.md](ARCHITECTURE.md) §8 |
| `maskToString` experiment | The live login page works with masking switched off. Logged-in behaviour is unknown, so the code is unchanged; decision deferred to real-account QA | Live check with masking off: Main + 2 profiles, both verdicts green. [ARCHITECTURE.md](ARCHITECTURE.md) §9 |
| Docs accuracy | The README now lists OPFS and links the architecture doc | Review |
| Commit author | Commits use the GitHub noreply address, not a personal email | `git log --format=%ae` |
| Licence | None for now, so all rights are reserved; the README says so | README |

### Found and fixed along the way

| Finding | Cause | Fix | Verified by |
|---|---|---|---|
| The live check failed on **both** the new and the old build | WhatsApp redesigned its login page ("Scan to log in"); its workers sometimes start more than 8 s after the QR code, and the check waited a fixed 8 s | The check polls each profile's verdict until it settles (max 120 s) | Diagnostic run with a 45 s wait: both profiles green. The fixed check passes |
| Tab title "Live B · Live B ·" | `document.title` trims trailing spaces, so a prefix with no page title after it wasn't recognised and was added again | Empty page title → just the label ("💼 Work"); both trimmed forms recognised | New e2e check: **failed on the old code**, passes now |

### Test results (2026-12-09, end of the Stage 1 session)

| Suite | Before Stage 1 | Now |
|---|---|---|
| Typecheck, lint | pass | pass |
| Unit tests (Vitest) | 56 | **79** |
| E2E checks (Playwright, mock site) | 71 | **75** |
| Live login-page check | pass (morning); failed in the afternoon on the same build (see above) | **pass** |

### Still open in Stage 1

| Task | Waiting for |
|---|---|
| Real-account QA (`docs/QA-CHECKLIST.md`) | You, with two WhatsApp numbers. Ideally once more on a build with `maskToString` off (ARCHITECTURE.md §9) |
| `spike/` folder | Your decision: keep it (it has a reference-only note), archive it, or delete it |

### Known limitations (unchanged)
See [ARCHITECTURE.md](ARCHITECTURE.md) §10.
