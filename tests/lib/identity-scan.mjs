// Identity scanner for the published tree (netlify.toml publish = "." serves every tracked
// file outside node_modules, whatever its extension). No personal name or address appears
// literally in this file: names are compared by SHA-256 and the personal first name is
// assembled from character codes at runtime.
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';

export const PERSONAL_DOMAINS = [
  'gmail.com', 'googlemail.com', 'ymail.com', 'yahoo.com', 'rocketmail.com', 'hotmail.com',
  'outlook.com', 'live.com', 'msn.com', 'icloud.com', 'me.com', 'mac.com', 'aol.com',
  'proton.me', 'protonmail.com', 'pm.me', 'gmx.com', 'gmx.net', 'mail.com', 'zoho.com',
  'fastmail.com', 'hey.com', 'yandex.com', 'tutanota.com',
];
// Personal first name used as an address local part (built at runtime; see header).
const FIRST = String.fromCharCode(109, 97, 114, 107);
const PERSONAL_LOCAL_PART = new RegExp('^' + FIRST + '([._+-]|$)', 'i');
// SHA-256 of blocked single tokens (case-sensitive) and of a blocked lowercase token pair.
const BLOCKED_TOKENS = new Set([
  '5c6f363cda91df9d3c2f4a192dcd177eeb826a6b423ebb044a0b8aea4a8f9c97',
  'a196b4935f56c12c1aba2120c19fe3684601927a41dd1565ca33edd2b1922781',
  'bf42dd8ea2826c82e7424d05672b1859752e957fb63238a9ab268f9d01a3e939',
]);
const BLOCKED_LOWER_TOKENS = new Set(['bf42dd8ea2826c82e7424d05672b1859752e957fb63238a9ab268f9d01a3e939']);
const BLOCKED_PAIRS = new Set(['f37e1dd4074bdf57e203350ed2d8395001bbb5f45fb33564c6873a84588db043']);
export const EMAIL_RE = /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/g;
const sha = (s) => createHash('sha256').update(s).digest('hex');

const NAMED_ENTITIES = { commat: '@', period: '.', amp: '&', lowbar: '_', plus: '+', hyphen: '-', dash: '-', percnt: '%' };
/** Decode percent-encoding, HTML entities and JS \x / \u escapes (two passes). */
export function decodeObfuscation(text) {
  let s = text;
  for (let pass = 0; pass < 2; pass++) {
    s = s
      .replace(/%([0-9A-Fa-f]{2})/g, (_, h) => String.fromCharCode(parseInt(h, 16)))
      .replace(/&#x([0-9A-Fa-f]+);?/g, (_, h) => String.fromCharCode(parseInt(h, 16)))
      .replace(/&#([0-9]+);?/g, (_, d) => String.fromCharCode(Number(d)))
      .replace(/&([a-z]+);/gi, (m, n) => NAMED_ENTITIES[n.toLowerCase()] ?? m)
      .replace(/\\x([0-9A-Fa-f]{2})/g, (_, h) => String.fromCharCode(parseInt(h, 16)))
      .replace(/\\u([0-9A-Fa-f]{4})/g, (_, h) => String.fromCharCode(parseInt(h, 16)));
  }
  return s;
}

function addressHits(text, hits) {
  for (const m of text.matchAll(EMAIL_RE)) {
    const [local, domain] = m[0].toLowerCase().split('@');
    if (PERSONAL_DOMAINS.some((d) => domain === d || domain.endsWith('.' + d)) || /^yahoo\.|^gmx\./.test(domain)) hits.add('personal-mailbox-domain');
    if (PERSONAL_LOCAL_PART.test(local)) hits.add('personal-local-part');
  }
}

function nameHits(text, hits) {
  const tokens = text.split(/[^A-Za-z]+/).filter(Boolean);
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    if (BLOCKED_TOKENS.has(sha(t)) || BLOCKED_LOWER_TOKENS.has(sha(t.toLowerCase()))) hits.add('blocked-name-token');
    if (i + 1 < tokens.length && BLOCKED_PAIRS.has(sha(t.toLowerCase() + ' ' + tokens[i + 1].toLowerCase()))) hits.add('blocked-name-pair');
  }
}

/**
 * Text: address and name checks on the raw text and on its decoded form.
 * Binary (NUL byte in the first 8 KB): address checks on the raw bytes only (latin1),
 * because name tokens occur by chance in compressed media.
 */
export function findIdentityLeaks(input, { binary = false } = {}) {
  const hits = new Set();
  const raw = typeof input === 'string' ? input : input.toString('latin1');
  addressHits(raw, hits);
  if (!binary) {
    const decoded = decodeObfuscation(raw);
    if (decoded !== raw) addressHits(decoded, hits);
    nameHits(raw, hits);
    if (decoded !== raw) nameHits(decoded, hits);
  }
  return [...hits];
}

export function isBinary(buf) {
  return buf.subarray(0, 8192).includes(0);
}

export function scanFile(path) {
  const buf = readFileSync(path);
  const binary = isBinary(buf);
  return findIdentityLeaks(binary ? buf : buf.toString('utf8'), { binary });
}

/** Every tracked file Netlify publishes from `root` (all extensions; node_modules is not served). */
export function publishedFiles(root) {
  const out = execFileSync('git', ['ls-files', '-z'], { cwd: root, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
  return out.split('\0').filter(Boolean).filter((f) => !f.startsWith('node_modules/')).map((f) => join(root, f));
}

export function walk(dir, acc = []) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, acc); else acc.push(p);
  }
  return acc;
}

/**
 * First-name mentions in prose, used for published docs/. Word-bounded and case-insensitive, built
 * from character codes. The review-slot marker ("{{" immediately before the word) is not a mention,
 * so slot handling stays with the slot scan. Text is checked raw and after decodeObfuscation().
 * Returns the 1-based line numbers that mention the name.
 */
const FIRST_WORD = new RegExp('(?<!\\{\\{)\\b' + FIRST + '\\b', 'i');
export function findNameMentions(text) {
  const lines = String(text).split('\n');
  const out = [];
  lines.forEach((line, i) => {
    if (FIRST_WORD.test(line) || FIRST_WORD.test(decodeObfuscation(line))) out.push(i + 1);
  });
  return out;
}

/** Published docs/ files under root (tracked, all extensions) with first-name mentions: "file:line". */
export function docsNameMentions(root) {
  const hits = [];
  for (const f of publishedFiles(root)) {
    const rel = f.slice(root.length + 1).split('\\').join('/');
    if (!rel.startsWith('docs/')) continue;
    const buf = readFileSync(f);
    for (const n of findNameMentions(buf.toString(isBinary(buf) ? 'latin1' : 'utf8'))) hits.push(rel + ':' + n);
  }
  return hits;
}
