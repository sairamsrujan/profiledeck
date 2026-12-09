# Real-account QA checklist

Run before every store release, in a **separate, clean Chrome profile**, with the zip that will
be uploaded (`npm run zip`, then unzip and *Load unpacked*). You need two WhatsApp numbers.
The automated suites (`npm test`, `npm run test:e2e`, `npm run check:whatsapp`) must be green
first.

| # | Check | Expected | ✓ |
|---|---|---|---|
| 1 | Install | Welcome page opens; toolbar button shows the popup with **Main** only | |
| 2 | Popup → New profile "Work" (💼, purple) → Create and open | New tab, title `💼 Work · WhatsApp`, purple bar + label at the top, QR code | |
| 3 | Link phone 1 in Work | Chats load; label dot turns green | |
| 4 | Create "Home", link phone 2 | Both stay connected, no "WhatsApp is open in another window" | |
| 5 | Open web.whatsapp.com directly | Main profile (third login, or QR if unused) | |
| 6 | Send/receive in each profile | Each message only in the right tab | |
| 7 | Unread: get a message on Work while viewing Home | Popup shows "Open · 1 unread" on Work; badge on toolbar | |
| 8 | Notification for Work while Home is focused | Title starts with "💼 Work ·" | |
| 9 | Media in each profile: photo, video (play), voice note (record + play), document, sticker, status | All work | |
| 10 | Reload both tabs | Both stay logged in to the right account | |
| 11 | Quit Chrome, reopen, open both profiles | Both still logged in, no QR | |
| 12 | Popup → Work again | Focuses the existing tab, no second tab | |
| 13 | Rename Work → "Office", change colour | Tab title, label and tab group follow | |
| 14 | Settings → Group tabs on/off | Tabs grouped by profile / ungrouped | |
| 15 | Alt+Shift+1/2/3 | Opens/focuses profiles 1–3 | |
| 16 | Leave tabs open ≥ 24 h (Memory Saver on) | Still connected the next day | |
| 17 | Log out inside Home (WhatsApp menu) | Home shows QR; Work and Main unaffected | |
| 18 | Popup → ⋯ → Remove profile on Home | Tab closes; Home disappears; reopening a new profile shows a fresh QR | |
| 19 | Remove the test devices on both phones | — | |
| 20 | Dark mode (OS setting) | Popup, settings, welcome and label readable | |
| 21 | Keyboard only: open popup (Alt+Shift+W), Tab/Enter/arrow keys, Esc closes menus | Everything reachable, visible focus | |
| 22 | Right-click the Work tab → Duplicate | WhatsApp's own "open in another window / Use here" screen in one of them; that tab's label dot turns grey and its panel says the profile is open in another tab; **no** red "!" on the toolbar. "Use here" switches back | |
| 23 | Look at the tab strip, then pin the Work tab | Work's tab icon is a purple square with 💼 (Main keeps WhatsApp's icon); a red dot appears while Work has unread messages; pinned, it's still recognisable | |
| 24 | Close all profile tabs → popup → **Open all** | Every profile opens, the first one in front | |
| 25 | `chrome://extensions/shortcuts` → set a key for "Switch to the next open profile" → press it a few times | Cycles through the open profile tabs in list order | |
| 26 | Remove ProfileDeck (keep the profiles), install it again, open web.whatsapp.com | Popup says data from earlier profiles was found; Settings → **Restore** brings Work back still logged in; **Delete data** on another removes it | |
| 27 | Switch Chrome to Spanish (Mac: System Settings → General → Language & Region → Applications → + → Google Chrome → Español; Windows: chrome://settings/languages → Display Google Chrome in this language), restart Chrome, open the popup, Settings and a profile tab; visit `web.whatsapp.com/#wamp=X` | Everything in Spanish, including the "Error de perfil" page; switch back afterwards | |

If anything fails: click the profile label → **Copy diagnostics**, and attach the report to
the bug.
