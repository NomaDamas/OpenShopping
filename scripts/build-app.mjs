// Builds the web app into the iPhone and Android shells, so the apps run alone (no PC, no server): the engine runs inside the
// app (src/engine-local/) and reaches the AI provider, SerpApi and shop pages through the shell's native bridge.
//   iOS    : native/ios/Shell/web/                     (served as howmuch-app://localhost/ by Shell/NativeFetch.swift BundledApp)
//   Android: native/android/app/src/main/assets/web/   (served as https://appassets.androidplatform.net/ by MainActivity)
// No secret goes into the build: only VITE_* values, and never one named like a key / token / secret.
// Usage: npm run build:app   (then build the app in Xcode / Gradle)
import { spawnSync } from 'node:child_process';
import { cpSync, rmSync, mkdirSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';

const out = resolve('.howmuch/app-web');
const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/(KEY|TOKEN|SECRET|PASS)/i.test(k) || k === 'VITE_POSTHOG_KEY'));
const r = spawnSync(process.execPath, ['node_modules/vite/bin/vite.js', 'build', '--outDir', out, '--emptyOutDir'], { stdio: 'inherit', env });
if (r.status !== 0) process.exit(r.status || 1);
if (!existsSync(resolve(out, 'index.html'))) { console.error('build produced no index.html'); process.exit(1); }
for (const dest of ['native/ios/Shell/web', 'native/android/app/src/main/assets/web']) {
  rmSync(dest, { recursive: true, force: true }); mkdirSync(dest, { recursive: true });
  cpSync(out, dest, { recursive: true });
  console.log('web app → ' + dest);
}
