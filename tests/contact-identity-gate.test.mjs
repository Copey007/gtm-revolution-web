// Contact-identity gate. The site publishes the repo as-is (netlify.toml publish = "."), so
// every tracked file outside node_modules is public, whatever its extension. The gate fails on
// personal-mailbox domains, on a personal first name used as an address local part, and on
// blocked individual name tokens, including percent-encoded, HTML-entity and JS-escaped forms;
// binary files get a raw byte search for addresses. Detection lives in tests/lib/identity-scan.mjs,
// where names are compared by SHA-256 or assembled from character codes, so neither this file nor
// the helper contains a personal name or address literally. Fixture addresses are built at runtime.
// Optional: GATE_BUILD_DIR=<dir> also scans a generator output directory.
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, mkdtempSync, existsSync } from 'node:fs';
import { join, relative } from 'node:path';
import { tmpdir } from 'node:os';
import { execFileSync } from 'node:child_process';
import { test } from 'node:test';
import { docsNameMentions, findIdentityLeaks, findNameMentions, publishedFiles, scanFile, walk } from './lib/identity-scan.mjs';
import { ROLE_ADDRESS, ROLE_ADDRESS_IS_PLACEHOLDER } from './lib/role-address.mjs';
import { GENERAL_CONTACT } from './lib/contact-mode.mjs';
import * as scanLib from './lib/identity-scan.mjs';
import { APPROVED_ROLE_ADDRESS_SHA256, rolePinProblems } from './lib/role-address.mjs';

const ROOT = join(import.meta.dirname, '..');
const FIRST = String.fromCharCode(109, 97, 114, 107);
const WEBMAIL = 'someone.private' + '@' + 'gmail.com';
const pct = (s) => [...s].map((c) => '%' + c.charCodeAt(0).toString(16).padStart(2, '0').toUpperCase()).join('');

function scan(files, base) {
  const report = [];
  for (const f of files) {
    const hits = scanFile(f);
    if (hits.length) report.push(relative(base, f) + ': ' + hits.join(','));
  }
  return report;
}

test('gate self-check: detector flags the patterns it is meant to block', () => {
  assert.deepEqual(findIdentityLeaks('write to ' + WEBMAIL), ['personal-mailbox-domain']);
  assert.deepEqual(findIdentityLeaks(FIRST + '@' + 'example.org'), ['personal-local-part']);
  assert.deepEqual(findIdentityLeaks(FIRST + '.x' + '@' + 'example.org'), ['personal-local-part']);
  assert.deepEqual(findIdentityLeaks('hello' + '@' + 'a-gent.co privacy' + '@' + 'a-gent.co ' + ROLE_ADDRESS), []);
  assert.deepEqual(findIdentityLeaks(FIRST + 'eting' + '@' + 'a-gent.co'), []);
  assert.deepEqual(findIdentityLeaks('Teams cope with change; book' + FIRST + '@ is not an address'), []);
  assert.deepEqual(findIdentityLeaks(pct(WEBMAIL)), ['personal-mailbox-domain']);
  assert.deepEqual(findIdentityLeaks('someone.private&' + '#64;gmail&' + '#46;com'), ['personal-mailbox-domain']);
  assert.deepEqual(findIdentityLeaks('someone.private&' + 'commat;gmail.com'), ['personal-mailbox-domain']);
  assert.deepEqual(findIdentityLeaks('someone.private\\' + 'x40gmail.com'), ['personal-mailbox-domain']);
  assert.deepEqual(findIdentityLeaks(Buffer.concat([Buffer.from([0, 1, 2]), Buffer.from(WEBMAIL)]), { binary: true }), ['personal-mailbox-domain']);
});

test('published files (all extensions, outside node_modules) contain no personal contact addresses or individual names', () => {
  const files = publishedFiles(ROOT);
  assert.ok(files.length > 400, 'expected the published tree, got ' + files.length + ' files');
  const report = scan(files, ROOT);
  assert.equal(report.length, 0, 'identity leaks in published files:\n' + report.join('\n'));
});

test('gate RED fixtures: .csv, .yml, image with appended address, percent-encoded and entity-encoded copies all fail', () => {
  const dir = mkdtempSync(join(tmpdir(), 'gate-fixture-'));
  execFileSync('git', ['init', '-q'], { cwd: dir });
  const png = readFileSync(join(ROOT, 'favicon-32x32.png'));
  const fixtures = {
    'data/contacts.csv': 'name,email\nOwner,' + WEBMAIL + '\n',
    'config/site.yml': 'contact: ' + FIRST + '@' + 'a-gent.co\n',
    'assets/badge.png': Buffer.concat([png, Buffer.from('\n' + WEBMAIL + '\n')]),
    'pages/encoded.html': '<a href="mailto:' + pct(WEBMAIL) + '">Contact</a>\n',
    'pages/entity.html': '<p>someone.private&' + '#64;gmail&' + '#x2e;com</p>\n',
    'clean.html': '<p>' + ROLE_ADDRESS + '</p>\n',
  };
  for (const [name, body] of Object.entries(fixtures)) {
    execFileSync('mkdir', ['-p', join(dir, name, '..')]);
    writeFileSync(join(dir, name), body);
  }
  execFileSync('git', ['add', '-A'], { cwd: dir });
  const flagged = scan(publishedFiles(dir), dir).map((l) => l.split(':')[0]).sort();
  assert.deepEqual(flagged, ['assets/badge.png', 'config/site.yml', 'data/contacts.csv', 'pages/encoded.html', 'pages/entity.html']);
  assert.ok(png.subarray(0, 8192).includes(0), 'PNG fixture must exercise the binary path');
});

