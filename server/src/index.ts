import { DurableObject } from 'cloudflare:workers';

export class Workspace extends DurableObject<Env> {
  override async fetch(_request: Request): Promise<Response> {
    return Response.json({ error: { code: 'not_found', message: 'not implemented' } }, { status: 404 });
  }
}

export default {
  fetch(request: Request, env: Env): Promise<Response> {
    return env.WORKSPACE.get(env.WORKSPACE.idFromName('default')).fetch(request);
  },
} satisfies ExportedHandler<Env>;
