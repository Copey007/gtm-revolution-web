// Red and green fixtures plus real-tree checks for the two card-G contact modes.
// Option 1: only the role address (ROLE_ADDRESS) appears, checked against the SHA-256 pin
// (null until card B). Option 2: no mailto: and no address-shaped strings.
// The placeholder todo in contact-identity-gate.test.mjs stays the merge blocker.
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { execFileSync } from 'node:child_process';
import { test } from 'node:test';
import {
  CONTACT_FORM_HREF, CONTACT_FORM_LABEL, CONTACT_MODE, CONTACT_MODES,
  ROLE_ADDRESS, ROLE_ADDRESS_IS_PLACEHOLDER, APPROVED_ROLE_ADDRESS_SHA256, rolePinProblems,
} from './lib/role-address.mjs';
import { rewriteText, renderMailto, renderFormLink, renderPublishedTree, publishedTextFiles } from './lib/contact-mode.mjs';
import { EMAIL_RE, findIdentityLeaks, unexpectedDomainAddresses, publishedFiles, scanFile } from './lib/identity-scan.mjs';

const ROOT = join(import.meta.dirname, '..');
const GENERAL = 'contact' + '@' + 'a-gent.co';
const WEBMAIL = 'someone.private' + '@' + 'gmail.com';

function emailHits(text) {
  const raw = text.match(EMAIL_RE) || [];
  return raw;
}
function hasMailto(text) {
  return /mailto:/i.test(text);
}

test('config: CONTACT_MODE is one of the two card-G options and the form href is the book-demo modal', () => {
  assert.ok(CONTACT_MODES.includes(CONTACT_MODE));
  assert.equal(CONTACT_FORM_HREF, '/#book-demo');
  assert.equal(typeof CONTACT_FORM_LABEL, 'string');
  assert.ok(CONTACT_FORM_LABEL.length > 0);
});

test('option 1 GREEN: a mailto and a general-contact line render as the role address only', () => {
  const src = '<a href="mailto:' + GENERAL + '">' + GENERAL + '</a>\nemail: ' + GENERAL + '\n';
  const out = rewriteText(src, 'role-mailbox');
  assert.equal(out.includes(GENERAL), false);
  assert.equal((out.match(new RegExp(ROLE_ADDRESS.replace(/[.@]/g, '\\$&'), 'g')) || []).length, 3);
  assert.equal(renderMailto(), '<a href="mailto:' + ROLE_ADDRESS + '">' + ROLE_ADDRESS + '</a>');
});

test('option 2 GREEN: mailto, JSON-LD email, form-error and bare addresses become form links with no address left', () => {
  const src = [
    '<a href="mailto:' + ROLE_ADDRESS + '">' + ROLE_ADDRESS + '</a>',
    '{"@type":"Organization","email":"' + ROLE_ADDRESS + '","url":"https://a-gent.co"}',
    "msg.textContent = 'Submission failed. Please email " + ROLE_ADDRESS + " and mention Book Demo.';",
    'Contact: ' + GENERAL,
    '[write](mailto:' + ROLE_ADDRESS + ')',
  ].join('\n');
  const out = rewriteText(src, 'contact-form');
  assert.equal(hasMailto(out), false, out);
  assert.deepEqual(emailHits(out), []);
  assert.equal(out.includes(ROLE_ADDRESS), false);
  assert.equal(out.includes(GENERAL), false);
  assert.ok(out.includes(CONTACT_FORM_HREF));
  assert.ok(out.includes('data-demo-open'));
  assert.ok(out.includes('Please use the contact form and mention Book Demo.'));
  assert.match(out, /"@type":"Organization","url":"https:\/\/a-gent\.co"/);
  assert.equal(renderFormLink().includes('mailto:'), false);
});

test('option 2 RED: an untransformed mailto or address is rejected by the option-2 assertions', () => {
  const dirty = '<a href="mailto:' + ROLE_ADDRESS + '">x</a> ' + WEBMAIL + '\n';
  assert.equal(hasMailto(dirty), true);
  assert.ok(emailHits(dirty).length > 0);
  const clean = rewriteText(dirty, 'contact-form');
  assert.equal(hasMailto(clean), false);
  assert.deepEqual(emailHits(clean), []);
});

test('option 1 real tree: published files contain no personal addresses and only the role address on a-gent.co', () => {
  assert.equal(CONTACT_MODE, 'role-mailbox');
  const files = publishedTextFiles(ROOT);
  assert.ok(files.length > 200, 'expected the published text tree, got ' + files.length);
  const leaks = [];
  const other = unexpectedDomainAddresses(ROOT, 'a-gent.co', [ROLE_ADDRESS]);
  for (const f of files) {
    const hits = scanFile(f);
    if (hits.length) leaks.push(relativeSafe(ROOT, f) + ': ' + hits.join(','));
  }
  assert.equal(leaks.length, 0, 'identity leaks:\n' + leaks.join('\n'));
  assert.deepEqual(other, [], 'unexpected a-gent.co addresses: ' + other.join(', '));
  assert.deepEqual(rolePinProblems({
    address: ROLE_ADDRESS,
    isPlaceholder: ROLE_ADDRESS_IS_PLACEHOLDER,
    pinnedSha256: APPROVED_ROLE_ADDRESS_SHA256,
  }), []);
});

test('option 2 real tree: a rendered copy has no mailto, no address-shaped strings, and no personal addresses', () => {
  const dest = mkdtempSync(join(tmpdir(), 'contact-form-'));
  const n = renderPublishedTree(ROOT, dest, 'contact-form');
  assert.ok(n > 200, 'rendered ' + n);
  execFileSync('git', ['init', '-q'], { cwd: dest });
  execFileSync('git', ['add', '-A'], { cwd: dest });
  const leaks = [];
  const mailto = [];
  const emails = [];
  for (const f of publishedFiles(dest)) {
    const rel = relativeSafe(dest, f);
    const buf = readFileSync(f);
    if (buf.subarray(0, 8192).includes(0)) continue;
    const text = buf.toString('utf8');
    const hits = findIdentityLeaks(text);
    if (hits.length) leaks.push(rel + ': ' + hits.join(','));
    if (hasMailto(text)) mailto.push(rel);
    const found = emailHits(text);
    if (found.length) emails.push(rel + ' (' + found.length + ')');
  }
  assert.equal(leaks.length, 0, 'identity leaks in option 2:\n' + leaks.join('\n'));
  assert.equal(mailto.length, 0, 'mailto remains in option 2:\n' + mailto.join('\n'));
  assert.equal(emails.length, 0, 'address-shaped strings remain in option 2:\n' + emails.join('\n'));
  const sample = readFileSync(join(dest, 'index.html'), 'utf8');
  assert.ok(sample.includes(CONTACT_FORM_HREF));
  assert.equal(sample.includes(ROLE_ADDRESS), false);
});

test('generators declare the same CONTACT_MODE, ROLE_ADDRESS and form href as the JS config', () => {
  for (const file of ['tools/generate_site.py', 'generator/generate_site.py']) {
    const t = readFileSync(join(ROOT, file), 'utf8');
    assert.match(t, /CONTACT_MODE\s*=\s*["']role-mailbox["']/);
    assert.match(t, /CONTACT_FORM_HREF\s*=\s*["']\/#book-demo["']/);
    assert.ok(t.includes("pending-role-address") && t.includes("a-gent.co"), file + ' must mention the role address constant');
    assert.match(t, /ROLE_ADDRESS\s*=/);
  }
});

function relativeSafe(root, abs) {
  return abs.slice(root.length + 1).split('\\').join('/');
}
