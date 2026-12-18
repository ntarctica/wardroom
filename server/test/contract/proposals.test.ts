// Done-when 5: ideas reach an agent, proposals cite them, the owner reviews versions, cited ideas become planned.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  assertFlat,
  expectError,
  ID,
  IDEA_ID,
  type Json,
  MISSING_ID,
  postAsk,
  postProposal,
  project,
  proposeArgs,
  type Server,
  TIME,
  useServer,
  x,
} from './harness.ts';

const server = useServer();

async function ideaStatus(s: Server, id: string): Promise<string> {
  const c = await s.contributor();
  return c.ideas.find((i: Json) => i.id === id).status;
}

function review(id: string, body: Json) {
  return server().post(`/api/v1/items/${id}/review`, body);
}

test('POST /api/v1/ideas returns 201 with a heard idea', async () => {
  const res = await server().post('/api/v1/ideas', { text: '  Let people snooze reminders.  ' });
  assert.equal(res.status, 201);
  assert.deepEqual(Object.keys(res.body).sort(), ['createdAt', 'id', 'status', 'text']);
  assert.match(res.body.id, IDEA_ID);
  assert.equal(res.body.text, 'Let people snooze reminders.');
  assert.equal(res.body.status, 'heard');
  assert.match(res.body.createdAt, TIME);
});

test('idea text of 4000 passes; empty and 4001 are 400 invalid', async () => {
  assert.equal((await server().idea(x(4000))).text.length, 4000);
  await expectError(await server().post('/api/v1/ideas', { text: '   ' }), 400, 'invalid');
  await expectError(await server().post('/api/v1/ideas', {}), 400, 'invalid');
  const res = await server().post('/api/v1/ideas', { text: x(4001) });
  await expectError(res, 400, 'invalid');
  assert.match(res.body.error.message, /text/);
});

test('propose returns version 1 pending and the item cites ideas in order of first appearance', async () => {
  const one = await server().idea('Idea one.');
  const two = await server().idea('Idea two.');
  const r = await server().tool(
    'propose',
    proposeArgs([], {
      inScope: [
        { text: 'Part A.', ideaIds: [two.id] },
        { text: 'Part B.', ideaIds: [one.id, two.id], addedByAgent: false },
        { text: 'Part C.', ideaIds: [], addedByAgent: true },
      ],
    }),
  );
  assert.match(r.id, ID);
  assert.deepEqual(r, { id: r.id, version: 1, state: 'pending' });
  const item = await server().item(r.id);
  assertFlat(item, 'proposal');
  assert.equal(item.project, 'ideas');
  assert.equal(item.risk, 'low');
  assert.equal(item.version, 1);
  assert.deepEqual(item.ideaIds, [two.id, one.id]);
  assert.deepEqual(item.inScope, [
    { text: 'Part A.', ideaIds: [two.id], addedByAgent: false },
    { text: 'Part B.', ideaIds: [one.id, two.id], addedByAgent: false },
    { text: 'Part C.', ideaIds: [], addedByAgent: true },
  ]);
  assert.deepEqual(item.outOfScope, []);
  assert.deepEqual(item.openDecisions, []);
  assert.deepEqual(item.reviews, []);
  assert.equal(item.title, 'Reminders before bookings');
  assert.equal(item.size, 'small');
});

test('a proposal stores outOfScope and openDecisions', async () => {
  const decision = { question: 'Email or push?', options: ['Email', 'Push'], recommendation: 'Push.' };
  const { id } = await postProposal(server(), { outOfScope: ['SMS.'], openDecisions: [decision] });
  const item = await server().item(id);
  assert.deepEqual(item.outOfScope, ['SMS.']);
  assert.deepEqual(item.openDecisions, [decision]);
});

test('a cited idea becomes in_proposal and the pending proposal appears under Needs you', async () => {
  const { id, ideaIds } = await postProposal(server());
  assert.equal(await ideaStatus(server(), ideaIds[0] as string), 'in_proposal');
  const b = await server().briefing();
  assert.deepEqual(
    b.needsYou.find((i: Json) => i.id === id),
    await server().item(id),
  );
});

