// Done-when 5 and 6: ideas reach an agent once per cursor; questions to the contributor and their answers.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { askArgs, type Json, postAsk, postProposal, project, useServer, withServer } from './harness.ts';

const server = useServer();
const ids = (list: Json[]) => list.map((i) => i.id);

test('the ideas tool returns every idea oldest first without a cursor, then only newer ones', async () => {
  await withServer(async (s) => {
    const empty = await s.tool('ideas', {});
    assert.deepEqual(empty.ideas, []);
    assert.equal(typeof empty.cursor, 'string');
    assert.ok(empty.cursor.length > 0);
    const a = await s.idea('First idea.');
    const b = await s.idea('Second idea.');
    const all = await s.tool('ideas', {});
    assert.deepEqual(all.ideas, [a, b]);
    const again = await s.tool('ideas', { cursor: all.cursor });
    assert.deepEqual(again.ideas, []);
    const c = await s.idea('Third idea.');
    const next = await s.tool('ideas', { cursor: again.cursor });
    assert.deepEqual(next.ideas, [c]);
    assert.deepEqual((await s.tool('ideas', { cursor: all.cursor })).ideas, [c]);
    assert.deepEqual(ids((await s.tool('ideas', {})).ideas), [a.id, b.id, c.id]);
  });
});

test('the ideas cursor is stable when nothing new arrived', async () => {
  await withServer(async (s) => {
    await s.idea('An idea.');
    const first = await s.tool('ideas', {});
    const second = await s.tool('ideas', { cursor: first.cursor });
    assert.equal(second.cursor, first.cursor);
  });
});

test('a cursor the server did not issue is refused', async () => {
  await server().idea('An idea.');
  await server().refused('ideas', { cursor: 'not-a-cursor' });
});

test('the ideas tool result has the four documented keys', async () => {
  const r = await server().tool('ideas', {});
  assert.deepEqual(Object.keys(r).sort(), ['answeredQuestions', 'cursor', 'ideas', 'proposals']);
});

test('a question to the contributor appears in the contributor view, not in Needs you', async () => {
  const id = await postAsk(server(), { project: project(), to: 'contributor' });
  const c = await server().contributor();
  assert.deepEqual(
    c.questions.find((q: Json) => q.id === id),
    await server().item(id),
  );
  assert.equal((await server().item(id)).to, 'contributor');
  assert.equal(
    (await server().briefing()).needsYou.some((i: Json) => i.id === id),
    false,
  );
});

test('a question to the owner does not appear in the contributor view', async () => {
  const id = await postAsk(server(), { project: project() });
  assert.equal(
    (await server().contributor()).questions.some((q: Json) => q.id === id),
    false,
  );
});

test("the contributor's answer reaches the agent through ideas and wait", async () => {
  const id = await postAsk(server(), { project: project(), to: 'contributor', question: 'Snooze length?' });
  const answered = await server().act(id, 'answer', { choice: 'b', text: 'Ten minutes.' });
  const r = await server().tool('ideas', {});
  assert.deepEqual(
    r.answeredQuestions.find((q: Json) => q.id === id),
    { id, question: 'Snooze length?', answer: answered.answer },
  );
  const w = await server().tool('wait', { id, timeoutSeconds: 1 });
  assert.equal(w.done, true);
  assert.deepEqual(w.item.answer, answered.answer);
});

test('the contributor view lists ideas newest first with their status', async () => {
  await withServer(async (s) => {
    const a = await s.idea('Older idea.');
    const b = await s.idea('Newer idea.');
    const c = await s.contributor();
    assert.deepEqual(Object.keys(c).sort(), ['ideas', 'questions']);
    assert.deepEqual(c.ideas, [b, a]);
    const { ideaIds } = await postProposal(s);
    const after = await s.contributor();
    assert.equal(after.ideas[0].id, ideaIds[0]);
    assert.equal(after.ideas[0].status, 'in_proposal');
  });
});

test('contributor questions list open ones first, then the rest, oldest first within each', async () => {
  await withServer(async (s) => {
    const q = (n: number) => s.tool('ask', askArgs({ to: 'contributor', question: `Q${n}?` }));
    const q1 = (await q(1)).id;
    const q2 = (await q(2)).id;
    const q3 = (await q(3)).id;
    const q4 = (await q(4)).id;
    await postAsk(s, { question: 'For the owner?' });
    await s.act(q3, 'answer', { choice: 'a' });
    await s.act(q1, 'answer', { choice: 'a' });
    assert.deepEqual(ids((await s.contributor()).questions), [q2, q4, q1, q3]);
  });
});

test('answeredQuestions lists answered contributor asks newest first, at most 20', async () => {
  await withServer(async (s) => {
    // Asked and answered in the same order, so newest by creation and by answer agree.
    const asked: string[] = [];
    for (let n = 0; n < 21; n += 1) {
      const id = await postAsk(s, { to: 'contributor', question: `Q${n}?` });
      await s.act(id, 'answer', { text: `A${n}.` });
      asked.push(id);
    }
    await postAsk(s, { to: 'contributor', question: 'Still open?' });
    const owner = await postAsk(s, { question: 'Owner?' });
    await s.act(owner, 'answer', { choice: 'a' });
    const r = await s.tool('ideas', {});
    assert.deepEqual(ids(r.answeredQuestions), asked.slice(1).reverse());
    assert.deepEqual(Object.keys(r.answeredQuestions[0]).sort(), ['answer', 'id', 'question']);
  });
});

test('an unknown to is refused and stores nothing', async () => {
  const p = project();
  await server().refused('ask', askArgs({ project: p, to: 'everyone' }));
  assert.deepEqual(await server().itemsIn(p), []);
});
