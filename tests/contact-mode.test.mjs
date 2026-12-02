// Red and green fixtures plus real-tree checks for the two card-G contact modes.
// Option 1: ROLE_ADDRESS appears for personal-form swaps; the general contact address
// stays as on main (count computed from origin/main in the count test, not pinned).
// Option 2: no personal or role mailtos / address-shaped strings; general contact may
// remain, including as mailto. The placeholder todo in contact-identity-gate.test.mjs
// stays the merge blocker.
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
import {
  rewriteText, renderMailto, renderFormLink, renderPublishedTree, publishedTextFiles,
  GENERAL_CONTACT, countGeneralContact, countGeneralContactInTree, countGeneralContactAtRef,
} from './lib/contact-mode.mjs';
import { EMAIL_RE, findIdentityLeaks, unexpectedDomainAddresses, publishedFiles, scanFile } from './lib/identity-scan.mjs';

const ROOT = join(import.meta.dirname, '..');
const WEBMAIL = 'someone.private' + '@' + 'gmail.com';

function emailHits(text) {
  return text.match(EMAIL_RE) || [];
}
function emailHitsExcludingGeneral(text) {
  return emailHits(text).filter((e) => e.toLowerCase() !== GENERAL_CONTACT.toLowerCase());
}
function hasMailto(text) {
  return /mailto:/i.test(text);
}
function hasNonGeneralMailto(text) {
  const re = /mailto:([^\s"'<>]+)/gi;
  let m;
  while ((m = re.exec(text))) {
    const bare = decodeURIComponent(m[1]).split('?')[0].trim();
    if (bare.toLowerCase() !== GENERAL_CONTACT.toLowerCase()) return true;
  }
  return false;
}

test('config: CONTACT_MODE is one of the two card-G options and the form href is the book-demo modal', () => {
  assert.ok(CONTACT_MODES.includes(CONTACT_MODE));
  assert.equal(CONTACT_FORM_HREF, '/#book-demo');
  assert.equal(typeof CONTACT_FORM_LABEL, 'string');
  assert.ok(CONTACT_FORM_LABEL.length > 0);
});

test('option 1 GREEN: a general-contact mailto is left unchanged; a role mailto stays the role address', () => {
  const src = '<a href="mailto:' + GENERAL_CONTACT + '">' + GENERAL_CONTACT + '</a>\nemail: ' + GENERAL_CONTACT + '\n' + renderMailto() + '\n';
  const out = rewriteText(src, 'role-mailbox');
  assert.equal(out, src);
  assert.equal(countGeneralContact(out), 3);
  assert.equal(renderMailto(), '<a href="mailto:' + ROLE_ADDRESS + '">' + ROLE_ADDRESS + '</a>');
});

test('option 2 GREEN: role mailtos, JSON-LD and form-error text become form links; general contact is kept', () => {
  const src = [
    '<a href="mailto:' + ROLE_ADDRESS + '">' + ROLE_ADDRESS + '</a>',
    '{"@type":"Organization","email":"' + ROLE_ADDRESS + '","url":"https://a-gent.co"}',
    "msg.textContent = 'Submission failed. Please email " + ROLE_ADDRESS + " and mention Book Demo.';",
    'Contact: ' + GENERAL_CONTACT,
    '<a href="mailto:' + GENERAL_CONTACT + '">' + GENERAL_CONTACT + '</a>',
    '[write](mailto:' + ROLE_ADDRESS + ')',
  ].join('\n');
  const out = rewriteText(src, 'contact-form');
  assert.equal(hasNonGeneralMailto(out), false, out);
  assert.deepEqual(emailHitsExcludingGeneral(out), []);
  assert.equal(out.includes(ROLE_ADDRESS), false);
  assert.equal(countGeneralContact(out), 3);
  assert.ok(out.includes('mailto:' + GENERAL_CONTACT));
  assert.ok(out.includes(CONTACT_FORM_HREF));
  assert.ok(out.includes('data-demo-open'));
  assert.ok(out.includes('Please use the contact form and mention Book Demo.'));
  assert.match(out, /"@type":"Organization","url":"https:\/\/a-gent\.co"/);
  assert.equal(renderFormLink().includes('mailto:'), false);
});

test('option 2 RED: an untransformed role mailto or foreign address is rejected by the option-2 assertions', () => {
  const dirty = '<a href="mailto:' + ROLE_ADDRESS + '">x</a> ' + WEBMAIL + '\n<a href="mailto:' + GENERAL_CONTACT + '">' + GENERAL_CONTACT + '</a>\n';
  assert.equal(hasNonGeneralMailto(dirty), true);
  assert.ok(emailHitsExcludingGeneral(dirty).length > 0);
  const clean = rewriteText(dirty, 'contact-form');
  assert.equal(hasNonGeneralMailto(clean), false);
  assert.deepEqual(emailHitsExcludingGeneral(clean), []);
  assert.equal(countGeneralContact(clean), 2);
});

test('general contact count in published output equals origin/main (computed in this test, not pinned)', () => {
  const mainCount = countGeneralContactAtRef(ROOT, 'origin/main');
  const option1Count = countGeneralContactInTree(ROOT);
  const dest = mkdtempSync(join(tmpdir(), 'contact-form-count-'));
  renderPublishedTree(ROOT, dest, 'contact-form');
  execFileSync('git', ['init', '-q'], { cwd: dest });
  execFileSync('git', ['add', '-A'], { cwd: dest });
  const option2Count = countGeneralContactInTree(dest);
  assert.ok(mainCount > 0, 'origin/main should publish the general contact address');
  assert.equal(option1Count, mainCount, 'option 1 count ' + option1Count + ' != main ' + mainCount);
  assert.equal(option2Count, mainCount, 'option 2 count ' + option2Count + ' != main ' + mainCount);
});

test('option 1 real tree: published files contain no personal addresses; allow-listed site-domain addresses only', () => {
  assert.equal(CONTACT_MODE, 'role-mailbox');
  const files = publishedTextFiles(ROOT);
  assert.ok(files.length > 200, 'expected the published text tree, got ' + files.length);
  const leaks = [];
  const other = unexpectedDomainAddresses(ROOT, 'a-gent.co', [ROLE_ADDRESS, GENERAL_CONTACT]);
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

test('option 2 real tree: a rendered copy has 0 personal forms; mailto and address-shaped strings exclude only the general contact', () => {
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
    if (hasNonGeneralMailto(text)) mailto.push(rel);
    const found = emailHitsExcludingGeneral(text);
    if (found.length) emails.push(rel + ' (' + found.length + ')');
  }
  assert.equal(leaks.length, 0, 'identity leaks in option 2:\n' + leaks.join('\n'));
  assert.equal(mailto.length, 0, 'non-general mailto remains in option 2:\n' + mailto.join('\n'));
  assert.equal(emails.length, 0, 'non-general address-shaped strings remain in option 2:\n' + emails.join('\n'));
  const sample = readFileSync(join(dest, 'index.html'), 'utf8');
  assert.ok(sample.includes(CONTACT_FORM_HREF) || countGeneralContact(sample) > 0);
  assert.equal(sample.includes(ROLE_ADDRESS), false);
  assert.equal(countGeneralContactInTree(dest), countGeneralContactAtRef(ROOT, 'origin/main'));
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
