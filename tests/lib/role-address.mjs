// The site's role contact address. Defined once: swapping the placeholder for the
// verified mailbox is a one-line change here plus the site-wide replacement.
import { createHash } from 'node:crypto';

export const ROLE_ADDRESS = 'pending-role-address' + '@' + 'a-gent.co';
export const ROLE_ADDRESS_IS_PLACEHOLDER = true;

// SET AT CARD B. SHA-256 (lowercase hex) of the approved role address, lowercased. It stays null
// until the owner approves a monitored mailbox; while it is null the role address must remain the
// placeholder below, so ROLE_ADDRESS cannot move to any other a-gent.co address unnoticed.
export const APPROVED_ROLE_ADDRESS_SHA256 = null;

export const PLACEHOLDER_ROLE_ADDRESS = 'pending-role-address' + '@' + 'a-gent.co';

/** How public pages present a contact path. This is the one switch to flip after card G:
 *  - 'role-mailbox' (option 1): mailto + visible address from ROLE_ADDRESS
 *  - 'contact-form' (option 2): a link to the booking/contact form; ROLE_ADDRESS is not shown
 * The general contact address already on the tree is left unchanged in both modes.
 * ROLE_ADDRESS remains the single role-address constant in either mode.
 */
export const CONTACT_MODE = 'contact-form';
export const CONTACT_MODES = Object.freeze(['role-mailbox', 'contact-form']);
export const CONTACT_FORM_HREF = '/#book-demo';
export const CONTACT_FORM_LABEL = 'Contact us';

/** Problems with a role-address configuration (empty = OK). */
export function rolePinProblems({ address, isPlaceholder, pinnedSha256 }) {
  const a = String(address).toLowerCase();
  const problems = [];
  if (pinnedSha256 === null) {
    if (a !== PLACEHOLDER_ROLE_ADDRESS) problems.push('role address changed but no approved hash is pinned');
    if (isPlaceholder !== true) problems.push('placeholder flag cleared but no approved hash is pinned');
    return problems;
  }
  if (!/^[0-9a-f]{64}$/.test(String(pinnedSha256))) return ['pinned hash is not a SHA-256 hex digest'];
  if (a === PLACEHOLDER_ROLE_ADDRESS) problems.push('the placeholder cannot be the approved address');
  if (createHash('sha256').update(a).digest('hex') !== pinnedSha256) problems.push('role address does not match the pinned hash');
  if (isPlaceholder !== false) problems.push('placeholder flag is still set');
  return problems;
}
