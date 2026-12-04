// Red and green fixtures for the contact pins and the identity scan (second hardening pass).
// Every personal-looking string here is assembled at runtime; nothing personal is written literally.
// Modules are imported as namespaces so a missing helper fails by assertion, not at load time.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync, mkdtempSync, mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { execSync, execFileSync, spawnSync } from 'node:child_process';
import { test } from 'node:test';
import * as pins from './lib/diff-pins.mjs';
import * as scan from './lib/identity-scan.mjs';
import * as role from './lib/role-address.mjs';

const ROOT = join(import.meta.dirname, '..');
const BASE = execSync('git show origin/main:security/index.html', { cwd: ROOT, encoding: 'utf8', maxBuffer: 64 << 20 });
const HEAD = readFileSync(join(ROOT, 'security/index.html'), 'utf8');
const OUTSIDE = 'security' + '@' + 'outside-example.test';
const WEBMAIL = 'someone.private' + '@' + 'gmail.com';
const NAME = String.fromCharCode(77, 97, 114, 107); // capitalised first name
const UPPER = NAME.toUpperCase();
const lower = NAME.toLowerCase();
const sha = (s) => createHash('sha256').update(s).digest('hex');
const fn = (mod, name) => { assert.equal(typeof mod[name], 'function', name + ' helper exists'); return mod[name]; };

function diffOf(before, after) {
  const dir = mkdtempSync(join(tmpdir(), 'pin-'));
  writeFileSync(join(dir, 'a.html'), before);
  writeFileSync(join(dir, 'b.html'), after);
  return spawnSync('git', ['diff', '--no-index', '--unified=0', 'a.html', 'b.html'], { cwd: dir, encoding: 'utf8' }).stdout;
}
function favicons() {
  assert.ok(Array.isArray(pins.FAVICON_TAGS) && pins.FAVICON_TAGS.length >= 7, 'exact favicon tag allowlist exists');
  return pins.FAVICON_TAGS;
}
const pinCheck = (after) => pins.checkAddressOnlyDiff(diffOf(BASE, after), { extraAddedExact: [...favicons(), ...pins.LEGAL_FOOTER_TAGS] });
const withLineAt = (text, idx, line) => { const l = text.split('\n'); l.splice(idx, 0, line); return l.join('\n'); };
const headIdx = BASE.split('\n').findIndex((l) => l.includes('</head>'));

