#!/usr/bin/env node
// Code review of a git diff by an OpenRouter model (default google/gemini-4-neon, reasoning effort high).
// Usage: OPENROUTER_API_KEY=… node scripts/review-openrouter.mjs <base-ref> [head-ref] [--repo <path>] [--model <id>] [--out <file>]
// Prints findings (most severe first) as Markdown; exits 0. The key is read from the environment only.
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';

const args = process.argv.slice(2);
const opt = (name, def) => { const i = args.indexOf(name); return i >= 0 ? args.splice(i, 2)[1] : def; };
const repo = opt('--repo', process.cwd()), model = opt('--model', 'google/gemini-4-neon'), out = opt('--out', '');
const [base, head = 'HEAD'] = args;
if (!base) { console.error('usage: review-openrouter.mjs <base-ref> [head-ref] [--repo path] [--model id] [--out file]'); process.exit(2); }
const key = process.env.OPENROUTER_API_KEY;
if (!key) { console.error('OPENROUTER_API_KEY is not set'); process.exit(2); }

const git = (...a) => execFileSync('git', ['-C', repo, ...a], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
const files = git('diff', '--name-only', `${base}...${head}`).split('\n').filter(f => f && !/(^|\/)(dist|dist-preview|node_modules|\.build|build)\//.test(f) && !/\.(png|jpg|jpeg|webp|ico|lock|pbxproj)$/.test(f));
if (!files.length) { console.log('No reviewable changes.'); process.exit(0); }
let diff = git('diff', '--unified=12', `${base}...${head}`, '--', ...files);
const LIMIT = 700_000;   // ~175k tokens: the model's window is 1M, keep room for the answer
if (diff.length > LIMIT) diff = diff.slice(0, LIMIT) + '\n…[diff truncated]';
const log = git('log', '--format=%s%n%b', `${base}..${head}`).slice(0, 8000);

const prompt = `You are a senior engineer reviewing a pull request. Find real defects only: bugs, crashes, wrong behaviour, race
conditions, security / privacy problems (secrets, personal data, unsafe input), broken contracts between client and server, and
missing handling that will misbehave on real devices. Ignore style and naming. For each finding give: severity (high / medium /
low), file:line, what is wrong, a concrete scenario where it fails, and the fix. If nothing is wrong, say so. Most severe first.

Commit messages (intent):
${log}

Diff:
${diff}`;

const r = await fetch('https://openrouter.ai/api/v1/chat/completions', {
  method: 'POST',
  headers: { authorization: 'Bearer ' + key, 'content-type': 'application/json', 'x-title': 'HowMuch code review' },
  body: JSON.stringify({ model, reasoning: { effort: 'high' }, messages: [{ role: 'user', content: prompt }] }),
});
if (!r.ok) { console.error('OpenRouter', r.status, (await r.text()).slice(0, 400)); process.exit(1); }
const d = await r.json();
const text = d.choices?.[0]?.message?.content || '(no answer)';
const report = `# Code review — ${model} (reasoning high)\n\n${base}...${head} · ${files.length} files\n\n${text}\n`;
if (out) writeFileSync(out, report);
console.log(report);
