// Done-when 4: updates appear under What changed, grouped by project.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  assertFlat,
  ID,
  type Json,
  postUpdate,
  project,
  TIME,
  updateArgs,
  useServer,
  withServer,
  x,
} from './harness.ts';

const server = useServer();

function groups(b: Json): [string, string[]][] {
  return b.whatChanged.map((g: Json) => [g.project, g.items.map((i: Json) => i.id)]);
}

test('update returns a new item id in state posted', async () => {
  const r = await server().tool('update', updateArgs({ project: project() }));
  assert.match(r.id, ID);
  assert.deepEqual(r, { id: r.id, state: 'posted' });
});

test('an update item has the update fields with a null link by default', async () => {
  const p = project();
  const id = await postUpdate(server(), { project: p });
  const item = await server().item(id);
  assertFlat(item, 'update');
  assert.equal(item.project, p);
  assert.equal(item.risk, 'low');
  assert.equal(item.state, 'posted');
  assert.equal(item.summary, 'Booking form ships.');
  assert.equal(item.link, null);
  assert.match(item.updatedAt, TIME);
});

test('an update stores http and https links', async () => {
  const a = await postUpdate(server(), { project: project(), link: 'https://github.com/example/app/pull/1' });
  assert.equal((await server().item(a)).link, 'https://github.com/example/app/pull/1');
  const b = await postUpdate(server(), { project: project(), link: 'http://localhost:3000/' });
  assert.equal((await server().item(b)).link, 'http://localhost:3000/');
});

test('a link that is not an http or https URL is refused and stores nothing', async () => {
  const p = project();
  await server().refused('update', updateArgs({ project: p, link: 'ftp://example.com/file' }));
  await server().refused('update', updateArgs({ project: p, link: 'javascript:alert(1)' }));
  await server().refused('update', updateArgs({ project: p, link: 'not a url' }));
  assert.deepEqual(await server().itemsIn(p), []);
});

test('a link of 500 characters passes and 501 is refused', async () => {
  const base = 'https://example.com/';
  await postUpdate(server(), { project: project(), link: base + x(500 - base.length) });
  const p = project();
  await server().refused('update', updateArgs({ project: p, link: base + x(501 - base.length) }));
  assert.deepEqual(await server().itemsIn(p), []);
});

test('summary of 500 passes and 501 is refused', async () => {
  await postUpdate(server(), { project: project(), summary: x(500) });
  const p = project();
  await server().refused('update', updateArgs({ project: p, summary: x(501) }));
  assert.deepEqual(await server().itemsIn(p), []);
});

test('an update appears only under What changed', async () => {
  const p = project();
  const id = await postUpdate(server(), { project: p });
  const b = await server().briefing();
  const group = b.whatChanged.find((g: Json) => g.project === p);
  assert.deepEqual(group, { project: p, items: [await server().item(id)] });
  assert.equal(
    b.needsYou.some((i: Json) => i.id === id),
    false,
  );
  assert.equal(
    b.decidedWithoutYou.some((i: Json) => i.id === id),
    false,
  );
});

test('the briefing has the four documented keys and a generatedAt time', async () => {
  const b = await server().briefing();
  assert.deepEqual(Object.keys(b).sort(), ['decidedWithoutYou', 'generatedAt', 'needsYou', 'whatChanged']);
  assert.match(b.generatedAt, TIME);
});

test('What changed groups by project, groups by newest update, items newest first', async () => {
  await withServer(async (s) => {
    const a1 = await postUpdate(s, { project: 'alpha' });
    const b1 = await postUpdate(s, { project: 'beta' });
    const a2 = await postUpdate(s, { project: 'alpha' });
    assert.deepEqual(groups(await s.briefing()), [
      ['alpha', [a2, a1]],
      ['beta', [b1]],
    ]);
    const b2 = await postUpdate(s, { project: 'beta' });
    assert.deepEqual(groups(await s.briefing()), [
      ['beta', [b2, b1]],
      ['alpha', [a2, a1]],
    ]);
  });
});

test('What changed holds at most 50 updates in all, dropping the oldest', async () => {
  await withServer(async (s) => {
    const ids: string[] = [];
    for (let n = 0; n < 51; n += 1) ids.push(await postUpdate(s, { project: n % 2 === 0 ? 'even' : 'odd' }));
    const b = await s.briefing();
    const shown = b.whatChanged.flatMap((g: Json) => g.items.map((i: Json) => i.id));
    assert.equal(shown.length, 50);
    assert.equal(shown.includes(ids[0]), false);
    assert.deepEqual(groups(b), [
      ['even', ids.filter((_, n) => n % 2 === 0 && n > 0).reverse()],
      ['odd', ids.filter((_, n) => n % 2 === 1).reverse()],
    ]);
  });
});
