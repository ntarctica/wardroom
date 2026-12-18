// Done-when 10: data survives a server restart.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { type Json, postAsk, postProposal, postTell, postUpdate, updateArgs, withServer } from './harness.ts';

test('items, ideas, answers, reviews and feedback survive a restart', async () => {
  await withServer(async (s) => {
    const ask = await postAsk(s, { to: 'contributor' });
    await s.act(ask, 'answer', { choice: 'a', text: 'Yes.' });
    const open = await postAsk(s, { risk: 'high' });
    const tell = await postTell(s);
    await s.act(tell, 'reverse', { text: 'No.' });
    const update = await postUpdate(s, { link: 'https://example.com/' });
    await s.act(update, 'feedback', { mark: 'opened_code' });
    const { id: proposal } = await postProposal(s);
    await s.act(proposal, 'review', { action: 'comment', version: 1, text: 'More.' });
    const ids = [ask, open, tell, update, proposal];
    const before: Json[] = await Promise.all(ids.map((id) => s.item(id)));
    const briefing = await s.briefing();
    const contributor = await s.contributor();

    await s.restart();

    assert.deepEqual(await Promise.all(ids.map((id) => s.item(id))), before);
    const after = await s.briefing();
    assert.deepEqual({ ...after, generatedAt: '' }, { ...briefing, generatedAt: '' });
    assert.deepEqual(await s.contributor(), contributor);
  });
});

test('an ideas cursor issued before a restart still marks the same position', async () => {
  await withServer(async (s) => {
    await s.idea('Before.');
    const { cursor } = await s.tool('ideas', {});
    await s.restart();
    assert.deepEqual((await s.tool('ideas', { cursor })).ideas, []);
    const later = await s.idea('After.');
    assert.deepEqual((await s.tool('ideas', { cursor })).ideas, [later]);
  });
});

test('a retryKey used before a restart still returns the first result', async () => {
  // docs/api.md is ambiguous here: it sets no expiry for retry keys, so they are read as kept across restarts.
  await withServer(async (s) => {
    const first = await s.tool('update', { ...updateArgs({ project: 'retry' }), retryKey: 'k1' });
    await s.restart();
    assert.deepEqual(await s.tool('update', { ...updateArgs({ project: 'retry' }), retryKey: 'k1' }), first);
    assert.equal((await s.itemsIn('retry')).length, 1);
  });
});

test('new items after a restart get new ids', async () => {
  await withServer(async (s) => {
    const a = await postUpdate(s);
    await s.restart();
    const b = await postUpdate(s);
    assert.notEqual(a, b);
    assert.equal((await s.itemsIn('slot-booking')).length, 2);
  });
});
