// RED fixtures for the narrow pins in w5-ag11-lowrisk.test.mjs: each mutant must be rejected.
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, mkdtempSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { execSync, spawnSync } from 'node:child_process';
import { test } from 'node:test';
import { checkAddressOnlyDiff, slotHits, slotAllowList, FAVICON_TAGS, LEGAL_FOOTER_TAGS } from './lib/diff-pins.mjs';
import { ROLE_ADDRESS } from './lib/role-address.mjs';

const ROOT = join(import.meta.dirname, '..');
const BASE = execSync('git show origin/main:security/index.html', { cwd: ROOT, encoding: 'utf8', maxBuffer: 64 << 20 });
const HEAD = readFileSync(join(ROOT, 'security/index.html'), 'utf8');
const SLOT = '{' + '{MARK';

function diffOf(before, after) {
  const dir = mkdtempSync(join(tmpdir(), 'pin-'));
  writeFileSync(join(dir, 'a.html'), before);
  writeFileSync(join(dir, 'b.html'), after);
  const r = spawnSync('git', ['diff', '--no-index', '--unified=0', 'a.html', 'b.html'], { cwd: dir, encoding: 'utf8' });
  return r.stdout;
}
const check = (after) => checkAddressOnlyDiff(diffOf(BASE, after), { extraAddedExact: [...FAVICON_TAGS, ...LEGAL_FOOTER_TAGS] });
const contactIdx = (lines) => lines.findIndex((l) => l.includes('data-retention schedule') && l.includes('contact'));

test('security pin: the contact-form rewrite on head passes (control)', () => {
  assert.ok(HEAD.includes('href="/#book-demo"'));
  assert.equal(HEAD.includes(ROLE_ADDRESS), false);
  assert.deepEqual(check(HEAD), []);
});

test('security pin: a favicon-only addition passes (control)', () => {
  const lines = BASE.split('\n');
  lines.splice(5, 0, FAVICON_TAGS[2]);
  assert.deepEqual(checkAddressOnlyDiff(diffOf(BASE, lines.join('\n')), { extraAddedExact: FAVICON_TAGS }), []);
});

test('security pin RED: contact swapped to an outside address fails', () => {
  const outside = 'security' + '@' + 'outside-example.test';
  const dirty = HEAD.replace('href="/#book-demo"', 'href="mailto:' + outside + '"').replace('Contact us', outside);
  assert.notDeepEqual(check(dirty), []);
});

test('security pin RED: contact swapped to a webmail address fails', () => {
  const webmail = 'someone' + '@' + 'gmail.com';
  const dirty = HEAD.replace('href="/#book-demo"', 'href="mailto:' + webmail + '"').replace('Contact us', webmail);
  assert.notDeepEqual(check(dirty), []);
});

test('security pin RED: duplicated contact line fails', () => {
  const lines = HEAD.split('\n');
  const i = contactIdx(lines);
  assert.ok(i >= 0);
  lines.splice(i, 0, lines[i]);
  assert.notDeepEqual(check(lines.join('\n')), []);
});

test('security pin RED: moved (reordered) line fails', () => {
  const lines = HEAD.split('\n');
  const i = lines.findIndex((l) => l.includes('class="sources"'));
  assert.ok(i >= 0);
  const [moved] = lines.splice(i, 1);
  lines.splice(lines.length - 2, 0, moved);
  assert.notDeepEqual(check(lines.join('\n')), []);
});

test('security pin RED: address swap plus a wording change on the same line fails', () => {
  const lines = HEAD.split('\n');
  const i = contactIdx(lines);
  lines[i] = lines[i].replace('contact', 'reach');
  assert.notDeepEqual(check(lines.join('\n')), []);
});

test('slot scan: the historical allow-listed line still passes (control)', () => {
  const body = readFileSync(join(ROOT, 'docs/trust/claims-evidence.md'), 'utf8');
  const list = [...slotAllowList()];
  assert.ok(list.some((e) => e.startsWith('docs/trust/claims-evidence.md\u0000')));
  assert.deepEqual(slotHits('docs/trust/claims-evidence.md', body, SLOT), []);
});

test('slot scan RED: a new slot added to claims-evidence.md fails', () => {
  const body = readFileSync(join(ROOT, 'docs/trust/claims-evidence.md'), 'utf8') + '\nContact: ' + SLOT + ': role address}}\n';
  assert.equal(slotHits('docs/trust/claims-evidence.md', body, SLOT).length, 1);
});

test('slot scan RED: a slot in a new docs/x.html page fails', () => {
  assert.equal(slotHits('docs/x.html', '<p>' + SLOT + ': contact}}</p>\n', SLOT).length, 1);
});

test('slot scan RED: the allow-listed line edited by one character fails', () => {
  const entry = [...slotAllowList()].find((e) => e.startsWith('docs/trust/claims-evidence.md\u0000'));
  const line = entry.split('\u0000')[1].replace('remain', 'remains');
  assert.equal(slotHits('docs/trust/claims-evidence.md', line + '\n', SLOT).length, 1);
});

test('slot scan RED: the allow-listed line copied into another file fails', () => {
  const entry = [...slotAllowList()].find((e) => e.startsWith('docs/trust/claims-evidence.md\u0000'));
  assert.equal(slotHits('docs/other.md', entry.split('\u0000')[1] + '\n', SLOT).length, 1);
});
