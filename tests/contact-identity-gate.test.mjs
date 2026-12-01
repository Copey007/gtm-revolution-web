// Contact-identity gate: the published site (this repo is served as-is, publish = ".")
// must only expose role contact addresses. Fails on personal mailbox domains, on any
// address whose local part is a personal first name used by the team ("mark"), and on
// individual surnames. Names are matched by SHA-256 so this file never contains them.
// Optional: GATE_BUILD_DIR=<dir> also scans a generator output directory.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import { join, relative, extname } from 'node:path';
import { execFileSync } from 'node:child_process';
import { test } from 'node:test';

const ROOT = join(import.meta.dirname, '..');
const TEXT_EXT = new Set(['.html', '.htm', '.js', '.mjs', '.cjs', '.json', '.webmanifest', '.txt', '.xml', '.md', '.py', '.srt', '.vtt', '.toml', '.css', '.svg', '']);
const PERSONAL_DOMAINS = [
  'gmail.com', 'googlemail.com', 'ymail.com', 'yahoo.com', 'rocketmail.com', 'hotmail.com',
  'outlook.com', 'live.com', 'msn.com', 'icloud.com', 'me.com', 'mac.com', 'aol.com',
  'proton.me', 'protonmail.com', 'pm.me', 'gmx.com', 'gmx.net', 'mail.com', 'zoho.com',
  'fastmail.com', 'hey.com', 'yandex.com', 'tutanota.com',
];
const PERSONAL_LOCAL_PARTS = /^mark([._+-]|$)/i;
// sha256 of blocked single tokens (case-sensitive) and of blocked lowercase token pairs.
const BLOCKED_TOKENS = new Set([
  '5c6f363cda91df9d3c2f4a192dcd177eeb826a6b423ebb044a0b8aea4a8f9c97',
  'a196b4935f56c12c1aba2120c19fe3684601927a41dd1565ca33edd2b1922781',
  'bf42dd8ea2826c82e7424d05672b1859752e957fb63238a9ab268f9d01a3e939',
]);
const BLOCKED_LOWER_TOKENS = new Set(['bf42dd8ea2826c82e7424d05672b1859752e957fb63238a9ab268f9d01a3e939']);
const BLOCKED_PAIRS = new Set(['f37e1dd4074bdf57e203350ed2d8395001bbb5f45fb33564c6873a84588db043']);
const EMAIL_RE = /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/g;

const sha = (s) => createHash('sha256').update(s).digest('hex');

function publishedFiles() {
  const out = execFileSync('git', ['ls-files', '-z'], { cwd: ROOT, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
  return out.split('\0').filter(Boolean)
    .filter((f) => !f.startsWith('node_modules/'))
    .filter((f) => TEXT_EXT.has(extname(f).toLowerCase()))
    .map((f) => join(ROOT, f));
}

function walk(dir, acc = []) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, acc);
    else if (TEXT_EXT.has(extname(name).toLowerCase())) acc.push(p);
  }
  return acc;
}

export function findIdentityLeaks(text) {
  const hits = [];
  for (const m of text.matchAll(EMAIL_RE)) {
    const [local, domain] = m[0].toLowerCase().split('@');
    if (PERSONAL_DOMAINS.some((d) => domain === d || domain.endsWith('.' + d))) hits.push('personal-mailbox-domain');
    else if (/^yahoo\.|^gmx\./.test(domain)) hits.push('personal-mailbox-domain');
    if (PERSONAL_LOCAL_PARTS.test(local)) hits.push('personal-local-part');
  }
  const tokens = text.split(/[^A-Za-z]+/).filter(Boolean);
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    if (BLOCKED_TOKENS.has(sha(t)) || BLOCKED_LOWER_TOKENS.has(sha(t.toLowerCase()))) hits.push('blocked-name-token');
    if (i + 1 < tokens.length && BLOCKED_PAIRS.has(sha(t.toLowerCase() + ' ' + tokens[i + 1].toLowerCase()))) hits.push('blocked-name-pair');
  }
  return hits;
}

function scan(files, base) {
  const report = [];
  for (const f of files) {
    const hits = findIdentityLeaks(readFileSync(f, 'utf8'));
    if (hits.length) report.push(relative(base, f) + ': ' + [...new Set(hits)].join(','));
  }
  return report;
}

test('gate self-check: detector flags the patterns it is meant to block', () => {
  assert.deepEqual(findIdentityLeaks('write to someone' + '@' + 'gmail.com'), ['personal-mailbox-domain']);
  assert.deepEqual(findIdentityLeaks('mark' + '@' + 'example.org'), ['personal-local-part']);
  assert.deepEqual(findIdentityLeaks('mark.x' + '@' + 'example.org'), ['personal-local-part']);
  assert.deepEqual(findIdentityLeaks('hello' + '@' + 'a-gent.co privacy' + '@' + 'a-gent.co'), []);
  assert.deepEqual(findIdentityLeaks('marketing' + '@' + 'a-gent.co'), []);
  assert.deepEqual(findIdentityLeaks('Teams cope with change; bookmark@ is not an address'), []);
});

test('published site files contain no personal contact addresses or individual names', () => {
  const files = publishedFiles();
  assert.ok(files.length > 100, 'expected the published tree, got ' + files.length + ' files');
  const report = scan(files, ROOT);
  assert.equal(report.length, 0, 'identity leaks in published files:\n' + report.join('\n'));
});

test('generator output (GATE_BUILD_DIR) contains no personal contact addresses or individual names', (t) => {
  const dir = process.env.GATE_BUILD_DIR;
  if (!dir) return t.skip('GATE_BUILD_DIR not set');
  assert.ok(existsSync(dir), dir);
  const report = scan(walk(dir), dir);
  assert.equal(report.length, 0, 'identity leaks in generator output:\n' + report.join('\n'));
});

// Merge blocker (reported as TODO, not a failure): the role address below is a placeholder
// until a mailbox that reaches a person is verified for a-gent.co. Swap it site-wide, then
// remove the `todo` flag so this becomes a hard assertion.
const ROLE_ADDRESS_PLACEHOLDER = 'pending-role-address' + '@' + 'a-gent.co';
test('role contact address is a verified mailbox, not the placeholder', { todo: 'placeholder role address must be replaced before merge' }, () => {
  const hits = publishedFiles().filter((f) => readFileSync(f, 'utf8').includes(ROLE_ADDRESS_PLACEHOLDER));
  assert.equal(hits.length, 0, hits.length + ' files still use the placeholder');
});
