import assert from 'node:assert/strict';
import { readFileSync, existsSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { test } from 'node:test';
import { slotHits } from './lib/diff-pins.mjs';

const ROOT = join(import.meta.dirname, '..');
const read = (p) => readFileSync(join(ROOT, p), 'utf8');

function walkHtml(dir = ROOT, acc = []) {
  for (const name of readdirSync(dir)) {
    if (name === 'node_modules' || name === '.git') continue;
    const p = join(dir, name);
    const st = statSync(p);
    if (st.isDirectory()) walkHtml(p, acc);
    else if (name.endsWith('.html')) acc.push(p);
  }
  return acc;
}

function rel(p) {
  return relative(ROOT, p).split('\\').join('/');
}

const PAGES = ['terms/index.html', 'trust/index.html'];
const BANNER = 'DRAFT — pending counsel review';
const SLOT = '{' + '{MARK';
const HIDDEN_RE = /\bhidden\b|\bsr-only\b|\binvisible\b|\bopacity-0\b|display\s*:\s*none|visibility\s*:\s*hidden|opacity\s*:\s*0/i;
const CLAIM_RE = /\bSOC\s*2\b|\bISO\s*2700?\d\b|\bHIPAA\b|\bPCI[\s-]?DSS\b|\bpen(?:etration)?\s+tests?\b/i;
const DPA_IN_FORCE_RE = /\b(?:our|the)\s+(?:Data Processing Addendum|DPA)\s+(?:forms part|is (?:part|incorporated|in effect|signed|executed)|wins)\b/i;

test('draft /terms and /trust pages exist', () => {
  for (const p of PAGES) {
    assert.ok(existsSync(join(ROOT, p)), `missing ${p}`);
  }
});

for (const page of PAGES) {
  test(`${page} has a visible DRAFT banner, noindex, and no canonical`, () => {
    const html = read(page);
    assert.match(html, /<meta name="robots" content="noindex, nofollow">/);
    assert.equal(html.includes('rel="canonical"'), false, 'draft pages must not send a canonical until counsel signs off');
    assert.match(html, /id="draft-banner"/);
    assert.match(html, /role="note"/);
    const banner = html.match(/<div id="draft-banner"[^>]*>[\s\S]*?<\/div>/);
    assert.ok(banner, 'draft banner element missing');
    assert.equal(banner[0].includes(BANNER), true, `banner must contain ${BANNER}`);
    assert.equal(HIDDEN_RE.test(banner[0]), false, 'draft banner must not be hidden');
    const mainIdx = html.indexOf('<main');
    const bannerIdx = html.indexOf('id="draft-banner"');
    const firstH2 = html.indexOf('<h2', html.indexOf('<main'));
    assert.ok(mainIdx >= 0 && bannerIdx > mainIdx, 'banner must sit inside main');
    assert.ok(firstH2 < 0 || bannerIdx < firstH2, 'banner must appear before the first section heading');
  });

  test(`${page} matches site chrome (skip link, nav drawer, favicons, contact form)`, () => {
    const html = read(page);
    assert.match(html, /href="\/favicon\.ico"/);
    assert.match(html, /class="skip-link"[^>]*href="#main"/);
    assert.match(html, /class="nav-toggle"/);
    assert.match(html, /id="site-nav"/);
    assert.match(html, /class="nav-scrim"/);
    assert.match(html, /<main[^>]*id="main"[^>]*tabindex="-1"/);
    assert.match(html, /href="\/#book-demo"/);
    assert.match(html, /data-demo-open/);
    assert.equal(/@gmail\.com/i.test(html), false);
  });

  test(`${page} makes every review-slot placeholder visible and does not hide main copy`, () => {
    const html = read(page);
    const hits = slotHits(page, html, SLOT);
    assert.deepEqual(hits, [], `unallowlisted ${SLOT} slot on ${page}: ${hits.join(', ')}`);
    const slots = [...html.matchAll(/<span class="mark-slot(?:\s+[^"]*)?">\{\{MARK:[^}]*\}\}<\/span>/g)];
    assert.ok(slots.length >= 1, `expected visible ${SLOT} placeholders on ${page}`);
    // Every raw slot token on the page is wrapped in the highlight span.
    const raw = [...html.matchAll(/\{\{\s*MARK:[^}]*\}\}/g)];
    assert.equal(raw.length, slots.length, `unhighlighted ${SLOT} placeholder on ${page}`);
    const main = html.match(/<main[\s\S]*<\/main>/);
    assert.ok(main);
    assert.equal(HIDDEN_RE.test(main[0]), false, `hidden copy inside <main> on ${page}`);
  });

  test(`${page} does not claim a SOC 2, ISO, HIPAA, pen-test, or in-force data processing addendum`, () => {
    const html = read(page);
    assert.equal(CLAIM_RE.test(html), false, `attestation string found on ${page}`);
    assert.equal(DPA_IN_FORCE_RE.test(html), false, `in-force data-processing-addendum claim found on ${page}`);
  });
}

