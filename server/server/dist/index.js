var __defProp = Object.defineProperty;
var __name = (target, value) => __defProp(target, 'name', { value, configurable: true });

// src/index.ts
import { DurableObject } from 'cloudflare:workers';
var Workspace = class extends DurableObject {
  static {
    __name(this, 'Workspace');
  }
  async fetch(_request) {
    return Response.json({ error: { code: 'not_found', message: 'not implemented' } }, { status: 404 });
  }
};
var index_default = {
  fetch(request, env) {
    return env.WORKSPACE.get(env.WORKSPACE.idFromName('default')).fetch(request);
  },
};
export { Workspace, index_default as default };
//# sourceMappingURL=index.js.map