// ---- 1. security pin: every added line is address-checked; only exact favicon tags may be added
test('pin GREEN: the head contact-form rewrite passes', () => {
  assert.deepEqual(pinCheck(HEAD), []);
});
test('pin GREEN: each exact favicon tag may be added on its own', () => {
  for (const tag of favicons()) assert.deepEqual(pinCheck(withLineAt(BASE, headIdx, tag)), [], tag);
});
test('pin RED (N15): a favicon link line carrying an outside mailto fails', () => {
  const line = '  <link rel="icon" href="/favicon.ico" sizes="32x32"><a href="mailto:' + OUTSIDE + '">x</a>';
  assert.notDeepEqual(pinCheck(withLineAt(BASE, headIdx, line)), []);
});
test('pin RED: a comment mentioning favicon with an outside address fails', () => {
  assert.notDeepEqual(pinCheck(withLineAt(BASE, headIdx, '  <!-- favicon contact ' + OUTSIDE + ' -->')), []);
});
test('pin RED: a near-copy of a favicon tag (changed href) fails', () => {
  const tag = favicons().find((t) => t.includes('<link'));
  assert.notDeepEqual(pinCheck(withLineAt(BASE, headIdx, tag.replace(/href="[^"]*"/, 'href="/other.ico"'))), []);
});
test('pin RED: an outside address added beside the role address on the swapped line fails', () => {
  assert.notDeepEqual(pinCheck(HEAD.replace('Contact us</a>', 'Contact us</a> or ' + OUTSIDE)), []);
});
test('pin RED: a percent-encoded outside mailto on an added line fails', () => {
  const enc = OUTSIDE.replace('@', '%40');
  assert.notDeepEqual(pinCheck(withLineAt(BASE, headIdx, '  <a href="mailto:' + enc + '">x</a>')), []);
});

// ---- 2. review-slot tokens: exact tokens only for the name check; case-insensitive slot scan
test('name check GREEN: exact review-slot tokens are not name mentions', () => {
  const f = fn(scan, 'findNameMentions');
  assert.deepEqual(f('The `{{' + UPPER + ': security contact email}}` slot was filled.'), []);
  assert.deepEqual(f('No `{{' + UPPER + '` slots remain.'), []);
});
test('name check RED: mixed-case, lowercase-prose and colon-less brace forms are mentions', () => {
  const f = fn(scan, 'findNameMentions');
  assert.deepEqual(f('Ask {{' + NAME + '}} first.'), [1]);
  assert.deepEqual(f('Ask {{' + lower + ' first.'), [1]);
  assert.deepEqual(f('Ask {{' + UPPER + '}} first.'), [1]);
  assert.deepEqual(f('Ask {{ ' + UPPER + ': x}} first.'), [1]);
});
test('slot scan RED: slot markers are detected regardless of case or inner spacing', () => {
  const slot = '{' + '{' + UPPER;
  assert.equal(pins.slotHits('docs/x.md', 'Ask {{' + NAME + '}}\n', slot).length, 1);
  assert.equal(pins.slotHits('docs/x.md', 'Ask {{' + lower + ' first\n', slot).length, 1);
  assert.equal(pins.slotHits('docs/x.md', 'Ask {{ ' + lower + ': x}}\n', slot).length, 1);
});
test('slot scan GREEN: the allow-listed history line and slot-free text pass', () => {
  const slot = '{' + '{' + UPPER;
  const body = readFileSync(join(ROOT, 'docs/trust/claims-evidence.md'), 'utf8');
  assert.deepEqual(pins.slotHits('docs/trust/claims-evidence.md', body, slot), []);
  assert.deepEqual(pins.slotHits('docs/x.md', 'Contact the owner. {{year}}\n', slot), []);
});

// ---- 3. name normalisation
const fullwidth = (s) => [...s].map((c) => String.fromCharCode(c.charCodeAt(0) + 0xfee0)).join('');
const RED_FORMS = {
  'underscore-joined': 'by_' + NAME + '_team',
  'digit-suffixed': 'ask ' + NAME + '2 today',
  'digit-prefixed': 'ask 2' + NAME + ' today',
  'zero-width space inside': 'ask ' + NAME.slice(0, 2) + '\u200b' + NAME.slice(2),
  'zero-width joiner inside': 'ask ' + NAME.slice(0, 1) + '\u200d' + NAME.slice(1),
  'soft hyphen char inside': 'ask ' + NAME.slice(0, 2) + '\u00ad' + NAME.slice(2),
  'soft hyphen entity inside': 'ask ' + NAME.slice(0, 2) + '&' + 'shy;' + NAME.slice(2),
  'full-width letters': 'ask ' + fullwidth(NAME),
  'tag split': 'ask ' + NAME.slice(0, 2) + '<b></b>' + NAME.slice(2),
  'tag wrapped part': 'ask <em>' + NAME.slice(0, 2) + '</em>' + NAME.slice(2),
  'Cyrillic a': 'ask ' + NAME.replace('a', '\u0430'),
  'Cyrillic capital M and k': 'ask ' + '\u041c' + NAME.slice(1, 3) + '\u043a',
};
for (const [label, text] of Object.entries(RED_FORMS)) {
  test('name check RED: ' + label, () => {
    assert.deepEqual(fn(scan, 'findNameMentions')(text), [1], label);
  });
}
test('name check GREEN: words that merely contain the name, and role wording, pass', () => {
  const f = fn(scan, 'findNameMentions');
  for (const ok of [lower + 'eting', 'land' + lower, 'book' + lower + 's', 're' + lower + 'able', 'trade' + lower + '2', 'the owner', '<b>owner</b> ' + lower + 'down']) {
    assert.deepEqual(f(ok), [], ok);
  }
});

// ---- 4. role-address pin
test('role pin GREEN: current state (no approved hash yet) is the placeholder', () => {
  const check = fn(role, 'rolePinProblems');
  assert.equal(role.APPROVED_ROLE_ADDRESS_SHA256, null, 'pin is set only when card B approves an address');
  assert.deepEqual(check({ address: role.ROLE_ADDRESS, isPlaceholder: role.ROLE_ADDRESS_IS_PLACEHOLDER, pinnedSha256: role.APPROVED_ROLE_ADDRESS_SHA256 }), []);
});
test('role pin RED (N7): another a-gent.co address with no approved hash fails', () => {
  const check = fn(role, 'rolePinProblems');
  assert.notDeepEqual(check({ address: 'other-role' + '@' + 'a-gent.co', isPlaceholder: false, pinnedSha256: null }), []);
  assert.notDeepEqual(check({ address: 'other-role' + '@' + 'a-gent.co', isPlaceholder: true, pinnedSha256: null }), []);
});
test('role pin RED: placeholder flag cleared without an approved hash fails', () => {
  assert.notDeepEqual(fn(role, 'rolePinProblems')({ address: role.ROLE_ADDRESS, isPlaceholder: false, pinnedSha256: null }), []);
});
test('role pin GREEN: an address matching the pinned hash passes (fixture address)', () => {
  const addr = 'role-fixture' + '@' + 'a-gent.co';
  assert.deepEqual(fn(role, 'rolePinProblems')({ address: addr, isPlaceholder: false, pinnedSha256: sha(addr) }), []);
});
test('role pin RED: a different a-gent.co address, a placeholder flag or a malformed hash with a pin set fails', () => {
  const check = fn(role, 'rolePinProblems');
  const addr = 'role-fixture' + '@' + 'a-gent.co';
  assert.notDeepEqual(check({ address: 'other-role' + '@' + 'a-gent.co', isPlaceholder: false, pinnedSha256: sha(addr) }), []);
  assert.notDeepEqual(check({ address: addr, isPlaceholder: true, pinnedSha256: sha(addr) }), []);
  assert.notDeepEqual(check({ address: addr, isPlaceholder: false, pinnedSha256: 'abc' }), []);
});
test('site addresses RED/GREEN: only allow-listed a-gent.co addresses may be published', () => {
  const list = fn(scan, 'unexpectedDomainAddresses');
  const dir = mkdtempSync(join(tmpdir(), 'dom-'));
  execFileSync('git', ['init', '-q'], { cwd: dir });
  writeFileSync(join(dir, 'ok.html'), '<a href="mailto:' + role.ROLE_ADDRESS + '">x</a>\n');
  writeFileSync(join(dir, 'bad.html'), '<a href="mailto:' + 'other-role' + '@' + 'a-gent.co">x</a>\n');
  writeFileSync(join(dir, 'enc.html'), '<a href="mailto:' + 'other-role' + '%40' + 'a-gent.co">x</a>\n');
  execFileSync('git', ['add', '-A'], { cwd: dir });
  assert.deepEqual(list(dir, 'a-gent.co', [role.ROLE_ADDRESS]).sort(), ['bad.html', 'enc.html']);
});

// ---- 5. base64, UTF-16 and NUL-prefixed forms
const b64At = (pre) => Buffer.from(pre + WEBMAIL + ' thanks').toString('base64');
const utf16le = (s) => Buffer.from(s, 'utf16le');
const PNG = readFileSync(join(ROOT, 'favicon-32x32.png'));
for (const pre of ['', 'x', 'xy']) {
  test('encoded RED: base64 address in HTML (offset ' + pre.length + ')', () => {
    assert.ok(scan.findIdentityLeaks('<img src="data:text/plain;base64,' + b64At(pre) + '">').includes('personal-mailbox-domain'));
  });
}
test('encoded GREEN: base64 of ordinary text in HTML passes', () => {
  assert.deepEqual(scan.findIdentityLeaks('<img src="data:text/plain;base64,' + Buffer.from('hello world, nothing here at all').toString('base64') + '">'), []);
});
function scanTemp(name, buf) {
  const dir = mkdtempSync(join(tmpdir(), 'enc-'));
  mkdirSync(dirname(join(dir, name)), { recursive: true });
  writeFileSync(join(dir, name), buf);
  return scan.scanFile(join(dir, name));
}
test('encoded RED: UTF-16LE address inside a PNG', () => {
  assert.ok(scanTemp('a.png', Buffer.concat([PNG, utf16le(WEBMAIL)])).includes('personal-mailbox-domain'));
});
test('encoded RED: UTF-16 (BOM) text file', () => {
  assert.ok(scanTemp('a.txt', Buffer.concat([Buffer.from([0xff, 0xfe]), utf16le('Contact ' + WEBMAIL + '\n')])).includes('personal-mailbox-domain'));
});
test('encoded RED: UTF-16BE text file', () => {
  const be = Buffer.from(utf16le('Contact ' + WEBMAIL)).swap16();
  assert.ok(scanTemp('b.txt', Buffer.concat([Buffer.from([0xfe, 0xff]), be])).includes('personal-mailbox-domain'));
});
test('encoded RED: NUL-prefixed HTML with a percent-encoded address', () => {
  assert.ok(scanTemp('n.html', Buffer.concat([Buffer.from([0]), Buffer.from('<a href="mailto:' + WEBMAIL.replace('@', '%40') + '">x</a>')])).includes('personal-mailbox-domain'));
});
test('encoded RED: percent-encoded address appended to a PNG', () => {
  assert.ok(scanTemp('p.png', Buffer.concat([PNG, Buffer.from(WEBMAIL.replace('@', '%40'))])).includes('personal-mailbox-domain'));
});
test('encoded GREEN: an unmodified PNG and a UTF-16 role address pass', () => {
  assert.deepEqual(scanTemp('c.png', PNG), []);
  assert.deepEqual(scanTemp('d.png', Buffer.concat([PNG, utf16le(role.ROLE_ADDRESS)])), []);
});
