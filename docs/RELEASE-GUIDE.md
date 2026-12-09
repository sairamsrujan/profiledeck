# Release guide: from this folder to the Chrome Web Store

Every step here is yours to do: it needs your Google account, your phones or a public URL.
The code, tests, package, screenshots and listing text are ready.

Everything below happens in this project folder:
`/Users/rsairamsrujankumar/Projects/whatsapp extenstion`

---

## Part A: test it yourself (about 30 minutes)

### 1. Make the package
```bash
npm run zip
```
This makes `.output/profiledeck-<version>-chrome.zip` (currently 1.1.0), the file you will upload. Unzip it into a
folder you keep, for example `~/ProfileDeck-test`, so you test exactly what you ship.

### 2. Make a separate Chrome profile for testing
In Chrome, click your profile picture (top right) → **Add** → **Continue without an account**,
and name it "ProfileDeck test". Your everyday Chrome and WhatsApp Web stay untouched.

### 3. Load the extension in that profile
1. In the test profile, open `chrome://extensions`.
2. Turn on **Developer mode** (top right).
3. Click **Load unpacked** and pick the unzipped folder from step 1.
4. Click the puzzle icon in the toolbar and pin **ProfileDeck**.

The welcome page should open on its own.

### 4. Run the real-account checklist
Open [QA-CHECKLIST.md](QA-CHECKLIST.md) and go down its 27 rows with **two WhatsApp numbers**.
The ones that matter most:
- **Rows 3–4:** both profiles stay connected at the same time.
- **Row 6:** each message shows up only in the right tab.
- **Rows 10–11:** both stay logged in after a reload and after restarting Chrome.
- **Row 18:** removing a profile deletes its data.

If a row fails, click the coloured profile label at the top of that WhatsApp tab →
**Copy diagnostics**, and paste the report to me. It never contains messages or phone numbers.

When you're done, unlink the test devices on both phones (WhatsApp → Linked devices).

---

## Part B: one-time setup (about 30 minutes, plus waiting)

### 5. Register as a Chrome Web Store developer
1. Go to https://chrome.google.com/webstore/devconsole and sign in with the Google account
   that should own the extension. A dedicated account is a good idea.
2. Turn on **2-Step Verification** for that account first; the store requires it.
3. Pay the one-time **US$5** registration fee and accept the developer agreement.
4. On the **Account** tab:
   - Set the contact email and verify it. The store sends a confirmation mail.
   - Set the **publisher name** shown on the listing, for example "ProfileDeck".
   - Answer the **trader / non-trader** question. Pick "non-trader" only if this is a free
     hobby project and you don't sell anything with it; otherwise you're a trader and must
     give an address and phone number, which are shown publicly to EU users.

### 6. Publish the privacy policy at a public URL
The store needs a web address; the page inside the extension doesn't count. The simplest way:
1. Create a GitHub account if you don't have one, then a new **public** repository, for
   example `profiledeck`.
2. Upload `docs/PRIVACY.md` to it as `PRIVACY.md`.
3. Copy the file's URL, for example
   `https://github.com/<you>/profiledeck/blob/main/PRIVACY.md`.

If you'd like a nicer address, turn on **Settings → Pages** in that repository and use the
`github.io` URL. A Google Sites page or a Notion page with the same text also works.

### 7. Choose a support contact
Use the repository's **Issues** page (`https://github.com/<you>/profiledeck/issues`) or a
dedicated email address. Don't use your personal address if you'd rather keep it private.

### 8. Check the name once more
A Chrome Web Store search found no other "ProfileDeck". Before you submit, also search your
country's trademark register (in India: the IP India public search; in the US: USPTO). If
you rename, tell me and I'll update the strings and rebuild.

---

## Part C: submit (about 20 minutes)

### 9. Upload the package
In the developer dashboard: **Items → New item** → upload
`.output/profiledeck-1.1.0-chrome.zip`.

### 10. Store listing tab
Copy from [STORE-LISTING.md](STORE-LISTING.md):
- **Description:** the block under "Description".
- **Category:** Communication (or Productivity). **Language:** English.
- **Icon:** `public/icon/128.png`.
- **Screenshots:** the four `store-assets/screenshot-*.png` files (1280×800).
- **Small promo tile:** `store-assets/promo-small-440x280.png`.
- **Support URL:** from step 7. **Homepage URL:** optional; the GitHub repository works.

The name and summary come from the package itself. The extension also speaks Spanish,
Brazilian Portuguese, Hindi and Indonesian: use the language menu at the top of the Store
listing tab and paste each language's description from
[STORE-LISTING-TRANSLATIONS.md](STORE-LISTING-TRANSLATIONS.md).

### 11. Privacy practices tab
Copy from the "Privacy practices tab" section of STORE-LISTING.md:
- **Single purpose:** the quoted paragraph.
- **Permission justifications:** one per permission (host, `storage`, `tabGroups`).
- **Remote code:** "No, I am not using remote code".
- **Data usage:** tick **nothing**, then tick the three certifications.
- **Privacy policy URL:** from step 6.

### 12. Distribution tab
**Free**, **Public**. Choose all regions, or only the ones you want.

### 13. Submit for review
Paste the "Notes for the reviewer" text from STORE-LISTING.md into the test instructions field,
then click **Submit for review**. You can tick "publish automatically after approval" or
publish by hand later.

Review usually takes a few days and can take longer for a first submission. If it's rejected,
the email names the policy; send it to me and I'll fix the package or the wording.

---

## Part D: after launch

- **Install from the store** in a clean Chrome profile and repeat a few checklist rows (2, 3, 6).
- **WhatsApp updates:** WhatsApp Web changes often. Run this about once a week, and whenever
  users report a red "Stopped" label:
  ```bash
  npm run check:whatsapp
  ```
  It loads the real login page as Main plus two profiles and checks each one starts isolated.
  If WhatsApp changes something the extension doesn't understand, profile tabs stop safely;
  they never fall back to shared storage. Main keeps working.
- **Shipping an update:** raise `"version"` in `package.json` (for example 1.0.1), run
  `npm run check` and `npm run zip`, then on the item's **Package** tab upload the new zip and
  submit again.
- **Users with problems:** ask them for the **Copy diagnostics** report from the profile label.
- **Version control:** this folder isn't a git repository yet. Ask me and I'll set up git,
  make the first commit and push to your GitHub repository; the CI workflow in
  `.github/workflows/ci.yml` then runs every check on each push.
