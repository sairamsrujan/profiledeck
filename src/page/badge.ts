/*
 * In-page profile label (isolated world): a thin bar in the profile's colour along
 * the top edge and a small tag at the top centre. Clicking the tag opens a panel
 * with the profile's status and a "Copy diagnostics" button.
 * Shadow DOM + constructable stylesheets, so WhatsApp's CSP and styles don't apply.
 */
import { browser } from 'wxt/browser';
import { t } from '../shared/i18n';
import type { Request, TabProfileView } from '../shared/messages';
import { PageEvent, type DiagReport, type Verdict } from '../shared/page-events';
import { COLOR_HEX, labelOf } from '../shared/profiles';
import { statusText } from '../shared/status-text';

export interface BadgeState {
  view: TabProfileView | null;
  verdict: Verdict | null;
  profileCount: number;
  /** False when the tab names a profile the extension doesn't know. */
  known: boolean;
  pageProfile: string | null;
  /** Never show (error and wipe pages). */
  hidden?: boolean;
}

const TONE: Record<string, string> = { good: '#188038', wait: '#e8a200', bad: '#d93025', muted: '#80868b' };

const CSS = `
:host { all: initial; }
.bar { position: fixed; top: 0; left: 0; right: 0; height: 3px; z-index: 2147483646; pointer-events: none; }
.tag { position: fixed; top: 0; left: 50%; transform: translateX(-50%); z-index: 2147483647;
  display: flex; align-items: center; gap: 6px; max-width: 40vw; padding: 2px 10px 3px 8px;
  border: 0; border-radius: 0 0 9px 9px; color: #fff; cursor: pointer;
  font: 600 12px/16px system-ui, -apple-system, "Segoe UI", sans-serif; box-shadow: 0 1px 4px rgba(0,0,0,.18); }
.tag:focus-visible { outline: 2px solid #fff; outline-offset: -4px; }
.tag .name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.dot { width: 8px; height: 8px; border-radius: 50%; box-shadow: 0 0 0 1.5px rgba(255,255,255,.85); flex: none; }
.panel { position: fixed; top: 26px; left: 50%; transform: translateX(-50%); z-index: 2147483647;
  width: min(380px, calc(100vw - 24px)); max-height: 70vh; overflow: auto; box-sizing: border-box;
  padding: 14px 16px; border-radius: 12px; background: #fff; color: #1f1f1f;
  font: 13px/1.45 system-ui, -apple-system, "Segoe UI", sans-serif; box-shadow: 0 6px 28px rgba(0,0,0,.22); }
.panel[hidden] { display: none; }
h2 { margin: 0 0 6px; font-size: 14px; }
p { margin: 6px 0; }
.status { display: flex; gap: 8px; align-items: flex-start; }
.status .dot { margin-top: 5px; box-shadow: none; }
.muted { color: #5f6368; font-size: 12px; }
.row { display: flex; gap: 8px; flex-wrap: wrap; margin-top: 10px; }
button.btn { font: inherit; padding: 5px 12px; border-radius: 8px; border: 1px solid #dadce0; background: #fff; color: #1f1f1f; cursor: pointer; }
button.btn:hover { background: #f1f3f4; }
button.btn:focus-visible { outline: 2px solid #1a73e8; outline-offset: 1px; }
pre { margin: 8px 0 0; padding: 8px; max-height: 220px; overflow: auto; background: #f6f8fa; border-radius: 8px;
  font: 11px/1.4 ui-monospace, SFMono-Regular, Menlo, monospace; white-space: pre-wrap; word-break: break-all; }
textarea { width: 100%; height: 120px; box-sizing: border-box; font: 11px ui-monospace, monospace; }
@media (prefers-color-scheme: dark) {
  .panel { background: #242526; color: #e8eaed; }
  .muted { color: #9aa0a6; }
  button.btn { background: #303134; color: #e8eaed; border-color: #5f6368; }
  button.btn:hover { background: #3c4043; }
  pre { background: #1b1c1d; }
}
`;

export class PageBadge {
  private host: HTMLElement | null = null;
  private els: { bar: HTMLElement; tag: HTMLButtonElement; dot: HTMLElement; name: HTMLElement; panel: HTMLElement } | null = null;
  private state: BadgeState | null = null;
  private open = false;
  private fallbackText: string | null = null;

  update(state: BadgeState): void {
    this.state = state;
    if (!this.host) {
      if (document.documentElement) this.mount();
      else {
        document.addEventListener('readystatechange', () => this.mount(), { once: true });
        return;
      }
    }
    this.render();
  }

