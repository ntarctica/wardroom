// Done-when 7: a repeated call with the same retryKey stores one item.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  askArgs,
  type Json,
  postProposal,
  project,
  proposeArgs,
  tellArgs,
  updateArgs,
  useServer,
  x,
} from './harness.ts';

const server = useServer();

const builders: Record<string, (p: string) => Json> = {
  ask: (p) => askArgs({ project: p }),
  tell: (p) => tellArgs({ project: p }),
  update: (p) => updateArgs({ project: p }),
};

for (const [tool, build] of Object.entries(builders)) {
  test(`${tool} with a repeated retryKey stores one item and returns the first result`, async () => {
    const p = project();
    const key = `retry-${p}`;
    const first = await server().tool(tool, { ...build(p), retryKey: key });
    const second = await server().tool(tool, { ...build(p), retryKey: key });
    assert.deepEqual(second, first);
    assert.deepEqual(
      (await server().itemsIn(p)).map((i: Json) => i.id),
      [first.id],
    );
  });
}

test('propose with a repeated retryKey stores one proposal', async () => {
  const idea = await server().idea('Retry me.');
  const key = `retry-${project()}`;
  const before = (await server().tool('ideas', {})).proposals.length;
  const first = await server().tool('propose', { ...proposeArgs([idea.id]), retryKey: key });
  const second = await server().tool('propose', { ...proposeArgs([idea.id]), retryKey: key });
  assert.deepEqual(second, first);
  assert.equal((await server().tool('ideas', {})).proposals.length, before + 1);
});

test('propose of a new version with a repeated retryKey posts one version', async () => {
  const { id, ideaIds } = await postProposal(server());
  await server().act(id, 'review', { action: 'comment', version: 1, text: 'Again.' });
  const key = `retry-${project()}`;
  const first = await server().tool('propose', { ...proposeArgs(ideaIds, { id }), retryKey: key });
  const second = await server().tool('propose', { ...proposeArgs(ideaIds, { id }), retryKey: key });
  assert.deepEqual(first, { id, version: 2, state: 'pending' });
  assert.deepEqual(second, first);
  assert.equal((await server().item(id)).version, 2);
});

test('a repeat with different arguments still returns the first result and stores nothing', async () => {
  const p = project();
  const q = project();
  const key = `retry-${p}`;
  const first = await server().tool('update', { ...updateArgs({ project: p }), retryKey: key });
  const second = await server().tool('update', { ...updateArgs({ project: q, summary: 'Other.' }), retryKey: key });
  assert.deepEqual(second, first);
  assert.deepEqual(await server().itemsIn(q), []);
  assert.equal((await server().item(first.id)).summary, 'Booking form ships.');
});

test('a repeat after the ask was answered returns the first structuredContent unchanged', async () => {
  const p = project();
  const key = `retry-${p}`;
  const first = await server().tool('ask', { ...askArgs({ project: p }), retryKey: key });
  await server().act(first.id, 'answer', { choice: 'a' });
  const second = await server().tool('ask', { ...askArgs({ project: p }), retryKey: key });
  assert.deepEqual(second, { id: first.id, state: 'open' });
});

test('the same retryKey on different tools creates an item for each', async () => {
  const p = project();
  const key = `retry-${p}`;
  const a = await server().tool('ask', { ...askArgs({ project: p }), retryKey: key });
  const t = await server().tool('tell', { ...tellArgs({ project: p }), retryKey: key });
  const u = await server().tool('update', { ...updateArgs({ project: p }), retryKey: key });
  assert.equal(new Set([a.id, t.id, u.id]).size, 3);
  assert.equal((await server().itemsIn(p)).length, 3);
});

test('a refused call is not recorded under its key', async () => {
  const p = project();
  const key = `retry-${p}`;
  await server().refused('tell', { ...tellArgs({ project: p, risk: 'high' }), retryKey: key });
  const ok = await server().tool('tell', { ...tellArgs({ project: p }), retryKey: key });
  assert.equal(ok.state, 'active');
  assert.deepEqual(
    (await server().itemsIn(p)).map((i: Json) => i.id),
    [ok.id],
  );
});

test('a retryKey of 100 characters passes; 101 and empty are refused', async () => {
  const p = project();
  await server().tool('update', { ...updateArgs({ project: p }), retryKey: `${p}-${x(100 - p.length - 1)}` });
  const q = project();
  await server().refused('update', { ...updateArgs({ project: q }), retryKey: x(101) });
  await server().refused('update', { ...updateArgs({ project: q }), retryKey: '' });
  assert.deepEqual(await server().itemsIn(q), []);
});
