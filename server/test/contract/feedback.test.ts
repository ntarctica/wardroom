// Done-when 9: feedback marks are stored on items.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  expectError,
  type Json,
  MISSING_ID,
  postAsk,
  postProposal,
  postTell,
  postUpdate,
  project,
  useServer,
} from './harness.ts';

const server = useServer();

async function mark(id: string, m: string): Promise<Json> {
  return server().act(id, 'feedback', { mark: m });
}

test('a mark is stored on the item and shown in the briefing', async () => {
  const id = await postAsk(server(), { project: project() });
  const item = await mark(id, 'unclear');
  assert.deepEqual(item.feedback, ['unclear']);
  assert.deepEqual((await server().item(id)).feedback, ['unclear']);
  const b = await server().briefing();
  assert.deepEqual(b.needsYou.find((i: Json) => i.id === id).feedback, ['unclear']);
});

test('adding a mark twice keeps one', async () => {
  const id = await postAsk(server(), { project: project() });
  await mark(id, 'unclear');
  assert.deepEqual((await mark(id, 'unclear')).feedback, ['unclear']);
});

test('marks keep the order they were first added', async () => {
  const id = await postTell(server(), { project: project() });
  await mark(id, 'should_have_asked');
  await mark(id, 'opened_code');
  await mark(id, 'should_have_asked');
  assert.deepEqual((await mark(id, 'unclear')).feedback, ['should_have_asked', 'opened_code', 'unclear']);
});

test('all four marks are accepted', async () => {
  const id = await postAsk(server(), { project: project() });
  for (const m of ['didnt_need_to_ask', 'should_have_asked', 'unclear', 'opened_code']) await mark(id, m);
  assert.deepEqual((await server().item(id)).feedback, [
    'didnt_need_to_ask',
    'should_have_asked',
    'unclear',
    'opened_code',
  ]);
});

test('feedback works on updates and proposals', async () => {
  const u = await postUpdate(server(), { project: project() });
  assert.deepEqual((await mark(u, 'opened_code')).feedback, ['opened_code']);
  const { id } = await postProposal(server());
  assert.deepEqual((await mark(id, 'unclear')).feedback, ['unclear']);
});

test('an unknown or missing mark is 400 invalid and stores nothing', async () => {
  const id = await postAsk(server(), { project: project() });
  await expectError(await server().post(`/api/v1/items/${id}/feedback`, { mark: 'great' }), 400, 'invalid');
  await expectError(await server().post(`/api/v1/items/${id}/feedback`, {}), 400, 'invalid');
  assert.deepEqual((await server().item(id)).feedback, []);
});

test('feedback on a missing item is 404 not_found', async () => {
  await postAsk(server(), { project: project() });
  await expectError(await server().post(`/api/v1/items/${MISSING_ID}/feedback`, { mark: 'unclear' }), 404, 'not_found');
});
