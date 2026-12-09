import { browser } from 'wxt/browser';
import type messages from '../../public/_locales/en/messages.json';

export type MessageKey = keyof typeof messages;

/** Localised UI string (chrome.i18n). Unknown keys fall back to the key itself. */
export function t(key: MessageKey, subs?: string | number | (string | number)[]): string {
  const s = subs === undefined ? undefined : Array.isArray(subs) ? subs.map(String) : String(subs);
  try {
    return browser.i18n.getMessage(key, s) || key;
  } catch {
    return key;
  }
}

/** Sets <html lang> on an extension page to the browser's UI language. */
export function applyLang(doc: Document = document): void {
  try {
    doc.documentElement.lang = browser.i18n.getUILanguage();
  } catch {
    /* keep the page's default */
  }
}
