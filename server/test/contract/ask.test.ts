// Done-when 2: an ask appears under Needs you, and answering it stores the answer.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  askArgs,
  assertFlat,
  expectError,
  ID,
  MISSING_ID,
  postAsk,
  postProposal,
  postTell,
  project,
  TIME,
  useServer,
  withServer,
  x,
} from './harness.ts';

const server = useServer();

test('ask returns a new item id in state open', async () => {
  const r = await server().tool('ask', askArgs({ project: project() }));
  assert.match(r.id, ID);
  assert.deepEqual(r, { id: r.id, state: 'open' });
});

test('an ask item has every documented field with defaults', async () => {
  const p = project();
  const id = await postAsk(server(), { project: p });
  const item = await server().item(id);
  assertFlat(item, 'ask');
  assert.equal(item.id, id);
  assert.equal(item.project, p);
  assert.equal(item.agent, 'Agent');
  assert.equal(item.risk, 'low');
  assert.equal(item.state, 'open');
  assert.match(item.createdAt, TIME);
  assert.match(item.updatedAt, TIME);
  assert.deepEqual(item.feedback, []);
  assert.equal(item.to, 'owner');
  assert.equal(item.question, 'Which calendar should bookings use?');
  assert.equal(item.context, 'Bookings need a calendar to check free slots.');
  assert.deepEqual(item.options, [
    { id: 'a', label: 'Google Calendar', consequence: 'Needs OAuth.' },
    { id: 'b', label: 'iCloud', consequence: 'Needs CalDAV.' },
  ]);
  assert.deepEqual(item.recommendation, { option: 'a', reason: 'Most users have it.' });
  assert.deepEqual(item.evidence, []);
  assert.deepEqual(item.dependsOn, []);
  assert.equal(item.unknowns, '');
  assert.equal(item.ifUnanswered, 'Use Google Calendar.');
  assert.equal(item.answer, null);
});

test('an ask stores the optional fields it is given', async () => {
  const dep = await postAsk(server(), { project: project() });
  const id = await postAsk(server(), {
    project: project(),
    risk: 'high',
    evidence: ['Logs show 40% use Google.'],
    dependsOn: [dep],
    unknowns: 'Whether iCloud users mind.',
  });
  const item = await server().item(id);
  assert.equal(item.risk, 'high');
  assert.deepEqual(item.evidence, ['Logs show 40% use Google.']);
  assert.deepEqual(item.dependsOn, [dep]);
  assert.equal(item.unknowns, 'Whether iCloud users mind.');
});

test('option ids are assigned a to d in order', async () => {
  const options = ['w', 'x', 'y', 'z'].map((l) => ({ label: l, consequence: `${l} happens.` }));
  const id = await postAsk(server(), { project: project(), options });
  const item = await server().item(id);
  assert.deepEqual(
    item.options.map((o: { id: string; label: string }) => [o.id, o.label]),
    [
      ['a', 'w'],
      ['b', 'x'],
      ['c', 'y'],
      ['d', 'z'],
    ],
  );
});

test('an open ask to the owner appears under Needs you', async () => {
  const id = await postAsk(server(), { project: project() });
  const b = await server().briefing();
  const found = b.needsYou.find((i: { id: string }) => i.id === id);
  assert.ok(found);
  assert.deepEqual(found, await server().item(id));
});

test('answering with a choice stores it with empty text and leaves Needs you', async () => {
  const id = await postAsk(server(), { project: project() });
  const item = await server().act(id, 'answer', { choice: 'b' });
  assert.equal(item.state, 'answered');
  assert.equal(item.answer.choice, 'b');
  assert.equal(item.answer.text, '');
  assert.match(item.answer.at, TIME);
  assert.deepEqual(await server().item(id), item);
  const b = await server().briefing();
  assert.equal(
    b.needsYou.some((i: { id: string }) => i.id === id),
    false,
  );
});

test('answering with text only stores a null choice', async () => {
  const id = await postAsk(server(), { project: project() });
  const item = await server().act(id, 'answer', { text: '  Neither, use Outlook.  ' });
  assert.equal(item.answer.choice, null);
  assert.equal(item.answer.text, 'Neither, use Outlook.');
});

test('answering with choice and text stores both', async () => {
  const id = await postAsk(server(), { project: project() });
  const item = await server().act(id, 'answer', { choice: 'a', text: 'Yes.' });
  assert.equal(item.answer.choice, 'a');
  assert.equal(item.answer.text, 'Yes.');
});

test('answering with neither choice nor text is 400 invalid', async () => {
  const id = await postAsk(server(), { project: project() });
  await expectError(await server().post(`/api/v1/items/${id}/answer`, {}), 400, 'invalid');
  assert.equal((await server().item(id)).state, 'open');
});

