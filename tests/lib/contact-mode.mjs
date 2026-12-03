// Render the public contact path in either card-G mode, from the single config in
// tests/lib/role-address.mjs. The general contact address on the site domain is left
// unchanged in both modes. Option 1 keeps ROLE_ADDRESS for personal-form swaps.
// Option 2 rewrites every mailto and every address-shaped string except the general
// contact address, which may remain as a mailto.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { execFileSync } from 'node:child_process';
import {
  CONTACT_FORM_HREF, CONTACT_FORM_LABEL, CONTACT_MODE, CONTACT_MODES, ROLE_ADDRESS,
} from './role-address.mjs';
import { EMAIL_RE, isBinary, publishedFiles } from './identity-scan.mjs';

export const GENERAL_CONTACT = 'contact' + '@' + 'a-gent.co';
const SKIP_PREFIX = ['node_modules/', 'tests/', '.git/'];
const SKIP_EXT = /\.(mp4|jpe?g|png|gif|webp|ico|woff2?|ttf|eot|bin)$/i;
const GENERAL_RE = new RegExp(GENERAL_CONTACT.replace(/[.@]/g, '\\$&'), 'gi');
const HOLD_MAILTO = '__HOLD_MAILTO_GENERAL_CONTACT__';
const HOLD_ADDR = '__HOLD_GENERAL_CONTACT__';

export function isPublishedTextPath(rel) {
  const n = rel.replace(/\\/g, '/');
  if (SKIP_PREFIX.some((p) => n === p.slice(0, -1) || n.startsWith(p))) return false;
  if (SKIP_EXT.test(n)) return false;
  return true;
}

export function renderMailto(address = ROLE_ADDRESS, label = address) {
  return '<a href="mailto:' + address + '">' + label + '</a>';
}

export function renderFormLink(label = CONTACT_FORM_LABEL) {
  return '<a href="' + CONTACT_FORM_HREF + '" data-demo-open>' + label + '</a>';
}

export function countGeneralContact(text) {
  return (String(text).match(GENERAL_RE) || []).length;
}

export function countGeneralContactInTree(root) {
  let n = 0;
  for (const abs of publishedTextFiles(root)) {
    n += countGeneralContact(readFileSync(abs, 'utf8'));
  }
  return n;
}

/** Count general-contact occurrences in published text files at a git ref (computed, not pinned). */
export function countGeneralContactAtRef(repoRoot, ref) {
  let out = '';
  try {
    out = execFileSync('git', ['grep', '-o', '-I', '-i', '-F', GENERAL_CONTACT, ref, '--', '.', ':!node_modules'], {
      cwd: repoRoot, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024,
    });
  } catch (e) {
    if (e.status === 1) out = e.stdout || '';
    else throw e;
  }
  const prefix = ref + ':';
  let n = 0;
  for (const line of out.split('\n')) {
    if (!line) continue;
    const rest = line.startsWith(prefix) ? line.slice(prefix.length) : line;
    const idx = rest.lastIndexOf(':');
    const rel = idx === -1 ? rest : rest.slice(0, idx);
    if (isPublishedTextPath(rel)) n++;
  }
  return n;
}

function holdGeneral(s) {
  const mailtoRe = new RegExp('mailto:' + GENERAL_CONTACT.replace(/[.@]/g, '\\$&'), 'gi');
  return s.replace(mailtoRe, HOLD_MAILTO).replace(GENERAL_RE, HOLD_ADDR);
}

function restoreGeneral(s) {
  return s.split(HOLD_MAILTO).join('mailto:' + GENERAL_CONTACT).split(HOLD_ADDR).join(GENERAL_CONTACT);
}

function tidyJsonCommas(s) {
  return s
    .replace(/,\s*,/g, ',')
    .replace(/\{\s*,/g, '{')
    .replace(/,\s*([}\]])/g, '$1');
}

function labelFromInner(inner) {
  const t = String(inner).replace(/<[^>]+>/g, '').trim();
  if (!t || EMAIL_RE.test(t) || t.toLowerCase() === ROLE_ADDRESS.toLowerCase()) return CONTACT_FORM_LABEL;
  return inner;
}

/** Rewrite one document into the selected contact mode. */
export function rewriteText(text, mode = CONTACT_MODE) {
  if (!CONTACT_MODES.includes(mode)) throw new Error('unknown CONTACT_MODE: ' + mode);
  let s = String(text);
  if (mode === 'role-mailbox') return s;

  s = holdGeneral(s);
  s = s.replace(/<a\b([^>]*)href=(["'])mailto:[^"']+\2([^>]*)>([\s\S]*?)<\/a>/gi, (_, pre, _q, post, inner) => {
    const attrs = (pre + post).replace(/\s*href=(["'])[^"']+\1/i, '').replace(/\s+/g, ' ').trim();
    const extra = attrs ? ' ' + attrs : '';
    return '<a href="' + CONTACT_FORM_HREF + '" data-demo-open' + extra + '>' + labelFromInner(inner) + '</a>';
  });
  s = s.replace(/\[[^\]]*\]\(mailto:[^)]+\)/gi, '[' + CONTACT_FORM_LABEL + '](' + CONTACT_FORM_HREF + ')');
  s = s.replace(/mailto:[^\s"'<>]+/gi, CONTACT_FORM_HREF);
  s = s.replace(/Please email [^\s<]+ and mention/gi, 'Please use the contact form and mention');
  s = s.replace(/([,{"\s])"email"\s*:\s*"[^"]*"/gi, '$1');
  s = tidyJsonCommas(s);
  s = s.replace(EMAIL_RE, CONTACT_FORM_LABEL);
  return restoreGeneral(s);
}

export function publishedTextFiles(root) {
  return publishedFiles(root).filter((abs) => {
    const rel = relative(root, abs).split('\\').join('/');
    if (!isPublishedTextPath(rel)) return false;
    try {
      return !isBinary(readFileSync(abs));
    } catch {
      return false;
    }
  });
}

/** Apply a contact mode to every published text file under root. Returns the list of relative paths changed. */
export function applyContactMode(root, mode = CONTACT_MODE) {
  const changed = [];
  for (const abs of publishedTextFiles(root)) {
    const before = readFileSync(abs, 'utf8');
    const after = rewriteText(before, mode);
    if (after !== before) {
      writeFileSync(abs, after);
      changed.push(relative(root, abs).split('\\').join('/'));
    }
  }
  return changed;
}

/** Copy published text files from src to dest, then apply mode. */
export function renderPublishedTree(src, dest, mode = CONTACT_MODE) {
  mkdirSync(dest, { recursive: true });
  const files = publishedTextFiles(src);
  for (const abs of files) {
    const rel = relative(src, abs).split('\\').join('/');
    const to = join(dest, rel);
    mkdirSync(dirname(to), { recursive: true });
    const body = rewriteText(readFileSync(abs, 'utf8'), mode);
    writeFileSync(to, body);
  }
  return files.length;
}
