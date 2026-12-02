#!/usr/bin/env node
// Render the published tree in either card-G contact mode.
// Usage: node tools/apply-contact-mode.mjs [--mode role-mailbox|contact-form] [--src DIR] [--dest DIR]
// If --dest is omitted, files under --src are updated in place.
// Defaults come from tests/lib/role-address.mjs (CONTACT_MODE, ROLE_ADDRESS).
import { resolve } from 'node:path';
import { CONTACT_MODE, CONTACT_MODES } from '../tests/lib/role-address.mjs';
import { applyContactMode, renderPublishedTree } from '../tests/lib/contact-mode.mjs';

const args = process.argv.slice(2);
const opt = {};
for (let i = 0; i < args.length; i++) {
  const a = args[i];
  if (a === '--mode' || a === '--src' || a === '--dest') opt[a.slice(2)] = args[++i];
  else if (a === '--help' || a === '-h') {
    console.log('node tools/apply-contact-mode.mjs [--mode role-mailbox|contact-form] [--src DIR] [--dest DIR]');
    process.exit(0);
  } else {
    console.error('unknown argument', a);
    process.exit(2);
  }
}
const mode = opt.mode || CONTACT_MODE;
if (!CONTACT_MODES.includes(mode)) {
  console.error('invalid --mode', mode);
  process.exit(2);
}
const src = resolve(opt.src || '.');
if (opt.dest) {
  const n = renderPublishedTree(src, resolve(opt.dest), mode);
  console.log('rendered', n, 'files to', opt.dest, 'mode=' + mode);
} else {
  const changed = applyContactMode(src, mode);
  console.log('updated', changed.length, 'files in place, mode=' + mode);
}
