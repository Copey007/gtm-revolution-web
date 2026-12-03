// Helpers for "this file may only change in narrowly allowed ways" pins.
import { ROLE_ADDRESS } from './role-address.mjs';
import { decodeObfuscation } from './identity-scan.mjs';

export const EMAIL_RE = /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/g;
const mask = (s) => s.replace(EMAIL_RE, '<email>');
const emails = (s) => (s.match(EMAIL_RE) || []).map((e) => e.toLowerCase());

/**
 * Exact favicon tags (as on main's security page, W1 / AG-11) that may be added on their own.
 * Matching is by whole-line equality; there is no substring allowance.
 */
export const FAVICON_TAGS = Object.freeze([
  '  <!-- favicon set (W1 / AG-11, @Web Designer head-snippets.md \u00a72) -->',
  '  <link rel="icon" href="/favicon.ico" sizes="32x32">',
  '  <link rel="icon" href="/favicon-16x16.png" type="image/png" sizes="16x16">',
  '  <link rel="icon" href="/favicon-32x32.png" type="image/png" sizes="32x32">',
  '  <link rel="icon" href="/icon.svg" type="image/svg+xml">',
  '  <link rel="apple-touch-icon" href="/apple-touch-icon.png" sizes="180x180">',
  '  <link rel="manifest" href="/site.webmanifest">',
  '  <meta name="theme-color" content="#0a0a0c">',
]);

// Addresses on a line, raw and after decoding percent-encoding, entities and escapes.
const lineAddresses = (s) => new Set([...emails(s), ...emails(decodeObfuscation(s))]);

/**
 * Check a `git diff --unified=0` of one file. Allowed changes:
 *  - an address swap: within one hunk, the k-th removed line pairs with the k-th added
 *    line (same counts) and the pair is identical once addresses are masked;
 *  - or the added line equals one of `allowedPairedExact` (the option-2 security contact
 *    form-link rewrite);
 *  - a line added with no removed partner only if it equals one of `extraAddedExact`.
 * Every added line, paired or not, is address-checked (raw and decoded): an address that the
 * paired removed line did not already carry must be in `allowedAddresses`.
 * Anything else (unpaired removals, an outside address, a duplicated or moved line) fails.
 * Returns a list of problems (empty = OK).
 */
/** Exact option-2 rewrite of the security-page contact sentence (main had a mailto there). */
export const SECURITY_CONTACT_FORM_LINE =
  '      <p>We do not publish a data-retention schedule on this page. To request deletion of personal data, or to report a security issue, contact <a href="/#book-demo" data-demo-open>Contact us</a>.</p>';

export function checkAddressOnlyDiff(diffText, { allowedAddresses = [ROLE_ADDRESS], extraAddedExact = [], extraAddedOk, allowedPairedExact = [SECURITY_CONTACT_FORM_LINE] } = {}) {
  const allowed = new Set(allowedAddresses.map((a) => a.toLowerCase()));
  const exact = new Set(extraAddedExact);
  const problems = [];
  if (extraAddedOk !== undefined) problems.push('extraAddedOk (substring allowance) is not supported; use extraAddedExact');
  const hunks = [];
  let cur = null;
  for (const line of diffText.split('\n')) {
    if (line.startsWith('@@')) { cur = { minus: [], plus: [] }; hunks.push(cur); continue; }
    if (!cur || line.startsWith('---') || line.startsWith('+++')) continue;
    if (line.startsWith('-')) cur.minus.push(line.slice(1));
    else if (line.startsWith('+')) cur.plus.push(line.slice(1));
  }
  const checkAdded = (p, before) => {
    for (const e of lineAddresses(p)) {
      if (!before.has(e) && !allowed.has(e)) problems.push('added address is not the allow-listed role address: ' + mask(p));
    }
  };
  for (const h of hunks) {
    if (h.minus.length === 0) {
      for (const p of h.plus) {
        if (!exact.has(p)) problems.push('unexpected added line: ' + mask(p));
        checkAdded(p, new Set());
      }
      continue;
    }
    if (h.minus.length !== h.plus.length) {
      problems.push(`hunk has ${h.minus.length} removed vs ${h.plus.length} added lines`);
      for (const p of h.plus) checkAdded(p, new Set());
      continue;
    }
    const pairedOk = new Set(allowedPairedExact || []);
    h.minus.forEach((m, i) => {
      const p = h.plus[i];
      if (mask(m) !== mask(p) && !pairedOk.has(p)) problems.push('changed line is not an address-only swap: ' + mask(p));
      checkAdded(p, lineAddresses(m));
    });
  }
  return problems;
}

/**
 * Lines that may mention the review-slot marker, keyed by file and exact line content.
 * Only historical records belong here; page copy never does.
 */
export function slotAllowList() {
  return new Set([
    'docs/trust/claims-evidence.md\u0000- The `{{MARK: security contact email}}` slot was filled on 24 November 2026 with the address the owner supplied (Contact us) as a link to `/#book-demo`. No `{{MARK` slots remain on the security page.',
  ]);
}

// Slot detection ignores case and whitespace after the opening braces.
const slotForm = (s) => s.replace(/\{\{\s+/g, '{{').toLowerCase();
export function slotHits(file, body, slot, allow = slotAllowList()) {
  const needle = slotForm(slot);
  return body.split('\n')
    .map((line, i) => ({ line, n: i + 1 }))
    .filter(({ line }) => slotForm(line).includes(needle) && !allow.has(file + '\u0000' + line))
    .map(({ n }) => `${file}:${n}`);
}
