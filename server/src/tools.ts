// What agents see: the MCP instructions and each tool's description and input schema.

export const INSTRUCTIONS = `Wardroom is where you, a coding agent, talk to the people you work for while they are away from the screen. They read and answer from the Wardroom app on their phone or Mac.

- ask: only when a person must decide: the choice is theirs to make, is hard to undo, or is high risk. Give 2 to 4 options with consequences, your recommendation, and what you will do if nobody answers. Then call wait with the returned id.
- tell: a decision you made on your own, so the owner can read it later and reverse it. Only low-risk decisions; a high-risk one must be an ask.
- update: something finished, changed, or got stuck. Include a link to a pull request or page when there is one.
- ideas: read what the contributor has suggested since your last cursor, the state of every proposal, and answered contributor questions. Keep the returned cursor and pass it next time.
- propose: turn ideas into a proposal the owners review. To revise after review comments, call propose again with the proposal's id.
- wait: block until an ask is answered or a proposal is reviewed. Pass timeoutSeconds up to 240 in Claude Code; in Codex leave it out (the default, 50, stays under Codex's 60-second tool timeout). On done: false, call wait again.

Pass a retryKey (any unique string, for example a UUID) with ask, tell, update and propose. If a call times out or fails and you repeat it with the same retryKey, Wardroom returns the first result instead of posting twice.

Text fields are trimmed and have length limits, given in each tool's schema. A refused call returns isError with the reason and stores nothing; fix the arguments and call again.`;

type Schema = Record<string, unknown>;

const str = (description: string, maxLength: number, minLength = 1): Schema => ({
  type: 'string',
  minLength,
  maxLength,
  description,
});

const strings = (description: string, maxItems: number, maxLength: number): Schema => ({
  type: 'array',
  maxItems,
  items: { type: 'string', minLength: 1, maxLength },
  description,
});

const PROJECT = str(
  'Short name of the project or repository the item is about, such as "payments-api". 1 to 60 characters.',
  60,
);
const RETRY_KEY = str(
  'A unique string for this call, such as a UUID. Repeating the call with the same retryKey returns the first result and posts nothing. 1 to 100 characters.',
  100,
);

function tool(name: string, description: string, properties: Record<string, Schema>, required: string[]) {
  return { name, description, inputSchema: { type: 'object', properties, required } };
}

const ask = tool(
  'ask',
  'Ask a person to decide something. Use only when a person must decide: their call to make, hard to undo, or high risk. Returns {id, state: "open"}; then call wait with the id to get the answer.',
  {
    project: PROJECT,
    risk: { type: 'string', enum: ['low', 'high'], description: 'high when a wrong choice is costly or hard to undo.' },
    to: {
      type: 'string',
      enum: ['owner', 'contributor'],
      default: 'owner',
      description: 'Who decides: the owner (default) or the contributor who suggested the ideas.',
    },
    question: str('The question, answerable by choosing an option. At most 300 characters.', 300),
    context: str('What the person needs to know to decide. At most 1000 characters.', 1000),
    options: {
      type: 'array',
      minItems: 2,
      maxItems: 4,
      description: '2 to 4 options. They get the ids "a", "b", "c", "d" in this order.',
      items: {
        type: 'object',
        properties: {
          label: str('The option, at most 120 characters.', 120),
          consequence: str('What happens if it is chosen, at most 300 characters.', 300),
        },
        required: ['label', 'consequence'],
      },
    },
    recommendation: {
      type: 'object',
      description: 'The option you recommend and why.',
      properties: {
        option: { type: 'string', enum: ['a', 'b', 'c', 'd'], description: 'The id of one of the options.' },
        reason: str('Why, at most 500 characters.', 500),
      },
      required: ['option', 'reason'],
    },
    evidence: strings(
      'Facts behind the question, such as log lines or numbers. At most 10, each 500 characters.',
      10,
      500,
    ),
    dependsOn: {
      type: 'array',
      maxItems: 10,
      items: { type: 'string', pattern: '^itm_[0-9a-f]{16}$' },
      description: 'Ids of earlier Wardroom items this question builds on. At most 10; each must exist.',
    },
    unknowns: str('What you do not know that could change the answer. At most 1000 characters.', 1000, 0),
    ifUnanswered: str('What you will do if nobody answers. At most 500 characters.', 500),
    retryKey: RETRY_KEY,
  },
  ['project', 'risk', 'question', 'context', 'options', 'recommendation', 'ifUnanswered'],
);

