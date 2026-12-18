import { guard } from './guard.ts';

export { Workspace } from './workspace.ts';

export default {
  fetch(request: Request, env: Env): Promise<Response> | Response {
    const refused = guard(request);
    if (refused) return refused;
    return env.WORKSPACE.get(env.WORKSPACE.idFromName('default')).fetch(request);
  },
} satisfies ExportedHandler<Env>;
