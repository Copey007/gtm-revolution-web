// Render the public contact path in either card-G mode, from the single config in
// tests/lib/role-address.mjs. Option 1 keeps ROLE_ADDRESS (the one address constant).
// Option 2 rewrites every mailto and every address-shaped string to the booking form.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import {
  CONTACT_FORM_HREF, CONTACT_FORM_LABEL, CONTACT_MODE, CONTACT_MODES, ROLE_ADDRESS,
} from './role-address.mjs';
import { EMAIL_RE, isBinary, publishedFiles } from './identity-scan.mjs';

const GENERAL_CONTACT = 'contact' + '@' + 'a-gent.co';
const SKIP_PREFIX = ['node_modules/', 'tests/', '.git/'];
const SKIP_EXT = /\.(mp4|jpe?g|png|gif|webp|ico|woff2?|ttf|eot|bin)$/i;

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

function unifyAddresses(text) {
  const re = new RegExp(GENERAL_CONTACT.replace(/[.@]/g, '\\$&'), 'gi');
  return text.replace(re, ROLE_ADDRESS);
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
  let s = unifyAddresses(String(text));
  if (mode === 'role-mailbox') return s;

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
  return s;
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