  private mount(): void {
    if (this.host || !document.documentElement) return;
    const host = document.createElement('profiledeck-label');
    const shadow = host.attachShadow({ mode: 'closed' });
    try {
      const sheet = new CSSStyleSheet();
      sheet.replaceSync(CSS);
      shadow.adoptedStyleSheets = [sheet];
    } catch {
      /* unstyled but usable */
    }
    const bar = document.createElement('div');
    bar.className = 'bar';
    const tag = document.createElement('button');
    tag.className = 'tag';
    tag.type = 'button';
    tag.setAttribute('aria-haspopup', 'dialog');
    const dot = document.createElement('span');
    dot.className = 'dot';
    const name = document.createElement('span');
    name.className = 'name';
    tag.append(dot, name);
    tag.addEventListener('click', () => {
      this.open = !this.open;
      this.render();
    });
    const panel = document.createElement('div');
    panel.className = 'panel';
    panel.setAttribute('role', 'dialog');
    panel.hidden = true;
    panel.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        this.open = false;
        this.render();
        tag.focus();
      }
    });
    shadow.append(bar, tag, panel);
    document.documentElement.appendChild(host);
    this.host = host;
    this.els = { bar, tag, dot, name, panel };
    // WhatsApp replaces <body> content but not <html>; re-attach if removed anyway.
    new MutationObserver(() => {
      if (this.host && !this.host.isConnected && document.documentElement) document.documentElement.appendChild(this.host);
    }).observe(document.documentElement, { childList: true });
  }

  private render(): void {
    const s = this.state;
    const els = this.els;
    if (!s || !els || !this.host) return;
    const isMain = s.pageProfile === null;
    const bad = s.verdict?.tone === 'bad' || !s.known;
    const show = !s.hidden && (bad || (s.view !== null && s.view.settings.pageBadge && (!isMain || s.profileCount > 1)));
    this.host.style.display = show ? '' : 'none';
    if (!show) return;

    const color = s.view ? COLOR_HEX[s.view.profile.color] : '#80868b';
    const label = s.view ? labelOf(s.view.profile) : t('pageUnknownProfile');
    els.bar.style.background = bad ? TONE.bad! : color;
    els.tag.style.background = bad ? TONE.bad! : color;
    els.dot.style.background = TONE[s.verdict?.tone ?? 'wait'] ?? TONE.wait!;
    els.dot.hidden = isMain && !bad;
    els.name.textContent = label;
    els.tag.title = t('pageTagTitle', label);
    els.tag.setAttribute('aria-expanded', String(this.open));
    els.tag.setAttribute('aria-label', t('pageTagTitle', label));
    els.panel.hidden = !this.open;
    if (this.open) this.renderPanel(s, label, isMain);
  }

  private renderPanel(s: BadgeState, label: string, isMain: boolean): void {
    const panel = this.els!.panel;
    const h = el('h2', label);
    const status = el('div');
    status.className = 'status';
    const dot = el('span');
    dot.className = 'dot';
    dot.style.background = TONE[s.verdict?.tone ?? 'wait'] ?? TONE.wait!;
    status.append(dot, el('span', s.known ? statusText(s.verdict) : t('pageUnknownProfileHelp')));
    const note = el('p', isMain ? t('pageMainNote') : t('pageProfileNote'));
    note.className = 'muted';

    const out = el('textarea') as HTMLTextAreaElement;
    out.readOnly = true;
    out.hidden = this.fallbackText === null;
    out.value = this.fallbackText ?? '';
    out.setAttribute('aria-label', t('pageDiagnosticsReport'));

    const copy = button(t('pageCopyDiagnostics'), () => void this.copyReport(out));
    const hide = button(t('pageHideLabel'), () => {
      void browser.runtime.sendMessage({ type: 'update-settings', patch: { pageBadge: false } } satisfies Request).catch(() => null);
      this.open = false;
      this.render();
    });
    const close = button(t('close'), () => {
      this.open = false;
      this.render();
      this.els?.tag.focus();
    });
    const row = el('div');
    row.className = 'row';
    row.append(copy, ...(s.verdict?.tone === 'bad' ? [] : [hide]), close);

    const kids: Node[] = [h, status, note, row, out];
    if (s.view?.settings.diagnostics && s.verdict?.detail) {
      kids.push(el('pre', s.verdict.detail));
    }
    panel.replaceChildren(...kids);
  }

  private requestReport(): Promise<DiagReport | null> {
    return new Promise((resolve) => {
      const timer = setTimeout(() => resolve(null), 3000);
      document.addEventListener(
        PageEvent.diag,
        (e) => {
          clearTimeout(timer);
          try {
            resolve(JSON.parse((e as CustomEvent).detail as string) as DiagReport);
          } catch {
            resolve(null);
          }
        },
        { once: true },
      );
      document.dispatchEvent(new CustomEvent(PageEvent.diagRequest));
    });
  }

  private async copyReport(out: HTMLTextAreaElement): Promise<void> {
    const report = await this.requestReport();
    const text = JSON.stringify(
      { ...report, extensionVersion: browser.runtime.getManifest().version, profileId: this.state?.view?.profile.id ?? null },
      null,
      2,
    );
    try {
      await navigator.clipboard.writeText(text);
      this.fallbackText = null;
      out.hidden = true;
      if (this.els) {
        this.els.name.textContent = t('pageCopied');
        setTimeout(() => this.render(), 1500);
      }
    } catch {
      // Clipboard refused (page not focused, permissions): show it for manual copy.
      this.fallbackText = text;
      out.hidden = false;
      out.value = text;
      out.select();
    }
  }
}

function el(tag: string, text?: string): HTMLElement {
  const e = document.createElement(tag);
  if (text !== undefined) e.textContent = text;
  return e;
}

function button(text: string, onClick: () => void): HTMLButtonElement {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'btn';
  b.textContent = text;
  b.addEventListener('click', onClick);
  return b;
}