test('the full review cycle: comment, version 2, stale approve refused, approve, ideas planned', async () => {
  const { id, ideaIds } = await postProposal(server());
  const commented = await server().act(id, 'review', { action: 'comment', version: 1, text: 'Add snooze.' });
  assert.equal(commented.state, 'changes_requested');
  assert.equal(commented.reviews.length, 1);
  assert.equal(commented.reviews[0].action, 'comment');
  assert.equal(commented.reviews[0].version, 1);
  assert.equal(commented.reviews[0].text, 'Add snooze.');
  assert.match(commented.reviews[0].at, TIME);
  assert.equal(
    (await server().briefing()).needsYou.some((i: Json) => i.id === id),
    false,
  );

  const v2 = await server().tool('propose', proposeArgs(ideaIds, { id, title: 'Reminders with snooze' }));
  assert.deepEqual(v2, { id, version: 2, state: 'pending' });
  const item2 = await server().item(id);
  assert.equal(item2.title, 'Reminders with snooze');
  assert.equal(item2.reviews.length, 1);

  await expectError(await review(id, { action: 'approve', version: 1 }), 409, 'stale_version');
  assert.equal((await server().item(id)).state, 'pending');

  const approved = await server().act(id, 'review', { action: 'approve', version: 2 });
  assert.equal(approved.state, 'approved');
  assert.deepEqual(
    approved.reviews.map((r: Json) => [r.action, r.version]),
    [
      ['comment', 1],
      ['approve', 2],
    ],
  );
  assert.equal(await ideaStatus(server(), ideaIds[0] as string), 'planned');
});

test('a new version replaces the fields', async () => {
  const { id, ideaIds } = await postProposal(server(), { outOfScope: ['SMS.'] });
  await server().tool('propose', proposeArgs(ideaIds, { id, size: 'large', problem: 'New problem.' }));
  const item = await server().item(id);
  assert.equal(item.size, 'large');
  assert.equal(item.problem, 'New problem.');
  assert.deepEqual(item.outOfScope, []);
  assert.equal(item.version, 2);
});

test("a new version's idea ids replace the old ones for idea status", async () => {
  const { id, ideaIds } = await postProposal(server());
  const other = await server().idea('Another idea.');
  await server().tool('propose', proposeArgs([other.id], { id }));
  assert.equal(await ideaStatus(server(), ideaIds[0] as string), 'heard');
  assert.equal(await ideaStatus(server(), other.id), 'in_proposal');
  assert.deepEqual((await server().item(id)).ideaIds, [other.id]);
});

test('declining sets declined and an idea cited only there returns to heard', async () => {
  const { id, ideaIds } = await postProposal(server());
  const item = await server().act(id, 'review', { action: 'decline', version: 1 });
  assert.equal(item.state, 'declined');
  assert.equal(await ideaStatus(server(), ideaIds[0] as string), 'heard');
});

test('decline is allowed from changes_requested', async () => {
  const { id } = await postProposal(server());
  await server().act(id, 'review', { action: 'comment', version: 1, text: 'Hmm.' });
  assert.equal((await server().act(id, 'review', { action: 'decline', version: 1 })).state, 'declined');
});

test('approve and comment on changes_requested are 409 not_pending', async () => {
  const { id } = await postProposal(server());
  await server().act(id, 'review', { action: 'comment', version: 1, text: 'Hmm.' });
  await expectError(await review(id, { action: 'approve', version: 1 }), 409, 'not_pending');
  await expectError(await review(id, { action: 'comment', version: 1, text: 'More.' }), 409, 'not_pending');
});

test('a stale version on a changes_requested approve is 409 not_pending, since state is checked first', async () => {
  const { id } = await postProposal(server());
  await server().act(id, 'review', { action: 'comment', version: 1, text: 'Hmm.' });
  await expectError(await review(id, { action: 'approve', version: 9 }), 409, 'not_pending');
});

test('a stale version is checked before field validation', async () => {
  const { id } = await postProposal(server());
  await expectError(await review(id, { action: 'comment', version: 2 }), 409, 'stale_version');
});

test('approved and declined are final for review', async () => {
  const a = (await postProposal(server())).id;
  await server().act(a, 'review', { action: 'approve', version: 1 });
  await expectError(await review(a, { action: 'decline', version: 1 }), 409, 'not_pending');
  const d = (await postProposal(server())).id;
  await server().act(d, 'review', { action: 'decline', version: 1 });
  await expectError(await review(d, { action: 'decline', version: 1 }), 409, 'not_pending');
});

