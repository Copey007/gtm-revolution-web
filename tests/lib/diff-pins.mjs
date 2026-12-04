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

/** Exact footer legal-link lines added by W7-AG-01; allowed as unpaired additions on existing pages. */
export const LEGAL_FOOTER_TAGS = Object.freeze([
  '      <a href="/terms">Terms</a>',
  '      <a href="/trust">Trust</a>',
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

/** Exact /security copy replacements that point at the draft /terms and /trust pages (W7-AG-01). */
export const SECURITY_LEGAL_DRAFT_LINES = Object.freeze([
  '          <li>Draft terms of service and a trust page are under review at <a href="/terms">/terms</a> and <a href="/trust">/trust</a>. Those drafts are not in effect. We do not currently publish a data processing agreement.</li>',
  '      <p class="sources">Sources for the in-progress database work: <a href="https://github.com/Copey007/mission-control/pull/5">mission-control#5</a>. Draft legal pages: <a href="/terms">/terms</a> and <a href="/trust">/trust</a>.</p>',
  '      <p class="updated">Last updated: 4 December 2026, America/New_York. Dated evidence claims on this page were last checked on 24 November 2026. This page is not listed in the site navigation while it is under review.</p>',
]);

export function checkAddressOnlyDiff(diffText, { allowedAddresses = [ROLE_ADDRESS], extraAddedExact = [], extraAddedOk, allowedPairedExact = [SECURITY_CONTACT_FORM_LINE, ...SECURITY_LEGAL_DRAFT_LINES] } = {}) {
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
 * Historical records belong here, as do exact lines on draft legal pages that carry a
 * flagged {{MARK}} placeholder pending counsel or owner confirmation.
 */
export function slotAllowList() {
  return new Set([
    'docs/trust/claims-evidence.md\u0000- The `{{MARK: security contact email}}` slot was filled on 24 November 2026 with the address the owner supplied (Contact us) as a link to `/#book-demo`. No `{{MARK` slots remain on the security page.',
    'terms/index.html\u0000        <strong>DRAFT — pending counsel review.</strong> These terms are a working draft for legal review. They are not in effect and are not an offer. Items highlighted as <span class="mark-slot mark-slot-example">{{MARK: …}}</span> are open questions for counsel or the owner to confirm or change. Nothing here changes how the <a href="/privacy">privacy</a> notice works today.',
    'terms/index.html\u0000      <p>These Terms of Service (“Terms”) are an agreement between <span class="mark-slot">{{MARK: confirm the contracting legal entity for A-Gent / a-gent.co, plus its state of organisation and registered address}}</span>, which operates A-Gent (“A-Gent”, “we”, “us”), and the business or organisation that signs up for A-Gent (“Customer”, “you”).</p>',
    'terms/index.html\u0000      <p>They cover A-Gent Fleet (including the Sales Agent application), Mission Control, this marketing site at a-gent.co, and any A-Gent desktop apps or connectors you use with your account (together, the “Service”). <span class="mark-slot">{{MARK: confirm Service scope, including whether AI Consulting engagements are covered by these Terms or by a separate statement of work}}</span>. The person accepting these Terms confirms they have authority to bind the Customer. <span class="mark-slot">{{MARK: click-through acceptance versus a signed order form for each tier}}</span></p>',
    'terms/index.html\u0000      <p><strong>Term.</strong> Your subscription starts when you accept these Terms or your order and runs for the billing period you choose (for example, monthly or annual). <span class="mark-slot">{{MARK: available billing periods and any minimum term}}</span></p>',
    'terms/index.html\u0000      <p><strong>Renewal.</strong> Unless you cancel before the end of the current period, your subscription renews automatically for another period of the same length. We will remind you before an annual renewal. <span class="mark-slot">{{MARK: auto-renewal notice wording and timing under applicable automatic-renewal laws}}</span></p>',
    'terms/index.html\u0000      <p><strong>Cancellation.</strong> You can cancel at any time by contacting us (and, once available, from your account settings). Cancellation takes effect at the end of the current paid period; you keep access until then. <span class="mark-slot">{{MARK: refund policy for unused time (none, pro-rated, or only where the law requires)}}</span></p>',
    'terms/index.html\u0000      <p><strong>Suspension.</strong> We may suspend the Service if fees are overdue, or if your use breaks the acceptable use rules below or puts the Service or others at risk. Where we reasonably can, we will tell you first and give you time to fix the issue. <span class="mark-slot">{{MARK: notice and cure periods before suspension}}</span></p>',
    'terms/index.html\u0000      <p>Fees for each plan are the ones shown on our pricing page, or on your order if it says something different, at the time you subscribe or renew. The pricing page is itself a draft today: any amounts it shows are placeholders, not offers, until we publish final prices. <span class="mark-slot">{{MARK: whether the pricing page or an order form governs, and how price changes are notified before renewal}}</span></p>',
    'terms/index.html\u0000      <p>Payments are processed by our payment provider. Fees are charged in advance for each billing period and are exclusive of taxes, which you are responsible for except taxes on our income. <span class="mark-slot">{{MARK: tax wording, late-payment interest (if any) and collection costs}}</span></p>',
    'terms/index.html\u0000      <p>We may remove content or suspend accounts that break these rules. <span class="mark-slot">{{MARK: whether to adopt a separate, linked Acceptable Use Policy instead of this list}}</span></p>',
    'terms/index.html\u0000      <p>We do not guarantee that any Output is accurate, complete, lawful for your use, or will achieve any business result. You are responsible for reviewing Output before you rely on it, send it or share it, and for the decisions you make with it. Output is not legal, financial, tax or other professional advice. <span class="mark-slot">{{MARK: allocation of rights in Output (assignment to Customer versus licence) and any limits on using Customer Data to improve models}}</span></p>',
    'terms/index.html\u0000      <p>We use third-party AI model providers to generate Output. <span class="mark-slot">{{MARK: confirm the sub-processor list and provider retention; do not treat any unpublished addendum as already in force}}</span></p>',
    'terms/index.html\u0000      <p><strong>Pending review:</strong> this section is proposed contract language only. It is waiting on a legal review of email sending and must not be relied on until that review is complete. <span class="mark-slot">{{MARK: whole email-sending section subject to counsel review; do not treat this as a description of live production behaviour}}</span></p>',
    'terms/index.html\u0000      <p><strong>Approval before send.</strong> Where a feature drafts an email to a prospect or other third party, the proposed rule is that it is approved by the Customer, or by a user the Customer authorizes on its account, before it is sent. That approval is the Customer’s instruction to send the message as approved. <span class="mark-slot">{{MARK: whether any feature may ever send without per-message approval, and if so on what written opt-in}}</span></p>',
    'terms/index.html\u0000      <p><strong>You are the sender.</strong> Emails sent through the Service on your behalf are sent in your name, from a sending address you authorise, through our email delivery provider, and you are the sender of record for them. We act as your service provider in sending them. <span class="mark-slot">{{MARK: sender-of-record and service-provider characterisation}}</span></p>',
    'terms/index.html\u0000      <p><strong>Your compliance and consent.</strong> You are responsible for making sure every email that the Customer, or a user the Customer authorizes on its account, approves complies with the laws that apply to it, including the U.S. CAN-SPAM Act (accurate headers and subject lines, a valid physical postal address, a working opt-out and honouring opt-outs promptly) and any other anti-spam or privacy laws in the recipient’s location. You are also responsible for having the recipient consent or other lawful basis that those laws require, and for the accuracy of the contact data you provide. <span class="mark-slot">{{MARK: indemnity from Customer for email-content and consent claims}}</span></p>',
    'terms/index.html\u0000      <p>We may pause sending, or refuse to send a message, if it appears to break these Terms or the law, or if bounce or complaint rates put sending reputation at risk. <span class="mark-slot">{{MARK: our right to pause sending, and any liability carve-out for messages paused or not delivered}}</span></p>',
    'terms/index.html\u0000      <p>You keep all rights in the data you and your users put into the Service (“Customer Data”). You give us permission to host, process and transmit Customer Data only as needed to provide, secure and support the Service for you. <span class="mark-slot">{{MARK: use of aggregated or de-identified usage data}}</span></p>',
    'terms/index.html\u0000      <p>When your subscription ends you can export your Customer Data for a period after which we will delete it, except where we must keep it by law. <span class="mark-slot">{{MARK: export window and deletion timeline}}</span></p>',
    'terms/index.html\u0000      <p>We do not currently publish a data processing addendum, and these draft Terms do not incorporate one. <span class="mark-slot">{{MARK: confirm whether counsel will draft a data processing addendum, when it would be published, and how a customer can request one}}</span></p>',
    'terms/index.html\u0000      <p>Each party will protect the other’s confidential information with reasonable care and use it only for this agreement. Our current security practices, limited to what we have checked, are described on our draft <a href="/trust">trust</a> page. <span class="mark-slot">{{MARK: whether the trust page is incorporated by reference or informational only}}</span></p>',
    'terms/index.html\u0000      <p>Except as expressly stated in these Terms, the Service and all Output are provided “as is” and “as available”. To the fullest extent the law allows, we disclaim all other warranties, express or implied, including implied warranties of merchantability, fitness for a particular purpose, title and non-infringement, and any warranty that the Service will be uninterrupted or error-free. <span class="mark-slot">{{MARK: disclaimer scope, and whether to offer any limited service-level commitment}}</span></p>',
    'terms/index.html\u0000      <p>To the fullest extent the law allows, neither party will be liable for any indirect, incidental, special, consequential or punitive damages, or for lost profits, revenue, goodwill or data, even if told they were possible. <span class="mark-slot">{{MARK: exclusion list}}</span></p>',
    'terms/index.html\u0000      <p>To the fullest extent the law allows, each party’s total liability arising out of or relating to these Terms is limited to the fees you paid us for the Service in the 12 months before the event giving rise to the claim. <span class="mark-slot">{{MARK: cap amount and period, and any fixed minimum for free or low-fee plans}}</span></p>',
    'terms/index.html\u0000      <p>These limits do not apply to your payment obligations, to either party’s indemnity obligations, or to liability that cannot be limited by law. <span class="mark-slot">{{MARK: carve-outs from the cap (for example breach of confidentiality, data protection, or the email indemnity)}}</span></p>',
    'terms/index.html\u0000      <p>You will defend and indemnify us against third-party claims arising from Customer Data, from emails approved by the Customer or a user the Customer authorizes on its account, or from your breach of the acceptable use rules. We will defend and indemnify you against third-party claims that the Service, as we provide it, infringes their intellectual property rights. <span class="mark-slot">{{MARK: mutual indemnity scope and procedure}}</span></p>',
    'terms/index.html\u0000      <p>We may update these Terms. For material changes we will give you notice before they take effect, and the updated Terms apply from your next renewal unless you agree sooner. <span class="mark-slot">{{MARK: notice period and mechanism for changes}}</span></p>',
    'terms/index.html\u0000      <p>These Terms are governed by the laws of the State of Tennessee, without regard to its conflict-of-laws rules. The state and federal courts located in Tennessee have exclusive jurisdiction over any dispute arising out of or relating to these Terms, and each party consents to that jurisdiction. <span class="mark-slot">{{MARK: county or city of venue, and whether to use arbitration, a jury-trial waiver or a class-action waiver instead of or alongside court venue}}</span></p>',
    'terms/index.html\u0000      <p>These Terms and any order are the entire agreement on this subject. If any part is unenforceable, the rest still applies. Neither party may assign these Terms without the other’s consent, except to a successor in a merger or sale of substantially all of its business. Neither party is liable for delays caused by events beyond its reasonable control. <span class="mark-slot">{{MARK: boilerplate (notices, assignment, force majeure, export and sanctions, publicity)}}</span></p>',
    'terms/index.html\u0000      <p>Questions about these Terms: <a href="/#book-demo" data-demo-open>Contact us</a>. <span class="mark-slot">{{MARK: confirm a dedicated legal contact address, or keep the site contact form}}</span></p>',
    'trust/index.html\u0000        <strong>DRAFT — pending counsel review.</strong> This page is a working draft for review. It lists only practices we have checked in our code, configuration, or live site as of the dates below, and it will be finalised before it is treated as a public commitment. It is not a contractual commitment. Items highlighted as <span class="mark-slot">{{MARK: …}}</span> are open questions to confirm or change.',
    'trust/index.html\u0000      <p>Mission Control at <a href="https://missioncontrol.a-gent.co/">missioncontrol.a-gent.co</a> is invite-only in the merged application. A visitor who is not signed in does not receive the application: the final response is an HTTP 401 sign-in page. <span class="mark-slot">{{MARK: confirm whether to describe that, as of 4 December 2026, missioncontrol.a-gent.co and aisdr.a-gent.co first HTTP 301 to corresponding hosts on another umbrella-brand domain, and confirm the sign-in page still offers no self-serve account creation}}</span></p>',
    'trust/index.html\u0000      <p>On the Sales Agent host, header sets differ by path, so this page does not claim one uniform set. <a href="https://aisdr.a-gent.co/signup">aisdr.a-gent.co/signup</a> sends <code>Content-Security-Policy: frame-ancestors \'none\'</code>, <code>X-Frame-Options: DENY</code>, <code>X-Content-Type-Options: nosniff</code>, <code>Strict-Transport-Security</code> with <code>includeSubDomains</code>, <code>Referrer-Policy: strict-origin-when-cross-origin</code>, <code>Permissions-Policy</code>, and <code>X-Robots-Tag: noindex, nofollow</code>. <a href="https://aisdr.a-gent.co/agent.html">/agent.html</a> sends the same noindex, nosniff, HSTS, Referrer-Policy, and Permissions-Policy headers, but not <code>X-Frame-Options</code> or <code>Content-Security-Policy</code>. <span class="mark-slot">{{MARK: confirm whether to update the Sales Agent root-path header description for the 4 December 2026 response (HSTS without includeSubDomains on the root 301, and a different Permissions-Policy value than /signup)}}</span></p>',
    'trust/index.html\u0000      <p>We do not publish a data-retention schedule on this page. To request deletion of personal data, or to report a security issue, contact <a href="/#book-demo" data-demo-open>Contact us</a>. <span class="mark-slot">{{MARK: confirm a dedicated security contact address, or keep the site contact form}}</span></p>',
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
