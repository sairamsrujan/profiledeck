/*
 * Texts of the pages shown instead of WhatsApp (profile error, safety stop, data
 * removal). They are drawn by the MAIN-world script, which can't use chrome.i18n, so
 * it starts with these English texts and the bridge sends the translations
 * (PageEvent.strings). `{0}` marks a value filled in by the page.
 * The English texts must match public/_locales/en/messages.json (a unit test checks).
 */
export const HALT_EN = {
  haltProfileErrorTitle: 'Profile error',
  haltInvalidAddress: 'The address names an invalid profile ({0}).',
  haltInvalidStored: 'This tab remembers an invalid profile.',
  haltReopen: 'Open the profile again from the extension’s toolbar button.',
  haltWipeTitle: 'Removing profile data',
  haltWipeChecking: 'Checking with the extension…',
  haltWipeDeleting: 'Deleting this profile’s stored WhatsApp data…',
  haltWipeBlocked: 'Some data is still in use by another tab. Close that tab and try again.',
  haltWipeDone: 'Done. You can close this tab.',
  haltWipeFailed: 'Could not remove the data: {0}',
  haltWipeDenied: 'This removal was not started from the extension, so nothing was deleted.',
  haltWipeDeniedHow: 'To remove a profile, use the extension’s toolbar button.',
  haltStoppedTitle: 'Profile stopped for safety',
  haltStoppedText: 'The extension could not separate this profile’s storage, so WhatsApp was not started. None of your sessions were touched.',
  haltStoppedReload: 'Reload the tab to try again. If it keeps happening, the extension may need an update.',
  haltFooter: 'Shown by the ProfileDeck extension.',
} as const;

export type HaltKey = keyof typeof HALT_EN;
export const HALT_KEYS = Object.keys(HALT_EN) as HaltKey[];

/** One line of a halt page: a text key, plus the value for `{0}` if it has one. */
export type HaltLine = readonly [HaltKey, string?];

/** What the bridge sends: the UI language and the translated texts. */
export interface HaltStrings {
  lang: string;
  strings: Partial<Record<HaltKey, string>>;
}
