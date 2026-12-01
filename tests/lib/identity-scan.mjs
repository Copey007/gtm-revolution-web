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

const NAMED_ENTITIES = {
  commat: '@', period: '.', amp: '&', lowbar: '_', plus: '+', hyphen: '-', dash: '-', percnt: '%',
  shy: '\u00ad', zwsp: '\u200b', zerowidthspace: '\u200b', zwj: '\u200d', zwnj: '\u200c', nbsp: ' ',
};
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

const BASE64_RUN = /[A-Za-z0-9+/_-]{16,}={0,2}/g;
/** Addresses hidden in base64 runs (each run decoded at the four alignments). */
function base64AddressHits(text, hits) {
  for (const m of text.matchAll(BASE64_RUN)) {
    if (m[0].length > 1 << 20) continue;
    for (let shift = 0; shift < 4; shift++) {
      const run = m[0].slice(shift).replace(/-/g, '+').replace(/_/g, '/');
      addressHits(Buffer.from(run, 'base64').toString('latin1'), hits);
    }
  }
}

// Byte markers that start an encoded '@' (percent, entity, escape forms) or a UTF-16 '@'.
const ENCODED_AT_MARKERS = ['%40', '%2540', '&#64', '&#x40', '&#X40', '&commat', '\\x40', '\\u0040'].map((s) => Buffer.from(s));
const UTF16_AT_MARKERS = [Buffer.from([0x40, 0]), Buffer.from([0, 0x40])];
const WINDOW = 512;
function* windowsAround(buf, marker) {
  for (let i = buf.indexOf(marker); i !== -1; i = buf.indexOf(marker, i + 1)) {
    yield buf.subarray(Math.max(0, i - WINDOW), Math.min(buf.length, i + WINDOW)).toString('latin1');
  }
}

/**
 * Text: address and name checks on the raw text and on its decoded form, plus addresses inside
 * base64 runs.
 * Binary (NUL byte in the first 8 KB): address checks on the raw bytes (latin1), on decoded
 * windows around encoded '@' markers, and on NUL-stripped windows around UTF-16 '@' (covers
 * UTF-16 text files and NUL-prefixed files). Name tokens are not checked on binaries, because
 * they occur by chance in compressed media.
 */
