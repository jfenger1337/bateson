// Syntax colour for the lines an agent shows: highlight.js core with only the languages we meet. Unknown
// files stay plain.
import hljs from 'highlight.js/lib/core';
import javascript from 'highlight.js/lib/languages/javascript';
import typescript from 'highlight.js/lib/languages/typescript';
import css from 'highlight.js/lib/languages/css';
import xml from 'highlight.js/lib/languages/xml';
import json from 'highlight.js/lib/languages/json';
import swift from 'highlight.js/lib/languages/swift';
import python from 'highlight.js/lib/languages/python';
import bash from 'highlight.js/lib/languages/bash';
import yaml from 'highlight.js/lib/languages/yaml';
import markdown from 'highlight.js/lib/languages/markdown';
import go from 'highlight.js/lib/languages/go';
import rust from 'highlight.js/lib/languages/rust';
import ruby from 'highlight.js/lib/languages/ruby';
import java from 'highlight.js/lib/languages/java';
import sql from 'highlight.js/lib/languages/sql';

const LANGS = { javascript, typescript, css, xml, json, swift, python, bash, yaml, markdown, go, rust, ruby, java, sql };
for (const [name, lang] of Object.entries(LANGS)) hljs.registerLanguage(name, lang);

const BY_EXT: Record<string, keyof typeof LANGS> = {
  js: 'javascript', mjs: 'javascript', cjs: 'javascript', jsx: 'javascript', ts: 'typescript', tsx: 'typescript', mts: 'typescript',
  css: 'css', scss: 'css', html: 'xml', htm: 'xml', xml: 'xml', svg: 'xml', plist: 'xml', json: 'json', swift: 'swift',
  py: 'python', sh: 'bash', zsh: 'bash', bash: 'bash', yml: 'yaml', yaml: 'yaml', md: 'markdown', mdx: 'markdown',
  go: 'go', rs: 'rust', rb: 'ruby', java: 'java', sql: 'sql',
};

/** What a piece of code is, as far as its colour goes (app.css, .tok-* and ::highlight(tok-*)). */
export type Kind = 'comment' | 'keyword' | 'string' | 'number' | 'name';
/** A run of one kind in a line. */
export interface Token { start: number; end: number; kind: Kind }

const KIND: Record<string, Kind | null> = {
  comment: 'comment', quote: 'comment',
  keyword: 'keyword', 'selector-tag': 'keyword', literal: 'keyword', built_in: 'keyword', type: 'keyword',
  string: 'string', regexp: 'string', attr: 'string', attribute: 'string', symbol: 'string',
  number: 'number', variable: 'number', 'template-variable': 'number',
  title: 'name', name: 'name', 'selector-class': 'name', 'selector-id': 'name', section: 'name',
  subst: null, // code inside a string: as code outside one
};
/** Longer than this is a bundle or data, not code to read: it stays plain. */
const LONGEST = 200_000;

/**
 * What to colour in these lines, line by line, or null when the file's language is not one we know. They are read
 * together, so a comment or a string that runs over several lines is one on each of them.
 */
export function tokens(file: string, lines: string[]): Token[][] | null {
  const language = BY_EXT[file.split('.').pop()?.toLowerCase() ?? ''];
  const text = lines.join('\n');
  if (!language || text.length > LONGEST) return null;
  // highlight.js answers in HTML, its spans around the text it was given: read back from a template, which runs nothing.
  const page = document.createElement('template');
  try { page.innerHTML = hljs.highlight(text, { language, ignoreIllegals: true }).value; } catch { return null; }
  const out: Token[][] = lines.map(() => []);
  let line = 0, at = 0;
  const walk = (node: Node, kind: Kind | null) => {
    if (node.nodeType === 3) {
      (node.textContent ?? '').split('\n').forEach((part, i) => {
        if (i) { line++; at = 0; }
        if (kind && part.trim()) out[line]?.push({ start: at, end: at + part.length, kind });
        at += part.length;
      });
      return;
    }
    const own = node instanceof Element ? KIND[node.classList[0]?.replace('hljs-', '')] : undefined;
    for (const c of node.childNodes) walk(c, own === undefined ? kind : own);
  };
  walk(page.content, null);
  return out;
}
