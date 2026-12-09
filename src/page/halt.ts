export interface HaltContent {
  title: string;
  lines: string[];
  footer: string;
  lang: string;
}

/**
 * Replaces the page with a short message and stops it from loading further, so
 * WhatsApp never starts. Returns a function that renders the page again (after the
 * text or the language changed).
 */
export function haltPage(G: Window, content: () => HaltContent): () => void {
  try {
    G.stop();
  } catch {
    /* ignore */
  }
  const doc = G.document;
  const render = () => {
    const { title, lines, footer, lang } = content();
    let html = doc.documentElement;
    if (!html) {
      html = doc.createElement('html');
      doc.appendChild(html);
    }
    html.replaceChildren();
    html.lang = lang;
    // document.title only works when a <head> exists.
    const head = doc.createElement('head');
    const titleEl = doc.createElement('title');
    titleEl.textContent = title;
    head.appendChild(titleEl);
    html.appendChild(head);
    const body = doc.createElement('body');
    body.style.cssText =
      'margin:0;font:15px/1.55 system-ui,-apple-system,"Segoe UI",sans-serif;background:#f4f5f8;color:#1d2433;min-height:100vh';
    const box = doc.createElement('main');
    box.style.cssText =
      'max-width:520px;margin:14vh auto 0;padding:28px 32px;background:#fff;border-radius:14px;box-shadow:0 1px 3px rgba(16,24,40,.08),0 8px 24px rgba(16,24,40,.06)';
    const h = doc.createElement('h1');
    h.style.cssText = 'font-size:19px;margin:0 0 10px;font-weight:650';
    h.textContent = title;
    box.appendChild(h);
    for (const line of lines) {
      const p = doc.createElement('p');
      p.style.cssText = 'margin:8px 0;color:#3d4656';
      p.textContent = line;
      box.appendChild(p);
    }
    const foot = doc.createElement('p');
    foot.style.cssText = 'margin:18px 0 0;font-size:12px;color:#7a8394';
    foot.textContent = footer;
    box.appendChild(foot);
    body.appendChild(box);
    html.appendChild(body);
  };
  render();
  doc.addEventListener('DOMContentLoaded', render, { once: true });
  return render;
}