export function findIdentityLeaks(input, { binary = false } = {}) {
  const hits = new Set();
  const raw = typeof input === 'string' ? input : input.toString('latin1');
  addressHits(raw, hits);
  if (!binary) {
    const decoded = decodeObfuscation(raw);
    if (decoded !== raw) addressHits(decoded, hits);
    base64AddressHits(raw, hits);
    nameHits(raw, hits);
    if (decoded !== raw) nameHits(decoded, hits);
    return [...hits];
  }
  const buf = typeof input === 'string' ? Buffer.from(input, 'latin1') : input;
  for (const marker of ENCODED_AT_MARKERS) {
    for (const w of windowsAround(buf, marker)) addressHits(decodeObfuscation(w), hits);
  }
  for (const marker of UTF16_AT_MARKERS) {
    for (const w of windowsAround(buf, marker)) {
      const stripped = w.replace(/\0/g, '');
      addressHits(stripped, hits);
      addressHits(decodeObfuscation(stripped), hits);
    }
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
 * First-name mentions in prose, used for published docs/. The name is built from character codes.
 * Matching ignores case and treats anything that is not a letter (including '_' and digits) as a
 * word break. Before matching, only the exact review-slot tokens are removed: "{{" + upper-case
 * name + ":" ... "}}", and the back-quoted bare marker "`{{" + upper-case name + "`". Any other
 * brace form, case or spacing still counts as a mention (the slot scan reports it as well).
 * Each line is checked as written and in normalised forms: decoded (percent, entities, escapes),
 * NFKC (full-width letters), zero-width characters and soft hyphens removed, common Cyrillic and
 * Greek look-alike letters folded to Latin, and HTML tags removed (joined, and replaced by a space).
 * Returns the 1-based line numbers that mention the name.
 */
const UPPER_FIRST = FIRST.toUpperCase();
const SLOT_TOKENS = [
  new RegExp('\\{\\{' + UPPER_FIRST + ':[^}\\n]*\\}\\}', 'g'),
  new RegExp('`\\{\\{' + UPPER_FIRST + '`', 'g'),
];
const NAME_WORD = new RegExp('(?<![\\p{L}\\p{M}])' + FIRST + '(?![\\p{L}\\p{M}])', 'iu');
const INVISIBLE = /[\u00ad\u034f\u061c\u115f\u1160\u17b4\u17b5\u180e\u200b-\u200f\u202a-\u202e\u2060-\u2064\u206a-\u206f\ufeff]/g;
const LOOKALIKES = {
  '\u0430': 'a', '\u0410': 'A', '\u0435': 'e', '\u0415': 'E', '\u043e': 'o', '\u041e': 'O', '\u0440': 'p', '\u0420': 'P',
  '\u0441': 'c', '\u0421': 'C', '\u0445': 'x', '\u0425': 'X', '\u0443': 'y', '\u0423': 'Y', '\u043a': 'k', '\u041a': 'K',
  '\u043c': 'm', '\u041c': 'M', '\u0442': 't', '\u0422': 'T', '\u043d': 'h', '\u041d': 'H', '\u0432': 'b', '\u0412': 'B',
  '\u0456': 'i', '\u0406': 'I', '\u0458': 'j', '\u0408': 'J', '\u0455': 's', '\u0405': 'S', '\u0501': 'd', '\u04cf': 'l',
  '\u0433': 'r', '\u0491': 'r',
  '\u0391': 'A', '\u0392': 'B', '\u0395': 'E', '\u0396': 'Z', '\u0397': 'H', '\u0399': 'I', '\u039a': 'K', '\u039c': 'M',
  '\u039d': 'N', '\u039f': 'O', '\u03a1': 'P', '\u03a4': 'T', '\u03a5': 'Y', '\u03a7': 'X', '\u03b1': 'a', '\u03bf': 'o',
  '\u03ba': 'k', '\u03c1': 'p',
};
const LOOKALIKE_RE = new RegExp('[' + Object.keys(LOOKALIKES).join('') + ']', 'g');
export function normaliseForNameCheck(line) {
  const base = decodeObfuscation(line).normalize('NFKC').replace(INVISIBLE, '').replace(LOOKALIKE_RE, (c) => LOOKALIKES[c]);
  return [base, base.replace(/<[^<>]*>/g, ''), base.replace(/<[^<>]*>/g, ' ')];
}
export function stripSlotTokens(line) {
  return SLOT_TOKENS.reduce((s, re) => s.replace(re, ' '), line);
}
export function findNameMentions(text) {
  const out = [];
  String(text).split('\n').forEach((line, i) => {
    const stripped = stripSlotTokens(line);
    if ([stripped, ...normaliseForNameCheck(stripped)].some((v) => NAME_WORD.test(v))) out.push(i + 1);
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

/**
 * Published files (relative paths) that carry an address on `domain` (or a subdomain) other than
 * those in `allowed`. Text is checked raw and decoded; binaries only if the domain bytes occur.
 */
export function unexpectedDomainAddresses(root, domain, allowed) {
  const ok = new Set(allowed.map((a) => a.toLowerCase()));
  const d = domain.toLowerCase();
  const out = [];
  for (const f of publishedFiles(root)) {
    const buf = readFileSync(f);
    if (buf.indexOf(d) === -1 && buf.indexOf(d.toUpperCase()) === -1) continue;
    const text = buf.toString(isBinary(buf) ? 'latin1' : 'utf8');
    const found = [...(text.match(EMAIL_RE) || []), ...(decodeObfuscation(text).match(EMAIL_RE) || [])]
      .map((e) => e.toLowerCase())
      .filter((e) => { const dom = e.split('@')[1]; return (dom === d || dom.endsWith('.' + d)) && !ok.has(e); });
    if (found.length) out.push(f.slice(root.length + 1).split('\\').join('/'));
  }
  return out;
}