test('published docs/ never name the owner by first name (review-slot marker excepted)', () => {
  assert.deepEqual(docsNameMentions(ROOT), []);
});

test('docs name check RED fixtures: plain, capitalised and entity-encoded mentions fail; slot marker and other words pass', () => {
  const NAME = String.fromCharCode(77, 97, 114, 107);
  assert.deepEqual(findNameMentions('Supplied by ' + NAME + ' in chat.'), [1]);
  assert.deepEqual(findNameMentions('ok\n' + NAME.toUpperCase() + ' signed off'), [2]);
  assert.deepEqual(findNameMentions('by &' + '#77;ark today'), [1]);
  assert.deepEqual(findNameMentions('The `{{' + NAME.toUpperCase() + ': contact}}` slot. No `{{' + NAME.toUpperCase() + '` slots remain.'), []);
  assert.deepEqual(findNameMentions(NAME.toLowerCase() + 'eting, ' + NAME.toLowerCase() + 'down, land' + NAME.toLowerCase() + ', the owner'), []);
  const dir = mkdtempSync(join(tmpdir(), 'docs-name-'));
  execFileSync('git', ['init', '-q'], { cwd: dir });
  execFileSync('mkdir', ['-p', join(dir, 'docs/trust')]);
  writeFileSync(join(dir, 'docs/trust/claims-evidence.md'), '# Evidence\n\n- Address supplied by ' + NAME + ' in chat.\n- The `{{' + NAME.toUpperCase() + ': x}}` slot was filled.\n');
  writeFileSync(join(dir, 'docs/x.html'), '<p>Contact the owner.</p>\n');
  writeFileSync(join(dir, 'about.md'), 'Outside docs/: ' + NAME + '\n');
  execFileSync('git', ['add', '-A'], { cwd: dir });
  assert.deepEqual(docsNameMentions(dir), ['docs/trust/claims-evidence.md:3']);
});

// Site-domain addresses are limited to the role address plus the general contact address that
// main already publishes (left unchanged in both contact modes).
const SITE_DOMAIN_ADDRESSES = [ROLE_ADDRESS, GENERAL_CONTACT];
test('published files use only allow-listed a-gent.co addresses', () => {
  assert.equal(typeof scanLib.unexpectedDomainAddresses, 'function', 'helper exists');
  assert.deepEqual(scanLib.unexpectedDomainAddresses(ROOT, 'a-gent.co', SITE_DOMAIN_ADDRESSES), []);
});

// Role-address pin: until card B sets APPROVED_ROLE_ADDRESS_SHA256 the role address must stay the
// placeholder; afterwards it must hash to the pinned value. Either way it cannot drift unnoticed.
test('role address matches its pin (placeholder until an approved hash is set)', () => {
  assert.deepEqual(rolePinProblems({ address: ROLE_ADDRESS, isPlaceholder: ROLE_ADDRESS_IS_PLACEHOLDER, pinnedSha256: APPROVED_ROLE_ADDRESS_SHA256 }), []);
});

test('generator output (GATE_BUILD_DIR) contains no personal contact addresses or individual names', (t) => {
  const dir = process.env.GATE_BUILD_DIR;
  if (!dir) return t.skip('GATE_BUILD_DIR not set');
  assert.ok(existsSync(dir), dir);
  const report = scan(walk(dir), dir);
  assert.equal(report.length, 0, 'identity leaks in generator output:\n' + report.join('\n'));
});

// Merge blocker (reported as TODO, not a failure) while ROLE_ADDRESS is the placeholder.
// After a monitored mailbox is verified: swap ROLE_ADDRESS (tests/lib/role-address.mjs) and the
// site-wide copies, set ROLE_ADDRESS_IS_PLACEHOLDER = false, and this becomes a hard assertion.
test('role contact address is a verified mailbox, not the placeholder', { todo: ROLE_ADDRESS_IS_PLACEHOLDER && 'placeholder role address must be replaced before merge' }, () => {
  assert.equal(ROLE_ADDRESS_IS_PLACEHOLDER, false);
  const placeholder = 'pending-role-address' + '@' + 'a-gent.co';
  const hits = publishedFiles(ROOT).filter((f) => readFileSync(f, 'latin1').includes(placeholder));
  assert.equal(hits.length, 0, hits.length + ' files still use the placeholder');
});
