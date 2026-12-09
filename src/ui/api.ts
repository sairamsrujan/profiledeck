import { useCallback, useEffect, useState } from 'react';
import { browser } from 'wxt/browser';
import type { Request, Response, Snapshot } from '../shared/messages';

/** Sends a message to the background and returns its answer. Throws on `{ ok: false }`. */
export async function send<T extends Request>(msg: T): Promise<Response<T['type']>> {
  const res = (await browser.runtime.sendMessage(msg)) as Response<T['type']> | undefined;
  if (res && typeof res === 'object' && 'ok' in res && res.ok === false && msg.type !== 'delete-profile' && msg.type !== 'delete-leftover') {
    throw new Error(String((res as { error?: string }).error ?? 'failed'));
  }
  return res as Response<T['type']>;
}

/** The current profiles, settings and open-tab state; re-fetched whenever they change. */
export function useSnapshot(): { snap: Snapshot | null; failed: boolean; refresh: () => void } {
  const [snap, setSnap] = useState<Snapshot | null>(null);
  const [failed, setFailed] = useState(false);
  const refresh = useCallback(() => {
    void send({ type: 'get-snapshot' }).then(
      (s) => {
        setSnap(s);
        setFailed(false);
      },
      () => setFailed(true),
    );
  }, []);
  useEffect(() => {
    refresh();
    const onChange = (_: unknown, area: string) => {
      if (area === 'local' || area === 'session') refresh();
    };
    browser.storage.onChanged.addListener(onChange);
    return () => browser.storage.onChanged.removeListener(onChange);
  }, [refresh]);
  // Tabs opening or closing change what the popup shows.
  useEffect(() => {
    const onTab = () => refresh();
    browser.tabs.onRemoved.addListener(onTab);
    browser.tabs.onCreated.addListener(onTab);
    return () => {
      browser.tabs.onRemoved.removeListener(onTab);
      browser.tabs.onCreated.removeListener(onTab);
    };
  }, [refresh]);
  return { snap, failed, refresh };
}

export function openExtensionPage(path: '/options.html' | '/options.html#leftovers' | '/welcome.html' | '/privacy.html'): void {
  void browser.tabs.create({ url: browser.runtime.getURL(path) });
}

export function openShortcuts(): void {
  void browser.tabs.create({ url: 'chrome://extensions/shortcuts' });
}
