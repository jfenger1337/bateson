import { useMemo } from 'react';
import { marked } from 'marked';
import DOMPurify from 'dompurify';

marked.use({ gfm: true, breaks: false });

/**
 * What an agent's markdown may not carry, beyond scripts and handlers: a form (a click on it would post to bateson
 * from bateson's own page, past the server's checks), its controls, and styles that could lay a fake button over
 * the real ones or hide them. A class or an id would do the same through bateson's own stylesheet (class="splash"
 * covers the whole window, decision keys still working underneath), so neither is kept, but for the language marked
 * puts on a code block.
 */
const FORBID = {
  // A <dialog open> is laid over what follows it, as a fake button would be; a popover too, once shown.
  FORBID_TAGS: ['form', 'input', 'button', 'textarea', 'select', 'option', 'style', 'dialog',
    // An animation can move an SVG as its own transform would (below), and MathML's mpadded can draw outside its box.
    'animatetransform', 'animatemotion', 'mpadded'],
  FORBID_ATTR: [
    'style', 'action', 'formaction', 'id', 'name', // a name, like an id, can stand for a global of the page
    'popover', 'popovertarget',
    // An SVG drawn outside its own box could lie over the options too (its own transform, below, could move it there).
    'overflow', 'pointer-events',
    // MathML's own offset and fill, which can lay a painted box over what is around it.
    'voffset', 'mathbackground',
  ],
};
// A link opens in a window of its own (the Mac app hands it to the browser): followed in place it would take
// bateson away from under you, and send whatever decision you could still undo.
DOMPurify.addHook('afterSanitizeAttributes', (node) => {
  // An image map's <area> and an SVG <a> (whose nodeName is lowercase) are links too.
  if ((node.nodeName.toUpperCase() === 'A' || node.nodeName === 'AREA') && (node.hasAttribute('href') || node.hasAttribute('xlink:href'))) { node.setAttribute('target', '_blank'); node.setAttribute('rel', 'noopener noreferrer'); }
});
DOMPurify.addHook('uponSanitizeAttribute', (node, data) => {
  if (data.attrName === 'transform' && node.nodeName.toLowerCase() === 'svg') data.keepAttr = false;
  // MathML can be a link too (href on any of its elements), and one followed in place takes bateson away from under
  // you: no <a> to open in a window of its own, so its address is dropped.
  if ((data.attrName === 'href' || data.attrName === 'xlink:href') && node.namespaceURI === 'http://www.w3.org/1998/Math/MathML') data.keepAttr = false;
  if (data.attrName === 'class' && !(node.nodeName === 'CODE' && /^language-[\w+#.-]+$/.test(data.attrValue))) data.keepAttr = false;
});

/** Whether an address is on this machine (bateson's own files, a dev server, a data: picture) and not out on the network. */
function local(url: string) {
  try {
    const u = new URL(url, location.href);
    return ['data:', 'blob:'].includes(u.protocol) || (/^https?:$/.test(u.protocol) && ['localhost', '127.0.0.1', '[::1]'].includes(u.hostname));
  } catch { return false; }
}
const localSet = (srcset: string) => srcset.split(',').every((part) => { const url = part.trim().split(/\s+/)[0]; return !url || local(url); });

/**
 * Nothing is fetched from the network just because an agent's markdown is on screen: a picture there would tell
 * its server that, and whatever the address carries, without a click. A remote picture becomes a link to it, which
 * you may follow; anything else that would load from elsewhere (a video, a poster, an SVG's image) loses the address.
 */
function keepLocal(html: string, files?: string, used?: Set<string>) {
  const box = document.createElement('template');
  box.innerHTML = html;
  // A picture named by a plain file name ("flow.png") is one sent along with the body (`bateson send` attaches
  // the images a plan shows), served from the version's files.
  if (files) {
    for (const img of [...box.content.querySelectorAll('img')]) {
      const raw = img.getAttribute('src')?.trim() ?? '';
      let name = raw;
      try { name = decodeURIComponent(raw); } catch { /* as written */ }
      if (!name || /[/\\:?#]/.test(name) || name.startsWith('.')) continue;
      img.setAttribute('src', files + encodeURIComponent(name));
      used?.add(name);
    }
  }
  for (const el of [...box.content.querySelectorAll('*')]) {
    const src = el.getAttribute('src');
    // Each address is judged by itself: a picture here with a larger one elsewhere (srcset) keeps the one here.
    for (const k of ['src', 'poster', 'background', ...(el.nodeName.toUpperCase() === 'A' ? [] : ['href', 'xlink:href'])]) {
      if (el.hasAttribute(k) && !local(el.getAttribute(k)!)) el.removeAttribute(k);
    }
    if (el.hasAttribute('srcset') && !localSet(el.getAttribute('srcset')!)) el.removeAttribute('srcset');
    if (el.nodeName === 'IMG' && src && !el.hasAttribute('src') && /^(https?:)?\/\//i.test(src.trim())) {
      const a = document.createElement('a');
      a.href = src; a.target = '_blank'; a.rel = 'noopener noreferrer';
      a.textContent = el.getAttribute('alt')?.trim() || src;
      a.title = 'A picture from the network: not loaded until you open it';
      el.replaceWith(a);
    }
  }
  return box.innerHTML;
}

/** An agent's markdown as HTML that cannot run: whatever HTML it carries is cleaned of scripts and handlers. */
/** With `files`, the address of the version's attachments: a picture named by one of them shows it, and is added to `used`. */
export function markdownHtml(text: string, files?: string, used?: Set<string>) {
  return keepLocal(DOMPurify.sanitize(marked.parse(text, { async: false }) as string, FORBID), files, used);
}

/**
 * An interview's summary: each h2 and what follows it, up to the next, as one section, so its topic can stand in the
 * margin beside its lines (app.css). The one headed "Please check" is marked, as the thing to read first. The words
 * and their order stay as they were, so a comment's offsets mean the same with or without the sections. Without an h2
 * (a summary sent before there were topics) nothing changes.
 */
function inTopics(html: string) {
  const box = document.createElement('template');
  box.innerHTML = html;
  let lines: HTMLElement | null = null;
  for (const node of [...box.content.childNodes]) {
    if (node.nodeName === 'H2') {
      const section = document.createElement('section');
      section.className = /^please check\W*$/i.test(node.textContent?.trim() ?? '') ? 'topic topic-check' : 'topic';
      lines = document.createElement('div');
      lines.className = 'topic-lines';
      node.replaceWith(section);
      section.append(node, lines);
    } else lines?.append(node);
  }
  return box.innerHTML;
}

/**
 * A plan that opens with its own title as a heading says it twice, right under the item's. The heading is hidden,
 * not removed: the words stay where they were, so a comment's offsets mean the same with or without it.
 */
function untitled(html: string, title: string) {
  const box = document.createElement('template');
  box.innerHTML = html;
  const first = box.content.firstElementChild;
  const same = (a: string) => a.trim().replace(/\s+/g, ' ').toLowerCase();
  if (first?.nodeName !== 'H1' || same(first.textContent ?? '') !== same(title)) return html;
  first.setAttribute('hidden', '');
  return box.innerHTML;
}

export function Markdown({ text, className, files, topics, title }: { text: string; className?: string; files?: string; topics?: boolean; title?: string }) {
  const html = useMemo(() => {
    const h = markdownHtml(text, files);
    const body = title ? untitled(h, title) : h;
    return topics ? inTopics(body) : body;
  }, [text, files, topics, title]);
  return <div className={className} dangerouslySetInnerHTML={{ __html: html }} />;
}
