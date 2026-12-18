// Golden fixtures: normalized live responses for one canonical scenario, compared with contract/fixtures/<name>.json.
// The app's tests decode the same files. UPDATE_FIXTURES=1 writes them instead of comparing.
import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { askArgs, type Json, proposeArgs, Server, tellArgs, updateArgs } from './harness.ts';

const DIR = path.resolve(import.meta.dirname, '../../../contract/fixtures');
const UPDATE = process.env.UPDATE_FIXTURES === '1';
const AGENT = 'agent=Claude%20Code';
const TIME = /\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z/g;
const FIXED_TIME = '2026-01-01T00:00:00.000Z';

function renumber(text: string, pattern: RegExp, prefix: string): string {
  const seen = new Map<string, string>();
  return text.replace(pattern, (id) => {
    let n = seen.get(id);
    if (!n) {
      n = `${prefix}${(seen.size + 1).toString(16).padStart(16, '0')}`;
      seen.set(id, n);
    }
    return n;
  });
}

/** Ids become itm_…1, itm_…2 and idea_…1, … in order of first appearance; times become one fixed time. */
function normalize(value: Json): Json {
  let text = JSON.stringify(value);
  text = renumber(text, /itm_[0-9a-f]{16}/g, 'itm_');
  text = renumber(text, /idea_[0-9a-f]{16}/g, 'idea_');
  text = text.replace(TIME, FIXED_TIME);
  return JSON.parse(text);
}

async function golden(name: string, value: Json): Promise<void> {
  const actual = normalize(value);
  const file = path.join(DIR, `${name}.json`);
  if (UPDATE) {
    await mkdir(DIR, { recursive: true });
    await writeFile(file, `${JSON.stringify(actual, null, 2)}\n`);
    return;
  }
  let expected: Json;
  try {
    expected = JSON.parse(await readFile(file, 'utf8'));
  } catch {
    assert.fail(`missing fixture ${path.relative(process.cwd(), file)}; run verbs/contract with UPDATE_FIXTURES=1`);
  }
  assert.deepEqual(actual, expected);
}

interface Scenario {
  answeredAsk: string;
  openAsk: string;
  tell: string;
  reversedTell: string;
  update: string;
  proposal: string;
  question: string;
}

async function post(s: Server, tool: string, args: Json): Promise<string> {
  return (await s.tool(tool, args, AGENT)).id;
}

async function build(s: Server): Promise<Scenario> {
  const answeredAsk = await post(s, 'ask', askArgs({ project: 'slot-booking', evidence: ['Survey: 60% use Google.'] }));
  await s.act(answeredAsk, 'answer', { choice: 'a', text: 'Go with Google.' });
  await s.act(answeredAsk, 'feedback', { mark: 'unclear' });
  const openAsk = await post(
    s,
    'ask',
    askArgs({
      project: 'payments',
      risk: 'high',
      question: 'Should refunds retry automatically?',
      dependsOn: [answeredAsk],
      unknowns: 'Provider retry limits.',
    }),
  );
  const tell = await post(s, 'tell', tellArgs({ project: 'slot-booking', rejected: ['Local time'] }));
  const reversedTell = await post(s, 'tell', tellArgs({ project: 'payments', decision: 'Round to cents.' }));
  await s.act(reversedTell, 'reverse', { text: 'Keep full precision.' });
  await post(s, 'update', updateArgs({ project: 'slot-booking', summary: 'Form ships.' }));
  await post(s, 'update', updateArgs({ project: 'payments', summary: 'Refund page done.' }));
  const update = await post(
    s,
    'update',
    updateArgs({ project: 'slot-booking', summary: 'Stuck on CalDAV.', link: 'https://example.com/pr/2' }),
  );
  const one = await s.idea('Remind people before their booking.');
  const two = await s.idea('Let people snooze reminders.');
  const proposal = await post(
    s,
    'propose',
    proposeArgs([one.id], {
      outOfScope: ['SMS.'],
      openDecisions: [{ question: 'Email or push?', options: ['Email', 'Push'], recommendation: 'Push.' }],
    }),
  );
  await s.act(proposal, 'review', { action: 'comment', version: 1, text: 'Add snooze.' });
  await post(
    s,
    'propose',
    proposeArgs([], {
      id: proposal,
      inScope: [
        { text: 'Remind an hour before.', ideaIds: [one.id] },
        { text: 'Snooze for ten minutes.', ideaIds: [two.id] },
        { text: 'Settings toggle.', ideaIds: [], addedByAgent: true },
      ],
    }),
  );
  const question = await post(s, 'ask', askArgs({ to: 'contributor', question: 'How long should snooze be?' }));
  await s.act(question, 'answer', { choice: 'b', text: 'Ten minutes.' });
  return { answeredAsk, openAsk, tell, reversedTell, update, proposal, question };
}

let server: Server | undefined;
let scenario: Scenario | undefined;

before(async () => {
  server = await Server.start();
});

after(async () => {
  await server?.close();
});

function ready(): { s: Server; sc: Scenario } {
  assert.ok(server && scenario, 'scenario not built');
  return { s: server, sc: scenario };
}

test('the canonical scenario builds', async () => {
  assert.ok(server);
  scenario = await build(server);
});

test('fixture briefing', async () => {
  const { s } = ready();
  await golden('briefing', await s.briefing());
});

test('fixture contributor', async () => {
  const { s } = ready();
  await golden('contributor', await s.contributor());
});

for (const [name, key] of [
  ['item-ask-answered', 'answeredAsk'],
  ['item-ask-open', 'openAsk'],
  ['item-ask-contributor', 'question'],
  ['item-tell', 'tell'],
  ['item-tell-reversed', 'reversedTell'],
  ['item-update', 'update'],
  ['item-proposal', 'proposal'],
] as const) {
  test(`fixture ${name}`, async () => {
    const { s, sc } = ready();
    await golden(name, await s.item(sc[key]));
  });
}

test('fixture tool-ideas', async () => {
  const { s } = ready();
  const r = await s.tool('ideas', {});
  // The cursor is opaque; only its type is part of the contract.
  assert.equal(typeof r.cursor, 'string');
  await golden('tool-ideas', { ...r, cursor: 'cursor' });
});

test('fixture tool-wait', async () => {
  const { s, sc } = ready();
  await golden('tool-wait', await s.tool('wait', { id: sc.answeredAsk, timeoutSeconds: 1 }));
});
