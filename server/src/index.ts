import { guard, hostedGuard } from './guard.ts';
import { isLocal } from './mode.ts';

export { Workspace } from './workspace.ts';

export default {
  fetch(request: Request, env: Env): Promise<Response> | Response {
    const refused = isLocal(env) ? guard(request) : hostedGuard(request);
    if (refused) return refused;
    return env.WORKSPACE.get(env.WORKSPACE.idFromName('default')).fetch(request);
  },
} satisfies ExportedHandler<Env>;
