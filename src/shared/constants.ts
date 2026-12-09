/** Product name. Used where chrome.i18n isn't available. */
export const PRODUCT_NAME = 'ProfileDeck';

/** Every name the extension owns in WhatsApp's storage starts with this. */
export const ROOT = 'wamp:';

/** sessionStorage key that remembers a tab's profile across reloads. Hidden from every page. */
export const PROFILE_KEY = `${ROOT}__profile__`;

/** BroadcastChannel name prefix the worker prelude reports on. */
export const DIAG_CHANNEL = `${ROOT}__diag__:`;

/**
 * localStorage key prefix for a copy of each profile's name, colour and emoji, kept next
 * to its data so the profile can be restored after a reinstall. Hidden from every page.
 */
export const META_PREFIX = `${ROOT}__meta__:`;

/** Name (inside a profile's prefix) of the folder that holds its Origin Private File System. */
export const OPFS_DIR = 'opfs';

/** A delete of this name never matches anything: used to neutralise blocked deletes. */
export const NOOP_DB = `${ROOT}__noop__`;

/** Id of the profile that uses WhatsApp's own, unprefixed storage. */
export const MAIN_ID = 'main';

/** Profile ids: lowercase, start with a letter or digit, at most 32 chars. */
export const PROFILE_ID_RE = /^[a-z0-9][a-z0-9-]{0,31}$/;

export const WHATSAPP_ORIGIN = 'https://web.whatsapp.com';
export const WHATSAPP_URL = `${WHATSAPP_ORIGIN}/`;

/** URL fragment keys the extension uses to tell a new tab its profile. */
export const MARKER_KEY = 'wamp';
export const ACTION_KEY = 'wampAction';

/** Extension base URLs look like this (Chrome ids are 32 letters a-p). */
export const EXTENSION_BASE_RE = /^chrome-extension:\/\/[a-p]{32}\/$/;