const tell = tool(
  'tell',
  'Record a low-risk decision you made on your own, so the owner can read it and reverse it. A high-risk decision is refused: use ask. Returns {id, state: "active"}.',
  {
    project: PROJECT,
    decision: str('What you decided, at most 300 characters.', 300),
    rejected: strings('Alternatives you did not take. At most 4, each 300 characters.', 4, 300),
    reason: str('Why, at most 500 characters.', 500),
    risk: { type: 'string', enum: ['low'], default: 'low', description: 'Always low; "high" is refused.' },
    retryKey: RETRY_KEY,
  },
  ['project', 'decision', 'reason'],
);

const update = tool(
  'update',
  'Report that something finished, changed or got stuck. Returns {id, state: "posted"}.',
  {
    project: PROJECT,
    summary: str('What happened, at most 500 characters.', 500),
    link: { type: 'string', maxLength: 500, description: 'An http or https URL, such as a pull request. At most 500.' },
    retryKey: RETRY_KEY,
  },
  ['project', 'summary'],
);

const scopeItem = {
  type: 'object',
  properties: {
    text: str('One piece of work, at most 300 characters.', 300),
    ideaIds: {
      type: 'array',
      items: { type: 'string', pattern: '^idea_[0-9a-f]{16}$' },
      description: 'Ids of the ideas (from the ideas tool) this piece comes from. Each must exist.',
    },
    addedByAgent: {
      type: 'boolean',
      default: false,
      description: 'true when you added this piece yourself. Required to be true when ideaIds is empty.',
    },
  },
  required: ['text', 'ideaIds'],
};

const propose = tool(
  'propose',
  'Turn contributor ideas into a proposal for the owners to review. Without id, posts a new proposal at version 1. With the id of a pending or changes_requested proposal, posts its next version: all fields are replaced and the state returns to pending. Returns {id, version, state}; call wait with the id for the review.',
  {
    id: {
      type: 'string',
      pattern: '^itm_[0-9a-f]{16}$',
      description: 'To revise: the id of your earlier proposal. Refused when it is approved or declined.',
    },
    title: str('At most 120 characters.', 120),
    size: { type: 'string', enum: ['small', 'large'] },
    problem: str('The problem the ideas point at, at most 1000 characters.', 1000),
    inScope: { type: 'array', minItems: 1, maxItems: 20, items: scopeItem, description: '1 to 20 pieces of work.' },
    outOfScope: strings('What this proposal leaves out. At most 20, each 300 characters.', 20, 300),
    design: str('How it would be built, at most 3000 characters.', 3000),
    openDecisions: {
      type: 'array',
      maxItems: 10,
      description: 'Questions the owners should settle while reviewing. At most 10.',
      items: {
        type: 'object',
        properties: {
          question: str('At most 300 characters.', 300),
          options: { type: 'array', minItems: 2, maxItems: 4, items: str('At most 200 characters.', 200) },
          recommendation: str('At most 500 characters.', 500),
        },
        required: ['question', 'options', 'recommendation'],
      },
    },
    done: str('How to tell the work is finished, at most 1000 characters.', 1000),
    retryKey: RETRY_KEY,
  },
  ['title', 'size', 'problem', 'inScope', 'design', 'done'],
);

const ideas = tool(
  'ideas',
  'Read new contributor ideas, every proposal with its last review, and the 20 newest answered contributor questions. Without cursor, returns all ideas; with the cursor from the previous call, only ideas added since. Always keep the returned cursor.',
  { cursor: { type: 'string', description: 'The cursor returned by your previous ideas call.' } },
  [],
);

const wait = tool(
  'wait',
  'Wait until an ask is answered or a proposal is reviewed. Returns {id, kind, state, done, item} as soon as done is true, or after timeoutSeconds with done: false; then call wait again.',
  {
    id: { type: 'string', pattern: '^itm_[0-9a-f]{16}$', description: 'The id of an ask or a proposal.' },
    timeoutSeconds: {
      type: 'integer',
      minimum: 1,
      maximum: 240,
      default: 50,
      description:
        'How long to wait, 1 to 240. Up to 240 in Claude Code; leave out in Codex, whose tool timeout is 60.',
    },
  },
  ['id'],
);

export const TOOLS = [ask, tell, update, propose, ideas, wait];