test('sitemap omits /terms and /trust while the pages are noindex', () => {
  for (const file of ['sitemap.xml', 'dashboard/sitemap.xml']) {
    const xml = read(file);
    assert.equal(/<loc>https:\/\/a-gent\.co\/terms\/?<\/loc>/.test(xml), false, file);
    assert.equal(/<loc>https:\/\/a-gent\.co\/trust\/?<\/loc>/.test(xml), false, file);
  }
});

test('netlify.toml sends X-Robots-Tag noindex for /terms and /trust', () => {
  const toml = read('netlify.toml');
  for (const path of ['/terms', '/terms/', '/terms.html', '/terms/*', '/trust', '/trust/', '/trust.html', '/trust/*']) {
    assert.match(
      toml,
      new RegExp(
        String.raw`\[\[headers\]\]\s+for = "${path.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}"\s+\[headers\.values\]\s+X-Robots-Tag = "noindex, nofollow"`,
      ),
    );
  }
});

test('pretty-URL redirects exist for /terms and /trust', () => {
  const redir = read('_redirects');
  const toml = read('netlify.toml');
  for (const src of [redir, toml]) {
    assert.match(src, /\/terms\.html/);
    assert.match(src, /\/terms\/index\.html/);
    assert.match(src, /\/trust\.html/);
    assert.match(src, /\/trust\/index\.html/);
  }
});

