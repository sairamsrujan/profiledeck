# Changelog

## Unreleased

Safer
- The background checks every message before acting on it. WhatsApp tabs can only report
  their own state (unread count, health, storage scan, data-removal result); only the
  extension's own pages can read or change profiles and settings. Malformed messages are
  rejected, and text a web page sends is cut to a fixed length.

Fixed
- When WhatsApp's own tab title was empty (seen on its redesigned login page), the profile
  label appeared twice ("💼 Work · 💼 Work ·"). The tab now shows just "💼 Work".

## 1.1.0 (2026-12-07)

New
- **Profile tab icon:** profile tabs show a square in the profile's colour with its emoji (or
  first letter), plus a red dot while something is unread. Pinned tabs, which show no title,
  are now easy to tell apart. Main keeps WhatsApp's own icon. Setting: "Profile icon on tabs".
- **Open all:** one click in the popup opens every profile that has no tab yet.
- **Next profile shortcut:** "Switch to the next open profile" can be given a key in Chrome's
  shortcut settings.
- **Restore earlier profiles:** if WhatsApp data from profiles that aren't in the list is
  found (after reinstalling ProfileDeck, or a removal that didn't finish), the popup says so
  and Settings offers **Restore** (the profile comes back, usually still logged in) or
  **Delete data**.

Languages
- ProfileDeck now speaks Spanish, Brazilian Portuguese, Hindi and Indonesian as well as
  English, following Chrome's language. That includes the pages shown instead of WhatsApp
  (profile error, safety stop, data removal) and the default names ("Principal", "Perfil 2").

Safer
- Isolation now also covers the browser's private file storage (OPFS). WhatsApp Web doesn't
  use it today; if it starts to, every profile gets its own folder, and Main can't see or
  delete them. Removing a profile deletes its folder too.
- A profile removal completes even if Chrome restarts the extension's background worker in the
  middle of it.
- After a browser restart, opening a profile reuses its restored tab instead of opening a
  second one.
- A WhatsApp page can't change which profile its tab belongs to after it has started.
- Opening the same profile in two tabs is reported calmly as "open in another tab" rather than
  as an error.
- If deleting a profile's data times out, the helper tab is closed instead of left open.

## 1.0.0 (2026-12-06)

First release: several WhatsApp Web accounts side by side in one Chrome profile, each in its
own tab with separate storage; unread counts, notification and title labels, tab groups,
Memory Saver protection, keyboard shortcuts, and removal that deletes a profile's data.
