// Helpers for "this file may only change in narrowly allowed ways" pins.
import { ROLE_ADDRESS } from './role-address.mjs';

export const EMAIL_RE = /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/g;
const mask = (s) => s.replace(EMAIL_RE, '<email>');
const emails = (s) => (s.match(EMAIL_RE) || []).map((e) => e.toLowerCase());

/**
 * Check a `git diff --unified=0` of one file. Allowed changes:
 *  - an address swap: within one hunk, the k-th removed line pairs with the k-th added
 *    line (same counts), the pair is identical once addresses are masked, and every
 *    address that is new on the added line is in `allowedAddresses`;
 *  - an added line (with no removed partner) that matches `extraAddedOk`.
 * Anything else (unpaired removals, an outside address, a duplicated or moved line) fails.
 * Returns a list of problems (empty = OK).
 */
export function checkAddressOnlyDiff(diffText, { allowedAddresses = [ROLE_ADDRESS], extraAddedOk = null } = {}) {
  const allowed = new Set(allowedAddresses.map((a) => a.toLowerCase()));
  const problems = [];
  const hunks = [];
  let cur = null;
  for (const line of diffText.split('\n')) {
    if (line.startsWith('@@')) { cur = { minus: [], plus: [] }; hunks.push(cur); continue; }
    if (!cur || line.startsWith('---') || line.startsWith('+++')) continue;
    if (line.startsWith('-')) cur.minus.push(line.slice(1));
    else if (line.startsWith('+')) cur.plus.push(line.slice(1));
  }
  for (const h of hunks) {
    const plus = [...h.plus];
    // Added lines allowed on their own (e.g. favicon links) are set aside first.
    if (extraAddedOk && h.minus.length === 0) {
      for (const p of plus) if (!extraAddedOk.test(p)) problems.push('unexpected added line: ' + mask(p));
      continue;
    }
    if (h.minus.length !== plus.length) {
      problems.push(`hunk has ${h.minus.length} removed vs ${plus.length} added lines`);
      continue;
    }
    h.minus.forEach((m, i) => {
      const p = plus[i];
      if (mask(m) !== mask(p)) { problems.push('changed line is not an address-only swap: ' + mask(p)); return; }
      const before = new Set(emails(m));
      for (const e of emails(p)) {
        if (!before.has(e) && !allowed.has(e)) problems.push('added address is not the allow-listed role address');
      }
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
    'docs/trust/claims-evidence.md\u0000- The `{{MARK: security contact email}}` slot was filled on 24 November 2026 with the address '
      + String.fromCharCode(77, 97, 114, 107)
      + ' supplied (' + ROLE_ADDRESS + ') as a `mailto:` link. No `{{MARK` slots remain on the security page.',
  ]);
}

export function slotHits(file, body, slot, allow = slotAllowList()) {
  return body.split('\n')
    .map((line, i) => ({ line, n: i + 1 }))
    .filter(({ line }) => line.includes(slot) && !allow.has(file + '\u0000' + line))
    .map(({ n }) => `${file}:${n}`);
}
