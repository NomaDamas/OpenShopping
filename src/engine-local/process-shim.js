// The research core reads optional settings from `process.env` when a caller passes none (server/agent-research.mjs). In the
// app there is no process and no server environment: an empty one, so every setting takes its default. Imported first.
if (typeof globalThis.process === 'undefined') globalThis.process = { env: {} };
else if (!globalThis.process.env) globalThis.process.env = {};
