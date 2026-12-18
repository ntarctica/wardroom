// Reads and checks tool arguments into item fields, by the limits in docs/api.md.
import type { Db, Risk } from './db.ts';
import type { JsonObject } from './json.ts';
import {
  check,
  Invalid,
  integer,
  list,
  object,
  oneOf,
  optionalBoolean,
  optionalText,
  optionalUrl,
  text,
  textList,
} from './validate.ts';

export const RISKS = ['low', 'high'] as const;
export const RECIPIENTS = ['owner', 'contributor'] as const;
export const SIZES = ['small', 'large'] as const;
const OPTION_IDS = ['a', 'b', 'c', 'd'];
const UNLIMITED = Number.MAX_SAFE_INTEGER;

export interface NewItem {
  project: string;
  risk: Risk;
  state: string;
  body: JsonObject;
}

export interface NewProposal {
  body: JsonObject;
  ideaIds: string[];
}

function project(args: JsonObject): string {
  return text(args.project, 'project', 60);
}

function id(value: unknown, field: string): string {
  if (typeof value !== 'string') throw new Invalid(`\`${field}\` must be an id string`);
  return value.trim();
}

function requireExisting(field: string, ids: string[], existing: Set<string>, what: string): void {
  const missing = [...new Set(ids)].filter((i) => !existing.has(i));
  check(missing.length === 0, `\`${field}\` names ${what} that do not exist: ${missing.join(', ')}`);
}

function option(entry: unknown, field: string): JsonObject {
  const o = object(entry, field);
  return { label: text(o.label, `${field}.label`, 120), consequence: text(o.consequence, `${field}.consequence`, 300) };
}

export function readAsk(db: Db, args: JsonObject): NewItem {
  const proj = project(args);
  const risk = oneOf(args.risk, 'risk', RISKS);
  const to = oneOf(args.to, 'to', RECIPIENTS, 'owner');
  const question = text(args.question, 'question', 300);
  const context = text(args.context, 'context', 1000);
  const options = list(args.options, 'options', 2, 4, option).map((o, i) => ({ id: OPTION_IDS[i], ...o }));
  const rec = object(args.recommendation, 'recommendation');
  const recommendation = {
    option: oneOf(rec.option, 'recommendation.option', OPTION_IDS.slice(0, options.length)),
    reason: text(rec.reason, 'recommendation.reason', 500),
  };
  const evidence = textList(args.evidence, 'evidence', 10, 500);
  const dependsOn = list(args.dependsOn, 'dependsOn', 0, 10, id);
  const unknowns = optionalText(args.unknowns, 'unknowns', 1000);
  const ifUnanswered = text(args.ifUnanswered, 'ifUnanswered', 500);
  requireExisting('dependsOn', dependsOn, db.existingItems(dependsOn), 'items');
  const body = { to, question, context, options, recommendation, evidence, dependsOn, unknowns, ifUnanswered };
  return { project: proj, risk, state: 'open', body: { ...body, answer: null } };
}

export function readTell(args: JsonObject): NewItem {
  const proj = project(args);
  const risk = oneOf(args.risk, 'risk', RISKS, 'low');
  check(risk === 'low', '`risk` "high" is refused: a high-risk decision must be asked with the `ask` tool');
  const decision = text(args.decision, 'decision', 300);
  const rejected = textList(args.rejected, 'rejected', 4, 300);
  const reason = text(args.reason, 'reason', 500);
  return { project: proj, risk, state: 'active', body: { decision, rejected, reason, reversal: null } };
}

export function readUpdate(args: JsonObject): NewItem {
  const proj = project(args);
  const summary = text(args.summary, 'summary', 500);
  const link = optionalUrl(args.link, 'link', 500);
  return { project: proj, risk: 'low', state: 'posted', body: { summary, link } };
}

function scopeEntry(entry: unknown, field: string): { text: string; ideaIds: string[]; addedByAgent: boolean } {
  const o = object(entry, field);
  const t = text(o.text, `${field}.text`, 300);
  const ideaIds = list(o.ideaIds, `${field}.ideaIds`, 0, UNLIMITED, id);
  const addedByAgent = optionalBoolean(o.addedByAgent, `${field}.addedByAgent`, false);
  check(ideaIds.length > 0 || addedByAgent, `\`${field}\` cites no ideas, so it must set \`addedByAgent\` to true`);
  return { text: t, ideaIds, addedByAgent };
}

function openDecision(entry: unknown, field: string): JsonObject {
  const o = object(entry, field);
  return {
    question: text(o.question, `${field}.question`, 300),
    options: list(o.options, `${field}.options`, 2, 4, (v, f) => text(v, f, 200)),
    recommendation: text(o.recommendation, `${field}.recommendation`, 500),
  };
}

/** The proposal fields of `propose`, without `version` and `reviews`, which belong to the stored item. */
export function readProposal(db: Db, args: JsonObject): NewProposal {
  const title = text(args.title, 'title', 120);
  const size = oneOf(args.size, 'size', SIZES);
  const problem = text(args.problem, 'problem', 1000);
  const inScope = list(args.inScope, 'inScope', 1, 20, scopeEntry);
  const outOfScope = textList(args.outOfScope, 'outOfScope', 20, 300);
  const design = text(args.design, 'design', 3000);
  const openDecisions = list(args.openDecisions, 'openDecisions', 0, 10, openDecision);
  const done = text(args.done, 'done', 1000);
  const ideaIds = [...new Set(inScope.flatMap((e) => e.ideaIds))];
  requireExisting('inScope.ideaIds', ideaIds, db.existingIdeas(ideaIds), 'ideas');
  return { body: { title, size, problem, inScope, outOfScope, design, openDecisions, done }, ideaIds };
}

export function readRetryKey(args: JsonObject): string | undefined {
  if (args.retryKey === undefined || args.retryKey === null) return undefined;
  check(typeof args.retryKey === 'string', '`retryKey` must be a string');
  const key = args.retryKey as string;
  check(key.length >= 1 && key.length <= 100, '`retryKey` must be 1 to 100 characters');
  return key;
}

export function readWait(args: JsonObject): { id: string; timeoutSeconds: number } {
  return { id: id(args.id, 'id'), timeoutSeconds: integer(args.timeoutSeconds, 'timeoutSeconds', 1, 240, 50) };
}
