import {defineConfig} from 'vite';import react from '@vitejs/plugin-react';import {readFileSync} from 'node:fs';import {fileURLToPath} from 'node:url';
const version=JSON.parse(readFileSync(new URL('./package.json',import.meta.url),'utf8')).version;   // analytics app_version
const api='http://127.0.0.1:'+(process.env.PORT||8787);
const proxy=Object.fromEntries(['/api','/v1','/agent/segment','/agent/track','/monitor','/privacy','/terms'].map(p=>[p,{target:api,changeOrigin:false}]));
// The in-app engine (src/engine-local/) is the Node engine (engine/) with its one platform file swapped: engine/platform/web.mjs
// instead of engine/platform/index.mjs (no node:async_hooks, no node:dns).
const platform={find:/^\.\.\/platform\/index\.mjs$/,replacement:fileURLToPath(new URL('./engine/platform/web.mjs',import.meta.url))};
export default defineConfig({plugins:[react()],resolve:{alias:[platform]},worker:{format:'es'},define:{__APP_VERSION__:JSON.stringify(version)},server:{host:'127.0.0.1',proxy,fs:{deny:['.env','.env.*','**/.git/**','**/.howmuch/**','*.pem','*.key']}},preview:{host:'127.0.0.1',proxy}});
