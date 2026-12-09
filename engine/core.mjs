// The research core the engine plugs into: the open agents, contracts and BYOK rules from server/ and src/lib/. Portable (no
// HTTP server, no file system), so the same object serves the self-hosted agent (engine/agent/server.mjs) and the phone's
// in-app engine (src/engine-local/). The HTTP server (server/agent-runtime.mjs createAgentServer) is added only on Node.
import * as research from '../server/agent-research.mjs';
import * as decide from '../server/decide.mjs';
import * as byok from '../src/lib/byok-core.js';

export const core = Object.freeze({ ...decide, ...byok, ...research });
