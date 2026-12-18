// A request authenticated before a revocation must not write after it: each write re-checks the caller.
import assert from 'node:assert/strict';
import http from 'node:http';
import { test } from 'node:test';
import {
  agentKey,
  challenge,
  expectUnauthorized,
  newDevice,
  newPerson,
  ok,
  post,
  postAskWith,
  type Session,
  signAnswer,
  useWorkspace,
} from './auth-helpers.ts';
import { type Json, project, type Res, type Server, sleep, TEST_CLOCK_HEADER, TIME, updateArgs } from './harness.ts';

const { server, ws } = useWorkspace();

// The slow request's clock runs a second ahead, so the credential's last-seen time differs from any earlier one.
const AHEAD_MS = 1000;

function toRes(res: http.IncomingMessage, text: string): Res {
  const headers = new Headers();
  for (const [k, v] of Object.entries(res.headers)) {
    if (v !== undefined) headers.set(k, Array.isArray(v) ? v.join(', ') : v);
  }
  let body: Json;
  try {
    body = text === '' ? undefined : JSON.parse(text);
  } catch {
    body = text;
  }
  return { status: res.statusCode ?? 0, headers, text, body };
}

interface Slow {
  /** Sends the rest of the body and resolves with the response. */
  finish: () => Promise<Res>;
}

/** POSTs the headers and the body's first byte now; the rest only when `finish` is called. */
function slowPost(s: Server, pathname: string, token: string, body: unknown): Slow {
  const text = JSON.stringify(body);
  let release!: () => void;
  const gate = new Promise<void>((r) => {
    release = r;
  });
  const done = new Promise<Res>((resolve, reject) => {
    const req = http.request(
      {
        host: s.url.hostname,
        port: s.url.port,
        path: pathname,
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          accept: 'application/json, text/event-stream',
          authorization: `Bearer ${token}`,
          'content-length': Buffer.byteLength(text),
          [TEST_CLOCK_HEADER]: String(AHEAD_MS),
        },
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () => resolve(toRes(res, Buffer.concat(chunks).toString('utf8'))));
        res.on('error', reject);
      },
    );
    req.on('error', reject);
    req.write(text.slice(0, 1));
    gate.then(() => req.end(text.slice(1)));
  });
  return {
    finish: () => {
      release();
      return done;
    },
  };
}

async function people(): Promise<Json[]> {
  return (await ok(server(), '/api/v1/people', ws().owner)).people;
}

async function deviceSeen(deviceId: string): Promise<string | null> {
  const devices = (await people()).flatMap((p) => p.devices);
  return devices.find((d: Json) => d.id === deviceId).lastSeenAt;
}

async function keyUsed(keyId: string): Promise<string | null> {
  const keys = (await people()).flatMap((p) => p.agentKeys);
  return keys.find((k: Json) => k.id === keyId).lastUsedAt;
}

/** Waits until `read` differs from `before`: the slow request has been authenticated. */
async function until(read: () => Promise<string | null>, before: string | null): Promise<void> {
  for (let i = 0; i < 250; i += 1) {
    const now = await read();
    if (now !== before) {
      assert.match(now ?? '', TIME);
      return;
    }
    await sleep(20);
  }
  assert.fail('the slow request was not authenticated within 5 seconds');
}

/** Starts a slow request from `who`'s device and waits until the server has authenticated it. */
async function startAs(who: Session, pathname: string, body: unknown): Promise<Slow> {
  const before = await deviceSeen(who.device.id);
  const slow = slowPost(server(), pathname, who.token, body);
  await until(() => deviceSeen(who.device.id), before);
  return slow;
}

async function revoke(kind: string, id: string): Promise<void> {
  const res = await post(server(), `/api/v1/${kind}/${id}/revoke`, {}, { token: ws().owner.token });
  assert.equal(res.status, 200, `revoke ${kind} ${id}: HTTP ${res.status} ${res.text}`);
}

async function pendingIds(): Promise<string[]> {
  return (await ok(server(), '/api/v1/invitations', ws().owner)).invitations.map((i: Json) => i.id);
}