test('every footer that already linked Privacy also links /terms and /trust', () => {
  const htmlFiles = walkHtml().filter((p) => !/^google.+\.html$/.test(rel(p)));
  let checked = 0;
  for (const p of htmlFiles) {
    const t = readFileSync(p, 'utf8');
    if (!t.includes('<footer')) continue;
    if (!/href=['"]\/privacy\/?['"]/.test(t)) continue;
    checked += 1;
    assert.match(t, /href=['"]\/terms\/?['"]/, rel(p));
    assert.match(t, /href=['"]\/trust\/?['"]/, rel(p));
  }
  assert.ok(checked > 100, `expected site-wide footers, checked ${checked}`);
});

test('site generators include footer Terms and Trust links and keep the Pricing pin', () => {
  for (const p of ['generator/generate_site.py', 'tools/generate_site.py']) {
    const src = read(p);
    assert.match(src, /href="\/terms">Terms</);
    assert.match(src, /href="\/trust">Trust</);
    assert.match(src, /href="\/pricing\/">Pricing</);
    assert.equal(src.includes(SLOT), false, p);
  }
});

test('/security points at the draft /terms and /trust pages and does not claim they returned 404', () => {
  const html = read('security/index.html');
  assert.match(html, /href="\/terms"/);
  assert.match(html, /href="\/trust"/);
  assert.match(html, /Those drafts are not in effect/);
  assert.equal(/returned HTTP 404 on 24 November 2026/.test(html), false);
  assert.equal(/a-gent\.co\/dpa/.test(html), false);
  assert.match(html, /Last updated: 4 December 2026, America\/New_York/);
  assert.match(html, /Dated evidence claims on this page were last checked on 24 November 2026/);
  assert.equal(/Last checked:/.test(html), false);
});

const CLAIM_PAGES = ['terms/index.html', 'trust/index.html', 'security/index.html'];
const ENCRYPT_AT_REST_RE = /encrypt(?:ed|ion)\s+at\s+rest/i;
const UPTIME_PCT_RE = /\d+(?:\.\d+)?\s*%\s*(?:uptime|availability)|(?:uptime|availability)\s*(?:of\s*)?\d+(?:\.\d+)?\s*%/i;
const SLA_RE = /\b(?:service[-\s]level\s+agreements?|\bSLAs?\b|service[-\s]level\s+commitments?|uptime\s+commitments?)/i;
const DENIAL_RE = /\bdo not\b|\bdon't\b|\bdoes not\b|\bwe hold no\b|\bnot claim\b|\bnot publish\b|\bnot offer\b|\bwhether to offer\b/i;
const MARK_SLOT_RE = /\{\{\s*MARK:[^}]*\}\}/gi;

/** Remove review-slot text so a claim in the same sentence as a slot is still evaluated. */
function stripMarkSlots(text) {
  return String(text).replace(MARK_SLOT_RE, ' ').replace(/\s+/g, ' ').trim();
}

function visibleText(html) {
  return String(html)
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function sentences(text) {
  return String(text).split(/(?<=[.!?])\s+/).map((s) => s.trim()).filter(Boolean);
}

/** Sentences that make a positive (non-denial) claim matching `re`. */
function positiveClaims(html, re) {
  const hits = [];
  for (const sentence of sentences(visibleText(html))) {
    const rest = stripMarkSlots(sentence);
    if (rest && re.test(rest) && !DENIAL_RE.test(rest)) hits.push(sentence);
  }
  return hits;
}

test('claim blocker catches positive encryption-at-rest, uptime-percentage, and SLA sentences, and allows denials', () => {
  assert.ok(positiveClaims('Customer data is encrypted at rest.', ENCRYPT_AT_REST_RE).length);
  assert.ok(positiveClaims('We offer 99.9% uptime.', UPTIME_PCT_RE).length);
  assert.ok(positiveClaims('We publish a 99.9% uptime SLA.', SLA_RE).length);
  assert.deepEqual(positiveClaims('We do not claim encryption at rest or a completed key-management review.', ENCRYPT_AT_REST_RE), []);
  assert.deepEqual(positiveClaims('We do not publish an uptime service level agreement.', SLA_RE), []);
  assert.deepEqual(positiveClaims('We do not publish an uptime commitment.', SLA_RE), []);
  assert.deepEqual(positiveClaims('whether to offer any limited service-level commitment.', SLA_RE), []);
  assert.deepEqual(positiveClaims('{{MARK: disclaimer scope, and whether to offer any limited service-level commitment}}', SLA_RE), []);
  assert.ok(positiveClaims('{{MARK: confirm scope}} Customer data is encrypted at rest.', ENCRYPT_AT_REST_RE).length);
  assert.ok(positiveClaims('{{MARK: confirm scope}} We offer 99.9% uptime.', UPTIME_PCT_RE).length);
  assert.ok(positiveClaims('{{MARK: confirm scope}} We publish a 99.9% uptime SLA.', SLA_RE).length);
});

for (const page of CLAIM_PAGES) {
  test(`${page} does not make a positive encryption-at-rest, uptime-percentage, or SLA claim`, () => {
    const html = read(page);
    assert.deepEqual(positiveClaims(html, ENCRYPT_AT_REST_RE), [], page);
    assert.deepEqual(positiveClaims(html, UPTIME_PCT_RE), [], page);
    assert.deepEqual(positiveClaims(html, SLA_RE), [], page);
  });
}

test('/terms uses neutral A-Gent wording and does not name an unpublished addendum as if it exists', () => {
  const html = read('terms/index.html');
  assert.equal(/AskArlen/i.test(html), false);
  assert.match(html, /Data processing terms \(no addendum published\)/);
  assert.equal(/approved in the Service/.test(html), false);
  assert.equal(/every email you approve/.test(html), false);
  assert.match(html, /approved by the Customer, or by a user the Customer authorizes on its account/);
});
