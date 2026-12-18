// Done-when 2 and 5: `wait` returns the answer or review, including when it arrives while waiting.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { MISSING_ID, postAsk, postProposal, postTell, postUpdate, project, sleep, useServer } from './harness.ts';

const server = useServer();

async function timed<T>(fn: () => Promise<T>): Promise<{ value: T; ms: number }> {
  const start = performance.now();
  const value = await fn();
  return { value, ms: performance.now() - start };
}

test('wait on an answered ask returns at once with done true and the item', async () => {
  const id = await postAsk(server(), { project: project() });
  await server().act(id, 'answer', { choice: 'b', text: 'Use iCloud.' });
  const { value: r, ms } = await timed(() => server().tool('wait', { id, timeoutSeconds: 30 }));
  assert.ok(ms < 3000, `took ${ms} ms`);
  assert.deepEqual(Object.keys(r).sort(), ['done', 'id', 'item', 'kind', 'state']);
  assert.equal(r.id, id);
  assert.equal(r.kind, 'ask');
  assert.equal(r.state, 'answered');
  assert.equal(r.done, true);
  assert.deepEqual(r.item, await server().item(id));
  assert.equal(r.item.answer.choice, 'b');
});

test('wait accepts timeoutSeconds 240', async () => {
  const id = await postAsk(server(), { project: project() });
  await server().act(id, 'answer', { choice: 'a' });
  assert.equal((await server().tool('wait', { id, timeoutSeconds: 240 })).done, true);
});

test('wait wakes when the answer arrives mid-wait, well before its timeout', async () => {
  const id = await postAsk(server(), { project: project() });
  const waiting = timed(() => server().tool('wait', { id, timeoutSeconds: 30 }));
  await sleep(1000);
  await server().act(id, 'answer', { choice: 'a', text: 'Go.' });
  const { value: r, ms } = await waiting;
  assert.ok(ms < 10000, `took ${ms} ms`);
  assert.equal(r.done, true);
  assert.equal(r.state, 'answered');
  assert.equal(r.item.answer.text, 'Go.');
});

test('wait times out with done false after timeoutSeconds', async () => {
  const id = await postAsk(server(), { project: project() });
  const { value: r, ms } = await timed(() => server().tool('wait', { id, timeoutSeconds: 1 }));
  assert.ok(ms >= 900, `returned after ${ms} ms`);
  assert.ok(ms < 10000, `took ${ms} ms`);
  assert.equal(r.done, false);
  assert.equal(r.state, 'open');
  assert.equal(r.kind, 'ask');
  assert.equal(r.item.answer, null);
});

test('wait on a pending proposal wakes when it is reviewed', async () => {
  const { id } = await postProposal(server());
  const waiting = timed(() => server().tool('wait', { id, timeoutSeconds: 30 }));
  await sleep(1000);
  await server().act(id, 'review', { action: 'comment', version: 1, text: 'Add a snooze.' });
  const { value: r, ms } = await waiting;
  assert.ok(ms < 10000, `took ${ms} ms`);
  assert.equal(r.kind, 'proposal');
  assert.equal(r.done, true);
  assert.equal(r.state, 'changes_requested');
  assert.equal(r.item.reviews[0].text, 'Add a snooze.');
});

test('wait on an approved proposal returns at once with done true', async () => {
  const { id } = await postProposal(server());
  await server().act(id, 'review', { action: 'approve', version: 1 });
  const { value: r, ms } = await timed(() => server().tool('wait', { id, timeoutSeconds: 30 }));
  assert.ok(ms < 3000, `took ${ms} ms`);
  assert.equal(r.done, true);
  assert.equal(r.state, 'approved');
});

test('wait on a pending proposal times out with done false', async () => {
  const { id } = await postProposal(server());
  const r = await server().tool('wait', { id, timeoutSeconds: 1 });
  assert.equal(r.done, false);
  assert.equal(r.state, 'pending');
});

test('wait on a tell is refused', async () => {
  await server().refused('wait', { id: await postTell(server(), { project: project() }), timeoutSeconds: 1 });
});

test('wait on an update is refused', async () => {
  await server().refused('wait', { id: await postUpdate(server(), { project: project() }), timeoutSeconds: 1 });
});

test('wait on a missing id is refused', async () => {
  await postAsk(server(), { project: project() });
  await server().refused('wait', { id: MISSING_ID, timeoutSeconds: 1 });
});

test('wait refuses timeoutSeconds 0 and 241', async () => {
  const id = await postAsk(server(), { project: project() });
  await server().refused('wait', { id, timeoutSeconds: 0 });
  await server().refused('wait', { id, timeoutSeconds: 241 });
});

test('wait without timeoutSeconds waits at least a few seconds', async () => {
  // The default, 50 seconds, is too long to sit through; an answer after 3 seconds shows the wait did not end early.
  const id = await postAsk(server(), { project: project() });
  const waiting = timed(() => server().tool('wait', { id }));
  await sleep(3000);
  await server().act(id, 'answer', { choice: 'a' });
  const { value: r, ms } = await waiting;
  assert.ok(ms >= 2900, `returned after ${ms} ms`);
  assert.equal(r.done, true);
});
