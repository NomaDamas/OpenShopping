// The experiment's waitlist, for the owner (server/waitlist.mjs). Run on the machine that holds the list.
//   node scripts/waitlist-export.mjs            → the count only (and how many chose "I'd pay"), no emails
//   node scripts/waitlist-export.mjs --csv      → CSV on stdout (email,wants_paid,price_seen,source,lang,at), latest per email
//   node scripts/waitlist-export.mjs --purge    → deletes the list (promised: within 90 days after the experiment)
// The file: HOWMUCH_WAITLIST_FILE, else <HOWMUCH_DATA_DIR or .howmuch>/waitlist.jsonl (Cloud Run: download it from the bucket first,
// see docs/EXPERIMENT_GCP.md).
import { rmSync, existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { readWaitlist, waitlistCsv } from '../server/waitlist.mjs';

const file = process.env.HOWMUCH_WAITLIST_FILE || join(resolve(process.env.HOWMUCH_DATA_DIR || '.howmuch'), 'waitlist.jsonl');
const args = new Set(process.argv.slice(2));
if (args.has('--purge')) {
  if (existsSync(file)) { rmSync(file); console.log('대기자 명단을 지웠어요.'); } else console.log('지울 대기자 명단이 없어요.');
} else {
  const rows = readWaitlist(file);
  if (args.has('--csv')) process.stdout.write(waitlistCsv(rows));
  else console.log(`대기자 ${rows.length}명 · "유료로 쓰겠다" ${rows.filter(r => r.wantsPaid === true).length}명`);
}