test('answering with blank text and no choice is 400 invalid', async () => {
  const id = await postAsk(server(), { project: project() });
  await expectError(await server().post(`/api/v1/items/${id}/answer`, { text: '   ' }), 400, 'invalid');
});

test('answering with an unknown choice is 400 invalid', async () => {
  const id = await postAsk(server(), { project: project() });
  await expectError(await server().post(`/api/v1/items/${id}/answer`, { choice: 'c' }), 400, 'invalid');
  assert.equal((await server().item(id)).answer, null);
});

test('answer text of 2000 characters passes and 2001 is 400', async () => {
  const a = await postAsk(server(), { project: project() });
  assert.equal((await server().act(a, 'answer', { text: x(2000) })).answer.text.length, 2000);
  const b = await postAsk(server(), { project: project() });
  const res = await server().post(`/api/v1/items/${b}/answer`, { text: x(2001) });
  await expectError(res, 400, 'invalid');
  assert.match(res.body.error.message, /text/);
});

test('answering an answered ask is 409 not_open', async () => {
  const id = await postAsk(server(), { project: project() });
  await server().act(id, 'answer', { choice: 'a' });
  await expectError(await server().post(`/api/v1/items/${id}/answer`, { choice: 'b' }), 409, 'not_open');
  assert.equal((await server().item(id)).answer.choice, 'a');
});

test('an unknown choice on an answered ask is 409 not_open, since state is checked before fields', async () => {
  const id = await postAsk(server(), { project: project() });
  await server().act(id, 'answer', { choice: 'a' });
  await expectError(await server().post(`/api/v1/items/${id}/answer`, { choice: 'z' }), 409, 'not_open');
});

test('an answered ask keeps the flat shape', async () => {
  const id = await postAsk(server(), { project: project() });
  assertFlat(await server().act(id, 'answer', { choice: 'a' }), 'ask');
});

test('answering a tell is 409 wrong_kind', async () => {
  const id = await postTell(server(), { project: project() });
  await expectError(await server().post(`/api/v1/items/${id}/answer`, { text: 'ok' }), 409, 'wrong_kind');
});

test('answering a missing item is 404 not_found', async () => {
  await postAsk(server(), { project: project() });
  await expectError(await server().post(`/api/v1/items/${MISSING_ID}/answer`, { text: 'ok' }), 404, 'not_found');
});

test('answering a missing item with an invalid body is 404, since the item is checked before fields', async () => {
  await postAsk(server(), { project: project() });
  await expectError(await server().post(`/api/v1/items/${MISSING_ID}/answer`, { choice: 7 }), 404, 'not_found');
});

test('answering a tell with an invalid body is 409 wrong_kind, since kind is checked before fields', async () => {
  const id = await postTell(server(), { project: project() });
  await expectError(await server().post(`/api/v1/items/${id}/answer`, {}), 409, 'wrong_kind');
});

test('GET of a missing item is 404 not_found', async () => {
  await postAsk(server(), { project: project() });
  await expectError(await server().get(`/api/v1/items/${MISSING_ID}`), 404, 'not_found');
});

test('dependsOn with an id that does not exist is refused', async () => {
  const p = project();
  await server().refused('ask', askArgs({ project: p, dependsOn: [MISSING_ID] }));
  assert.deepEqual(await server().itemsIn(p), []);
});

test('dependsOn accepts 10 ids and refuses 11', async () => {
  const dep = await postAsk(server(), { project: project() });
  await server().tool('ask', askArgs({ project: project(), dependsOn: Array(10).fill(dep) }));
  const p = project();
  await server().refused('ask', askArgs({ project: p, dependsOn: Array(11).fill(dep) }));
  assert.deepEqual(await server().itemsIn(p), []);
});

test('Needs you lists high risk first, then oldest first, with pending proposals', async () => {
  await withServer(async (s) => {
    const low1 = await postAsk(s, { project: 'a' });
    const high1 = await postAsk(s, { project: 'a', risk: 'high' });
    const proposal = (await postProposal(s)).id;
    const low2 = await postAsk(s, { project: 'b' });
    const high2 = await postAsk(s, { project: 'b', risk: 'high' });
    await postAsk(s, { project: 'c', to: 'contributor' });
    const answered = await postAsk(s, { project: 'c', risk: 'high' });
    await s.act(answered, 'answer', { choice: 'a' });
    await postTell(s);
    const b = await s.briefing();
    assert.deepEqual(
      b.needsYou.map((i: { id: string }) => i.id),
      [high1, high2, low1, proposal, low2],
    );
  });
});
