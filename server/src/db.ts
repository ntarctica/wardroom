import type { JsonObject } from './json.ts';

export type Kind = 'ask' | 'tell' | 'update' | 'proposal';
export type Risk = 'low' | 'high';

/** One item as stored: common fields in columns, the kind's own fields in `body`. */
export interface ItemRecord {
  id: string;
  kind: Kind;
  project: string;
  agent: string;
  risk: Risk;
  state: string;
  createdAt: string;
  updatedAt: string;
  feedback: string[];
  body: JsonObject;
}

export interface IdeaRecord {
  seq: number;
  id: string;
  text: string;
  createdAt: string;
  /** 2 when a citing proposal is approved, 1 when one is not declined, else 0. */
  rank: number;
}

// seq orders rows by insertion; times alone cannot, since many rows share a millisecond.
const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS items (
    seq INTEGER PRIMARY KEY,
    id TEXT NOT NULL UNIQUE,
    kind TEXT NOT NULL,
    project TEXT NOT NULL,
    agent TEXT NOT NULL,
    risk TEXT NOT NULL,
    state TEXT NOT NULL,
    body TEXT NOT NULL,
    feedback TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  )`,
  'CREATE INDEX IF NOT EXISTS items_kind ON items (kind, seq)',
  `CREATE TABLE IF NOT EXISTS ideas (
    seq INTEGER PRIMARY KEY,
    id TEXT NOT NULL UNIQUE,
    text TEXT NOT NULL,
    created_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS proposal_ideas (
    proposal_id TEXT NOT NULL,
    idea_id TEXT NOT NULL,
    PRIMARY KEY (proposal_id, idea_id)
  )`,
  'CREATE INDEX IF NOT EXISTS proposal_ideas_idea ON proposal_ideas (idea_id)',
  `CREATE TABLE IF NOT EXISTS retries (
    tool TEXT NOT NULL,
    key TEXT NOT NULL,
    result TEXT NOT NULL,
    PRIMARY KEY (tool, key)
  )`,
];

type Row = Record<string, SqlStorageValue>;

function toItem(row: Row): ItemRecord {
  return {
    id: String(row.id),
    kind: row.kind as Kind,
    project: String(row.project),
    agent: String(row.agent),
    risk: row.risk as Risk,
    state: String(row.state),
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
    feedback: JSON.parse(String(row.feedback)),
    body: JSON.parse(String(row.body)),
  };
}

const IDEA_SELECT = `SELECT i.seq, i.id, i.text, i.created_at, COALESCE((
    SELECT MAX(CASE WHEN p.state = 'approved' THEN 2 WHEN p.state != 'declined' THEN 1 ELSE 0 END)
    FROM proposal_ideas pi JOIN items p ON p.id = pi.proposal_id
    WHERE pi.idea_id = i.id
  ), 0) AS rank
  FROM ideas i`;

function toIdea(row: Row): IdeaRecord {
  return {
    seq: Number(row.seq),
    id: String(row.id),
    text: String(row.text),
    createdAt: String(row.created_at),
    rank: Number(row.rank),
  };
}

export class Db {
  #storage: DurableObjectStorage;
  #sql: SqlStorage;

  constructor(storage: DurableObjectStorage) {
    this.#storage = storage;
    this.#sql = storage.sql;
    for (const statement of SCHEMA) this.#sql.exec(statement);
  }

  transaction<T>(fn: () => T): T {
    return this.#storage.transactionSync(fn);
  }

  item(id: string): ItemRecord | undefined {
    const rows = this.#sql.exec('SELECT * FROM items WHERE id = ?', id).toArray();
    return rows[0] ? toItem(rows[0]) : undefined;
  }

  /** Items matching a WHERE clause, ordered by `order` (a clause over the items columns). */
  items(where: string, order: string, ...bindings: SqlStorageValue[]): ItemRecord[] {
    return this.#sql
      .exec(`SELECT * FROM items WHERE ${where} ORDER BY ${order}`, ...bindings)
      .toArray()
      .map(toItem);
  }

  insertItem(r: ItemRecord): void {
    this.#sql.exec(
      `INSERT INTO items (id, kind, project, agent, risk, state, body, feedback, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      r.id,
      r.kind,
      r.project,
      r.agent,
      r.risk,
      r.state,
      JSON.stringify(r.body),
      JSON.stringify(r.feedback),
      r.createdAt,
      r.updatedAt,
    );
  }

  /** Writes back the fields an action can change. */
  saveItem(r: ItemRecord): void {
    this.#sql.exec(
      'UPDATE items SET state = ?, body = ?, feedback = ?, updated_at = ? WHERE id = ?',
      r.state,
      JSON.stringify(r.body),
      JSON.stringify(r.feedback),
      r.updatedAt,
      r.id,
    );
  }

  /** The ids among `ids` that are items. */
  existingItems(ids: string[]): Set<string> {
    return this.#existing('items', ids);
  }

  existingIdeas(ids: string[]): Set<string> {
    return this.#existing('ideas', ids);
  }

  #existing(table: 'items' | 'ideas', ids: string[]): Set<string> {
    const unique = [...new Set(ids)];
    if (unique.length === 0) return new Set();
    const marks = unique.map(() => '?').join(', ');
    const rows = this.#sql.exec(`SELECT id FROM ${table} WHERE id IN (${marks})`, ...unique).toArray();
    return new Set(rows.map((r) => String(r.id)));
  }

  setProposalIdeas(proposalId: string, ideaIds: string[]): void {
    this.#sql.exec('DELETE FROM proposal_ideas WHERE proposal_id = ?', proposalId);
    for (const ideaId of new Set(ideaIds)) {
      this.#sql.exec('INSERT INTO proposal_ideas (proposal_id, idea_id) VALUES (?, ?)', proposalId, ideaId);
    }
  }

  insertIdea(id: string, text: string, createdAt: string): void {
    this.#sql.exec('INSERT INTO ideas (id, text, created_at) VALUES (?, ?, ?)', id, text, createdAt);
  }

  idea(id: string): IdeaRecord | undefined {
    const rows = this.#sql.exec(`${IDEA_SELECT} WHERE i.id = ?`, id).toArray();
    return rows[0] ? toIdea(rows[0]) : undefined;
  }

  /** Ideas with seq above `afterSeq`, oldest first, or newest first when `newestFirst`. */
  ideas(afterSeq: number, newestFirst = false): IdeaRecord[] {
    const order = newestFirst ? 'DESC' : 'ASC';
    return this.#sql.exec(`${IDEA_SELECT} WHERE i.seq > ? ORDER BY i.seq ${order}`, afterSeq).toArray().map(toIdea);
  }

  lastIdeaSeq(): number {
    return Number(this.#sql.exec('SELECT COALESCE(MAX(seq), 0) AS n FROM ideas').one().n);
  }

  retry(tool: string, key: string): JsonObject | undefined {
    const rows = this.#sql.exec('SELECT result FROM retries WHERE tool = ? AND key = ?', tool, key).toArray();
    return rows[0] ? JSON.parse(String(rows[0].result)) : undefined;
  }

  saveRetry(tool: string, key: string, result: JsonObject): void {
    this.#sql.exec('INSERT INTO retries (tool, key, result) VALUES (?, ?, ?)', tool, key, JSON.stringify(result));
  }
}

/** The item as the API shows it: common fields, then the kind's own fields. */
export function itemJson(r: ItemRecord): JsonObject {
  return {
    id: r.id,
    kind: r.kind,
    project: r.project,
    agent: r.agent,
    risk: r.risk,
    state: r.state,
    createdAt: r.createdAt,
    updatedAt: r.updatedAt,
    feedback: r.feedback,
    ...r.body,
  };
}