test('a revoked owner cannot mint an invitation from a request started before the revocation', async () => {
  const rogue = await newPerson(server(), ws().owner, 'owner', 'Rogue');
  const before = await pendingIds();
  const slow = await startAs(rogue, '/api/v1/invitations', { kind: 'person', role: 'owner' });
  await revoke('people', rogue.person.id);
  expectUnauthorized(await slow.finish(), 'invitation after person revoke');
  assert.deepEqual(await pendingIds(), before);
});

test('a revoked device cannot answer a high-risk ask with a signature it made before the revocation', async () => {
  const stolen = await newDevice(server(), ws().owner, 'Stolen');
  const id = await postAskWith(server(), ws().key, { project: project(), risk: 'high' });
  const nonce = await challenge(server(), id, stolen);
  const signature = await signAnswer(stolen.key, id, 'a', undefined, nonce);
  const slow = await startAs(stolen, `/api/v1/items/${id}/answer`, { choice: 'a', nonce, signature });
  await revoke('devices', stolen.device.id);
  expectUnauthorized(await slow.finish(), 'answer after device revoke');
  const item = await ok(server(), `/api/v1/items/${id}`, ws().owner);
  assert.equal(item.state, 'open');
  assert.equal(item.answer, null);
});

test('a revoked device cannot answer a low-risk ask from a request started before the revocation', async () => {
  const stolen = await newDevice(server(), ws().owner, 'Stolen');
  const id = await postAskWith(server(), ws().key, { project: project() });
  const slow = await startAs(stolen, `/api/v1/items/${id}/answer`, { choice: 'a' });
  await revoke('devices', stolen.device.id);
  expectUnauthorized(await slow.finish(), 'low-risk answer after device revoke');
  assert.equal((await ok(server(), `/api/v1/items/${id}`, ws().owner)).state, 'open');
});

test('a revoked contributor cannot add an idea from a request started before the revocation', async () => {
  const gone = await newPerson(server(), ws().owner, 'contributor', 'Gone');
  const text = `idea after revocation ${project()}`;
  const slow = await startAs(gone, '/api/v1/ideas', { text });
  await revoke('people', gone.person.id);
  expectUnauthorized(await slow.finish(), 'idea after person revoke');
  const ideas = (await ok(server(), '/api/v1/contributor', ws().owner)).ideas as Json[];
  assert.equal(
    ideas.some((i) => i.text === text),
    false,
  );
});

test('a revoked owner device cannot create an agent key from a request started before the revocation', async () => {
  const stolen = await newDevice(server(), ws().owner, 'Stolen');
  const countKeys = async () => (await people()).flatMap((p) => p.agentKeys).length;
  const before = await countKeys();
  const slow = await startAs(stolen, '/api/v1/agent-keys', { label: 'After revocation' });
  await revoke('devices', stolen.device.id);
  expectUnauthorized(await slow.finish(), 'agent key after device revoke');
  assert.equal(await countKeys(), before);
});

test('a revoked owner cannot revoke from a request started before the revocation', async () => {
  const rogue = await newPerson(server(), ws().owner, 'owner', 'Rogue');
  const victim = await newPerson(server(), ws().owner, 'contributor', 'Victim');
  const slow = await startAs(rogue, `/api/v1/people/${victim.person.id}/revoke`, {});
  await revoke('people', rogue.person.id);
  expectUnauthorized(await slow.finish(), 'revoke after person revoke');
  await ok(server(), '/api/v1/me', victim);
});

test('a revoked agent key cannot post over /mcp from a request started before the revocation', async () => {
  const created = await agentKey(server(), ws().owner, 'Revoked mid-request');
  const name = project();
  const message = {
    jsonrpc: '2.0',
    id: 1,
    method: 'tools/call',
    params: { name: 'update', arguments: updateArgs({ project: name, summary: 'Posted after revocation.' }) },
  };
  const slow = slowPost(server(), '/mcp', created.key, message);
  await until(() => keyUsed(created.id), null);
  await revoke('agent-keys', created.id);
  expectUnauthorized(await slow.finish(), 'mcp after key revoke');
  const changed = (await ok(server(), '/api/v1/briefing', ws().owner)).whatChanged as Json[];
  assert.equal(
    changed.flatMap((g) => g.items).some((i: Json) => i.project === name),
    false,
  );
});
