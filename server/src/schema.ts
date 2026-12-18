// The workspace's SQLite schema as numbered migrations. Each runs once, in order, in one transaction.

// Version 1 is the schema before versioning; its statements are idempotent so they also adopt older databases.
// seq orders rows by insertion; times alone cannot, since many rows share a millisecond.
const V1 = [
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

// Version 2: hosted authentication. Codes, tokens and keys are stored only as SHA-256 hex. Retry keys gain a scope,
// the agent key id when hosted and '' when local, which needs a new primary key and so a new table.
const V2 = [
  `CREATE TABLE people (
    seq INTEGER PRIMARY KEY,
    id TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL,
    role TEXT NOT NULL,
    created_at TEXT NOT NULL,
    revoked_at TEXT
  )`,
  `CREATE TABLE devices (
    seq INTEGER PRIMARY KEY,
    id TEXT NOT NULL UNIQUE,
    person_id TEXT NOT NULL,
    label TEXT NOT NULL,
    token_hash TEXT NOT NULL UNIQUE,
    signing_key TEXT NOT NULL,
    created_at TEXT NOT NULL,
    last_seen_at TEXT,
    revoked_at TEXT
  )`,
  'CREATE INDEX devices_person ON devices (person_id, seq)',
  `CREATE TABLE agent_keys (
    seq INTEGER PRIMARY KEY,
    id TEXT NOT NULL UNIQUE,
    person_id TEXT NOT NULL,
    label TEXT NOT NULL,
    key_hash TEXT NOT NULL UNIQUE,
    created_at TEXT NOT NULL,
    last_used_at TEXT,
    revoked_at TEXT
  )`,
  'CREATE INDEX agent_keys_person ON agent_keys (person_id, seq)',
  `CREATE TABLE invitations (
    seq INTEGER PRIMARY KEY,
    id TEXT NOT NULL UNIQUE,
    kind TEXT NOT NULL,
    role TEXT,
    person_id TEXT,
    code_hash TEXT NOT NULL UNIQUE,
    created_by TEXT NOT NULL,
    created_at TEXT NOT NULL,
    expires_at TEXT NOT NULL,
    used_at TEXT,
    voided_at TEXT
  )`,
  `CREATE TABLE setup_codes_used (
    code_hash TEXT PRIMARY KEY,
    used_at TEXT NOT NULL
  )`,
  `CREATE TABLE redeem_failures (
    seq INTEGER PRIMARY KEY,
    grp TEXT NOT NULL,
    at INTEGER NOT NULL
  )`,
  'CREATE INDEX redeem_failures_at ON redeem_failures (at)',
  'CREATE INDEX redeem_failures_grp ON redeem_failures (grp, at)',
  `CREATE TABLE challenges (
    nonce TEXT PRIMARY KEY,
    item_id TEXT NOT NULL,
    device_id TEXT NOT NULL,
    expires_at TEXT NOT NULL,
    used_at TEXT
  )`,
  'CREATE INDEX challenges_item ON challenges (item_id)',
  'ALTER TABLE ideas ADD COLUMN author_id TEXT',
  `CREATE TABLE retries_scoped (
    scope TEXT NOT NULL,
    tool TEXT NOT NULL,
    key TEXT NOT NULL,
    result TEXT NOT NULL,
    PRIMARY KEY (scope, tool, key)
  )`,
  "INSERT INTO retries_scoped (scope, tool, key, result) SELECT '', tool, key, result FROM retries",
  'DROP TABLE retries',
  'ALTER TABLE retries_scoped RENAME TO retries',
];

// Version 3: the device an invitation or agent key was created on, so revoking that device voids or revokes them.
// Rows created before this version keep null.
const V3 = [
  'ALTER TABLE invitations ADD COLUMN created_by_device TEXT',
  'CREATE INDEX invitations_device ON invitations (created_by_device)',
  'ALTER TABLE agent_keys ADD COLUMN created_by_device TEXT',
  'CREATE INDEX agent_keys_device ON agent_keys (created_by_device)',
];

const MIGRATIONS = [V1, V2, V3];

/** Brings the database up to the newest version. */
export function migrate(storage: DurableObjectStorage): void {
  const sql = storage.sql;
  sql.exec('CREATE TABLE IF NOT EXISTS schema_version (version INTEGER NOT NULL)');
  const row = sql.exec('SELECT MAX(version) AS v FROM schema_version').one();
  const current = row.v === null ? 0 : Number(row.v);
  for (const [i, statements] of MIGRATIONS.entries()) {
    if (i + 1 <= current) continue;
    storage.transactionSync(() => {
      for (const statement of statements) sql.exec(statement);
      sql.exec('INSERT INTO schema_version (version) VALUES (?)', i + 1);
    });
  }
}
