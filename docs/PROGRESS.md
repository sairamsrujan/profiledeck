# Progress log

The roadmap is in [ASSESSMENT.md](ASSESSMENT.md) §9. Each entry records what was done, how
it was verified, and what is still open. Numbers come from real runs on the dates given.

## Stage 1: Essentials (started 2026-12-09, branch `stage-1/essentials`)

### Done

| Task | Result | Verified by |
|---|---|---|
| Version control | Git repository; baseline commit of 1.1.0 on `main`; Stage 1 work on `stage-1/essentials` in small commits | `git log` |
| S1: per-sender message permissions | WhatsApp tabs may send only the 6 page messages; only extension pages may read or change profiles and settings (`src/background/requests.ts`) | 23 new unit tests (`tests/unit/requests.test.ts`); a compile-time check fails the build if a message type is missing from the lists (tested by deleting one: `tsc` failed as expected) |
| S2: message shape checks and caps | Unknown tones or codes are rejected; page text is cut to fixed limits; counts are clamped | 2 new e2e checks. **Both failed on the old build** (it stored `{tone: "good", code: "pwned"}` and a 100,000-character detail) and pass now |
| E2: first profile announcement wins | Already true in the code; now covered by a test | New e2e check |
| S3: threat model | Written: what the isolation protects against, and what it doesn't (it's namespacing, not a sandbox) | [ARCHITECTURE.md](ARCHITECTURE.md) §8 |
| S4: `maskToString` experiment | The live login page works with masking switched off. Logged-in behaviour is unknown, so the code is unchanged; decision deferred to real-account QA | Live check with masking off: Main + 2 profiles, both verdicts green. [ARCHITECTURE.md](ARCHITECTURE.md) §9 |
| Docs accuracy | The assessment was corrected (W3 withdrawn, `CHANGELOG.md` exists, E1 reworded); the README now lists OPFS and links the architecture doc | Review |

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
| Push to GitHub and get CI green | Your OK to publish the repository (public or private) |
| `LICENSE` | Your choice of licence |
| Real-account QA (`docs/QA-CHECKLIST.md`) | You, with two WhatsApp numbers. Ideally once more on a build with `maskToString` off (ARCHITECTURE.md §9) |
| `spike/` folder | Your decision: keep with a note, archive, or delete |
| Commit author email | The commits use your Gmail address. Before a **public** push you may prefer your GitHub "noreply" address; it's easy to change before the first push, not after |

### Known limitations (unchanged)
See [ARCHITECTURE.md](ARCHITECTURE.md) §10.