test('comment without text is 400 invalid; review text over 2000 is 400', async () => {
  const { id } = await postProposal(server());
  await expectError(await review(id, { action: 'comment', version: 1 }), 400, 'invalid');
  await expectError(await review(id, { action: 'comment', version: 1, text: '  ' }), 400, 'invalid');
  await expectError(await review(id, { action: 'approve', version: 1, text: x(2001) }), 400, 'invalid');
  const item = await server().act(id, 'review', { action: 'approve', version: 1, text: x(2000) });
  assert.equal(item.reviews[0].text.length, 2000);
});

test('an unknown review action is 400 invalid', async () => {
  const { id } = await postProposal(server());
  await expectError(await review(id, { action: 'merge', version: 1 }), 400, 'invalid');
  assert.equal((await server().item(id)).state, 'pending');
});

test('reviewing an ask is 409 wrong_kind and a missing item is 404', async () => {
  const ask = await postAsk(server(), { project: project() });
  await expectError(await review(ask, { action: 'approve', version: 1 }), 409, 'wrong_kind');
  await expectError(await review(MISSING_ID, { action: 'approve', version: 1 }), 404, 'not_found');
});

test('propose with id is refused for approved, declined, missing and non-proposal items', async () => {
  const a = await postProposal(server());
  await server().act(a.id, 'review', { action: 'approve', version: 1 });
  await server().refused('propose', proposeArgs(a.ideaIds, { id: a.id }));
  assert.equal((await server().item(a.id)).version, 1);
  const d = await postProposal(server());
  await server().act(d.id, 'review', { action: 'decline', version: 1 });
  await server().refused('propose', proposeArgs(d.ideaIds, { id: d.id }));
  await server().refused('propose', proposeArgs(a.ideaIds, { id: MISSING_ID }));
  const ask = await postAsk(server(), { project: project() });
  await server().refused('propose', proposeArgs(a.ideaIds, { id: ask }));
});

async function refusedProposal(overrides: Json): Promise<void> {
  const idea = await server().idea('Some idea.');
  const before = (await server().tool('ideas', {})).proposals.length;
  await server().refused('propose', proposeArgs([idea.id], overrides));
  assert.equal((await server().tool('ideas', {})).proposals.length, before);
}

test('an inScope entry without idea ids must set addedByAgent', async () => {
  await refusedProposal({ inScope: [{ text: 'Agent extra.', ideaIds: [] }] });
  await refusedProposal({ inScope: [{ text: 'Agent extra.', ideaIds: [], addedByAgent: false }] });
});

test('an unknown idea id in inScope is refused', async () => {
  await refusedProposal({ inScope: [{ text: 'Part.', ideaIds: ['idea_0000000000000000'] }] });
});

test('inScope needs 1 to 20 entries', async () => {
  const idea = await server().idea('Idea.');
  const entry = { text: 'Part.', ideaIds: [idea.id] };
  await server().tool('propose', proposeArgs([], { inScope: Array(20).fill(entry) }));
  await refusedProposal({ inScope: [] });
  await refusedProposal({ inScope: Array(21).fill(entry) });
});

test('title 120 passes and 121 is refused; design 3000 passes and 3001 is refused', async () => {
  await postProposal(server(), { title: x(120), design: x(3000) });
  await refusedProposal({ title: x(121) });
  await refusedProposal({ design: x(3001) });
});

test('an unknown size is refused', async () => {
  await refusedProposal({ size: 'medium' });
});

test('openDecisions options need 2 to 4 entries', async () => {
  const d = (options: string[]) => ({ question: 'Which?', options, recommendation: 'First.' });
  await postProposal(server(), { openDecisions: [d(['a', 'b', 'c', 'd'])] });
  await refusedProposal({ openDecisions: [d(['a'])] });
  await refusedProposal({ openDecisions: [d(['a', 'b', 'c', 'd', 'e'])] });
});

test('the ideas tool lists proposals newest first with their last review', async () => {
  const first = await postProposal(server(), { title: 'First' });
  const second = await postProposal(server(), { title: 'Second' });
  await server().act(first.id, 'review', { action: 'comment', version: 1, text: 'One.' });
  const r = await server().tool('ideas', {});
  const mine = r.proposals.filter((p: Json) => p.id === first.id || p.id === second.id);
  assert.deepEqual(mine[0], { id: second.id, title: 'Second', version: 1, state: 'pending', lastReview: null });
  assert.equal(mine[1].id, first.id);
  assert.equal(mine[1].state, 'changes_requested');
  assert.deepEqual(Object.keys(mine[1].lastReview).sort(), ['action', 'at', 'text', 'version']);
  assert.equal(mine[1].lastReview.text, 'One.');
});
