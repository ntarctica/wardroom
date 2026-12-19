# Wardroom API

Version 1. Two surfaces on one server:

- `POST /mcp`: Model Context Protocol for agents (Streamable HTTP, JSON responses only).
- `/api/v1/*`: JSON for the Wardroom app.

The server runs in one of two modes, set by the `WARDROOM_MODE` variable:

- `hosted` (the default, and any value other than `local`): every request needs a credential. See [Authentication](#authentication).
- `local`: no credentials. The server is meant to run on `localhost` only, and refuses requests that could come from a web page.

In local mode these checks apply to `/mcp` and `/api/v1/*` alike, before anything else, with the REST error body:

- A `Host` header other than `localhost`, `127.0.0.1` or `[::1]`, with any port, is 403 `forbidden_host`.
- An `Origin` header that is present and not `http://localhost`, `http://127.0.0.1` or `http://[::1]`, with any port, is 403 `forbidden_origin`.
- A `POST` whose `Content-Type` is not `application/json` (parameters such as `charset` allowed) is 415 `unsupported_media_type`.

In local mode the endpoints listed under Authentication answer 404 `not_found`, an `Authorization` header is ignored, and answers need no signature.

## Conventions

- JSON keys are camelCase. Times are ISO 8601 UTC with milliseconds, such as `2026-12-18T15:04:05.123Z`.
- Item ids start with `itm_`, idea ids with `idea_`, person ids with `per_`, device ids with `dev_`, agent key ids with `key_` and invitation ids with `inv_`, followed by 16 lowercase hex characters.
- Fields with no default listed are required. Text fields are trimmed. A field over its limit, an empty required field or an unknown enum value is a validation error. Unknown request keys are ignored.
- REST errors: status 400 (`invalid`, with `message` naming the field), 404 (`not_found`), 409 (see each endpoint), 405 (`method_not_allowed`), the checks above, and in hosted mode 401 (`unauthorized`), 403 (`forbidden_role`, `invalid_code`, `setup_unavailable`, `signature_required`, `invalid_signature`) and 429 (`rate_limited`). Body: `{"error": {"code": "...", "message": "..."}}`.
- REST checks run in this order, and the first failure is returned: the mode's checks (local: Host, Origin, Content-Type; hosted: see [Order of checks](#order-of-checks)); an unknown path (404) or method (405); the route's role (403 `forbidden_role`, hosted only); a body that is not a JSON object (400 `invalid`); a missing item (404); the item's role (403 `forbidden_role`, hosted only); the wrong kind (409 `wrong_kind`); the wrong state (409); a stale version (409 `stale_version`); field validation (400 `invalid`); the answer signature (hosted only).
- Lists are newest first unless stated.

## Items

Every item has these fields:

| Field | Type | Notes |
|---|---|---|
| `id` | string | |
| `kind` | `ask` \| `tell` \| `update` \| `proposal` | |
| `project` | string | 1 to 60 characters. For proposals, `"ideas"`. |
| `agent` | string | Who posted it. Hosted: the posting agent key's label. Local: the MCP URL's `agent` query parameter, trimmed; `"Agent"` when absent, empty or over 60 characters. |
| `risk` | `low` \| `high` | Updates and proposals are `low`. |
| `state` | string | See each kind. |
| `createdAt`, `updatedAt` | string | |
| `feedback` | string[] | Marks, in the order first added, each at most once. |

Items are flat: the fields of the item's own kind sit beside the common fields, and fields of other kinds are absent. Every field listed for the kind is always present; only fields typed `| null` can be null. Example:

```json
{
  "id": "itm_0123456789abcdef",
  "kind": "ask",
  "project": "example-app",
  "agent": "Claude Code",
  "risk": "high",
  "state": "answered",
  "createdAt": "2026-12-18T15:04:05.123Z",
  "updatedAt": "2026-12-18T15:09:41.002Z",
  "feedback": ["unclear"],
  "to": "owner",
  "question": "Should refunds retry automatically?",
  "context": "A refund stays pending when the provider fails.",
  "options": [
    { "id": "a", "label": "Retry automatically", "consequence": "Clients are paid without staff acting." },
    { "id": "b", "label": "Leave it to staff", "consequence": "Refunds wait for a person." }
  ],
  "recommendation": { "option": "a", "reason": "Staff already approved the refund." },
  "evidence": [],
  "dependsOn": [],
  "unknowns": "",
  "ifUnanswered": "The refund stays pending.",
  "answer": { "choice": "a", "text": "", "at": "2026-12-18T15:09:41.002Z" }
}
```

### `ask`

A question for a person. States: `open`, `answered`.

| Field | Type | Limit |
|---|---|---|
| `to` | `owner` \| `contributor` | Default `owner`. |
| `question` | string | 300 |
| `context` | string | 1000 |
| `options` | `{id, label, consequence}[]` | 2 to 4. Ids are assigned `a`, `b`, `c`, `d` in order. `label` 120, `consequence` 300. |
| `recommendation` | `{option, reason}` | `option` is an option id; `reason` 500. |
| `evidence` | string[] | At most 10, each 500. Default `[]`. |
| `dependsOn` | string[] | Item ids, at most 10. Each must exist. Default `[]`. |
| `unknowns` | string | 1000. Default `""`. |
| `ifUnanswered` | string | 500, required. |
| `answer` | `{choice, text, at}` \| null | `choice` is an option id or null; `text` is a string, possibly empty. |

### `tell`

A decision an agent made alone. Always `low` risk. States: `active`, `reversed`.

| Field | Type | Limit |
|---|---|---|
| `decision` | string | 300 |
| `rejected` | string[] | Options it did not take. At most 4, each 300. Default `[]`. |
| `reason` | string | 500 |
| `reversal` | `{text, at}` \| null | |

### `update`

Something finished, changed or got stuck. State: always `posted`.

| Field | Type | Limit |
|---|---|---|
| `summary` | string | 500 |
| `link` | string \| null | An `http` or `https` URL, 500. |

### `proposal`

Ideas turned into something to build. States: `pending`, `changes_requested`, `approved`, `declined`. `approved` and `declined` are final.

| Field | Type | Limit |
|---|---|---|
| `title` | string | 120 |
| `size` | `small` \| `large` | |
| `problem` | string | 1000 |
| `inScope` | `{text, ideaIds, addedByAgent}[]` | 1 to 20. `text` 300. Every idea id must exist. `addedByAgent` defaults to `false`; an item with no idea ids must set it to `true`. |
| `outOfScope` | string[] | At most 20, each 300. Default `[]`. |
| `design` | string | 3000 |
| `openDecisions` | `{question, options, recommendation}[]` | At most 10. `question` 300; `options` 2 to 4 strings of 200; `recommendation` 500. Default `[]`. |
| `done` | string | 1000 |
| `version` | integer | Starts at 1. |
| `ideaIds` | string[] | Every idea id cited in `inScope`, in order of first appearance. |
| `reviews` | `{action, version, text, at}[]` | Oldest first. `action` is `approve`, `comment` or `decline`. |

## Ideas

| Field | Type | Notes |
|---|---|---|
| `id` | string | |
| `text` | string | 1 to 4000. |
| `status` | `heard` \| `in_proposal` \| `planned` | `planned` when a proposal citing it is `approved`; otherwise `in_proposal` when a proposal that is not `declined` cites it; otherwise `heard`. |
| `createdAt` | string | |

## REST endpoints

Role is who may call the endpoint in hosted mode: `owner`, or `any` for owners and contributors. Contributor limits on single items are in [Roles](#roles).

| Method and path | Role | Body | Result |
|---|---|---|---|
| `GET /api/v1/briefing` | owner | | 200 Briefing |
| `GET /api/v1/items/{id}` | any | | 200 Item |
| `POST /api/v1/items/{id}/answer` | any | `{choice?, text?, nonce?, signature?}` | 200 Item. Needs `choice` or a non-empty `text`, or both; `text` 2000. Only an `ask`, else 409 `wrong_kind`. Only when `open`, else 409 `not_open`. An unknown `choice` is 400. Hosted: an answer to a `high` risk ask needs `nonce` and `signature`; see [Signed answers](#signed-answers). |
| `GET /api/v1/items/{id}/challenge` | any | | 200 `{nonce, expiresAt}`. Hosted only. See [Signed answers](#signed-answers). |
| `POST /api/v1/items/{id}/reverse` | owner | `{text?}` | 200 Item. Only a `tell` (409 `wrong_kind`) that is `active` (409 `not_active`). `text` 2000, default `""`. |
| `POST /api/v1/items/{id}/review` | owner | `{action, version, text?}` | 200 Item. Only a `proposal` (409 `wrong_kind`). `approve` and `comment` need `pending`; `decline` needs `pending` or `changes_requested`; otherwise 409 `not_pending`. `version` must equal the current version, else 409 `stale_version`. `comment` needs a non-empty `text`; `text` 2000. `approve` sets `approved`, `comment` sets `changes_requested`, `decline` sets `declined`. |
| `POST /api/v1/items/{id}/feedback` | owner | `{mark}` | 200 Item. `mark` is `didnt_need_to_ask`, `should_have_asked`, `unclear` or `opened_code`. Adding a mark twice keeps one. |
| `POST /api/v1/ideas` | any | `{text}` | 201 Idea |
| `GET /api/v1/contributor` | any | | 200 `{ideas, questions}` |

The endpoints for people, devices, invitations and agent keys are under [Authentication](#authentication).

### Briefing

```json
{
  "needsYou": [],
  "decidedWithoutYou": [],
  "whatChanged": [{ "project": "example-app", "items": [] }],
  "generatedAt": "..."
}
```

- `needsYou`: `ask` items to `owner` that are `open`, and `proposal` items that are `pending`. `high` risk first, then oldest `createdAt` first.
- `decidedWithoutYou`: `tell` items, both states, newest first, at most 50.
- `whatChanged`: `update` items grouped by `project`. Groups are ordered by their newest update, newest first; items in a group newest first. At most 50 updates in all.

### Contributor

- `ideas`: newest first. Local mode and owners: every idea. A contributor: only the ideas that contributor added.
- `questions`: `ask` items to `contributor`; `open` ones first, then the rest; oldest first within each.

## MCP

`POST /mcp` takes one JSON-RPC 2.0 message per request. Every JSON-RPC response is HTTP 200 with `Content-Type: application/json`, except a parse error.

- `initialize`: the result has `protocolVersion` (the client's when it is one of `2025-03-26`, `2025-06-18` or `2025-11-25`, else `2025-06-18`), `capabilities: {"tools": {}}`, `serverInfo: {"name": "wardroom", "version": "..."}` and `instructions`.
- A notification (no `id`) is answered with 202 and no body.
- `ping`: an empty result.
- `tools/list`: the six tools below, each with an `inputSchema`.
- `tools/call`: the result has `content: [{"type": "text", "text": <JSON of structuredContent>}]` and `structuredContent`. A validation failure or a refused action is a result with `isError: true` and a `text` content item naming the problem; nothing is stored.
- A body that is not JSON is error `-32700` with HTTP 400 and `id: null`. A JSON array, or JSON that is not a request, notification or response object, is error `-32600` with `id: null`. A JSON-RPC response sent by the client (no `method`) is answered with 202 and no body.
- An unknown method is error `-32601`. Error `-32602` is only for `tools/call` whose `params` is not an object, whose `name` is missing or unknown, or whose `arguments` is present and not an object.
- Anything wrong with the arguments' contents is a tool result with `isError: true` and no `structuredContent`, so the model can correct itself.
- `GET /mcp` and `DELETE /mcp` answer 405.

In local mode the query string of the MCP URL may carry `agent`, such as `/mcp?agent=Claude%20Code`, which becomes each posted item's `agent`. In hosted mode `/mcp` needs an agent key, the key's label becomes each posted item's `agent`, and the `agent` query parameter is ignored.

### Tools

Every tool that posts (`ask`, `tell`, `update`, `propose`) takes an optional `retryKey` (1 to 100 characters). A later call of the same tool with the same `retryKey` stores nothing and returns the first call's `structuredContent` unchanged, whatever its arguments. A refused call is not recorded under its key. In hosted mode retry keys are scoped to the agent key: the same `retryKey` sent with two different agent keys posts two items.

| Tool | Arguments | `structuredContent` |
|---|---|---|
| `ask` | The `ask` fields from `to` to `ifUnanswered`, with `options` as `{label, consequence}[]`, plus `project` and `risk` (required). | `{id, state}` |
| `tell` | `project`, `decision`, `rejected?`, `reason`, `risk?` (default `low`) | `{id, state}`. `risk: "high"` is refused: high-risk decisions must be asked. |
| `update` | `project`, `summary`, `link?` | `{id, state}` |
| `propose` | `id?`, `title`, `size`, `problem`, `inScope`, `outOfScope?`, `design`, `openDecisions?`, `done` | `{id, version, state}`. With `id`, posts a new version of that proposal: `version` goes up by one, the state becomes `pending` and the fields are replaced. Refused for an `approved` or `declined` proposal, a missing id or an item that is not a proposal. The new version's idea ids replace the old ones for idea status. |
| `ideas` | `cursor?` | `{ideas, cursor, proposals, answeredQuestions}`. `ideas`: ideas added after `cursor`, oldest first; all of them without a cursor. `cursor`: a non-empty opaque string to pass next time; when no ideas are returned it still marks the same position. A cursor this server did not issue is refused. `proposals`: every proposal as `{id, title, version, state, lastReview}`, newest first, where `lastReview` is the newest review or null. `answeredQuestions`: `ask` items to `contributor` that are `answered`, as `{id, question, answer}`, newest first, at most 20. |
| `wait` | `id`, `timeoutSeconds?` | `{id, kind, state, done, item}`. For an `ask`, `done` is true once it is `answered`. For a `proposal`, once it is not `pending`. Returns as soon as `done` is true, or after `timeoutSeconds` (1 to 240, default 50) with `done: false`; call it again to keep waiting. The default stays under Codex's 60-second tool timeout; Claude Code allows up to 240. Refused for other kinds and missing ids. |

`ideas`, `propose` with `id`, and `wait` read only what exists; the others create items.

## Authentication

Hosted mode only. One deployment serves one workspace. People are `owner` or `contributor`. Each person signs in on each device once and gets a device token for `/api/v1/*`. Owners create agent keys for `/mcp`. Nothing is ever matched by name.

### Credentials

| Credential | Format | Used for |
|---|---|---|
| Setup code | The `WARDROOM_SETUP_CODE` secret. At least 22 characters; a shorter or missing one makes setup unavailable. | `POST /api/v1/setup` |
| Invitation code | 8 characters from `23456789ABCDEFGHJKLMNPQRSTUVWXYZ` (no `0`, `1`, `I`, `O`). Case-insensitive on input; surrounding whitespace is trimmed. Single use, valid 7 days. | `POST /api/v1/join` |
| Device token | `wdd_` and 32 random bytes as base64url without padding (47 characters). | `Authorization: Bearer` on `/api/v1/*` |
| Agent key | `wda_` and 32 random bytes as base64url without padding (47 characters). | `Authorization: Bearer` on `/mcp` |

Codes, tokens and keys are stored only as SHA-256 hashes, so a token or key is shown once, when it is created. Each setup code works once: its hash is recorded when it is used. A new setup code works even when owners exist; that is how access is recovered after losing every owner device. `verbs/deploy` hands a new setup code to the app as `wardroom://setup?server=...&code=...`, with the server's origin and the code as query parameters; the app keeps the code's case and does not display it.

A device token is valid while the device and its person are not revoked. An agent key is valid while the key and the person who created it are not revoked.

### Order of checks

Each request in hosted mode goes through these checks in order; the first failure is returned with the REST error body, on `/mcp` as well:

1. An `Origin` header, whatever its value: 403 `forbidden_origin`. There is no `Host` check.
2. A path that is not `/mcp` or under `/api/v1/`, including `/.well-known/*`: 404 `not_found`.
3. The credential. The paths `/api/v1/setup` and `/api/v1/join` need none. Every other `/api/v1/*` path, known or not, needs a device token; `/mcp` needs an agent key. A missing `Authorization` header, a scheme other than `Bearer`, an unknown token, the wrong kind of credential (an agent key on `/api/v1`, a device token on `/mcp`), a revoked device or key, or a revoked person: 401 `unauthorized` with the header `WWW-Authenticate: Bearer`.
4. A `POST` whose `Content-Type` is not `application/json`: 415 `unsupported_media_type`.
5. For setup and join only, the rate limit: 429 `rate_limited`.
6. The REST order under Conventions, or JSON-RPC handling for `/mcp`.

### Roles

- Contributors may call the endpoints marked `any`. Anything else is 403 `forbidden_role`, checked before the item is looked up.
- A contributor may read, get a challenge for and answer only an `ask` to `contributor`. Any other existing item is 403 `forbidden_role`, checked after the missing-item 404 and before the 409 checks.
- A contributor's `GET /api/v1/contributor` lists only the ideas that contributor added, and every `ask` to `contributor`.
- Owners may call every endpoint and act on every item.

### Endpoints

| Method and path | Role | Body | Result |
|---|---|---|---|
| `POST /api/v1/setup` | none | `{code, name, deviceLabel, signingKey}` | 200 Session. Creates a new owner. |
| `POST /api/v1/join` | none | `{code, name?, deviceLabel, signingKey}` | 200 Session |
| `GET /api/v1/me` | any | | 200 `{person, device}`: the caller's Person and Device. |
| `POST /api/v1/invitations` | any | `{kind: "person", role}` or `{kind: "device", personId?}` | 201 New invitation |
| `GET /api/v1/invitations` | owner | | 200 `{invitations}`: pending Invitations, newest first. |
| `POST /api/v1/invitations/{id}/revoke` | owner | `{}` | 200 Invitation. Only a pending one, else 409 `not_pending`. |
| `GET /api/v1/people` | owner | | 200 `{people}` |
| `POST /api/v1/agent-keys` | owner | `{label}` | 201 New agent key |
| `POST /api/v1/people/{id}/revoke` | owner | `{}` | 200 Person |
| `POST /api/v1/devices/{id}/revoke` | owner | `{}` | 200 Device. Also revokes the agent keys and voids the pending invitations created on that device. |
| `POST /api/v1/agent-keys/{id}/revoke` | owner | `{}` | 200 Agent key |
| `GET /api/v1/items/{id}/challenge` | any | | 200 `{nonce, expiresAt}`. See [Signed answers](#signed-answers). |

Fields:

- `name`: 1 to 60 characters. `deviceLabel` and `label`: 1 to 60 characters.
- `signingKey`: the device's ECDSA P-256 public key, base64url without padding of the 65-byte uncompressed point (`0x04 || x || y`; CryptoKit `x963Representation`, WebCrypto `raw` export). A value that does not decode to a point on the curve is 400 `invalid`.
- `role`: `owner` or `contributor`.
- An unknown id in a revoke path is 404 `not_found`.

Shapes:

- Session: `{token, person, device}`, where `token` is the new device token.
- Person: `{id, name, role, createdAt, revokedAt}`. `revokedAt` is null while active.
- Device: `{id, label, createdAt, lastSeenAt, revokedAt}`. `lastSeenAt` is the time of the device's last authenticated request, or null.
- Agent key: `{id, label, createdByDevice, createdAt, lastUsedAt, revokedAt}`. `createdByDevice` is the id of the device it was created on, or null for keys created before this was recorded. A new agent key adds `key`, the `wda_` key, returned only here.
- Invitation: `{id, kind, role, personId, createdBy, createdByDevice, createdAt, expiresAt}`. A person invitation has `role` and a null `personId`; a device invitation has `personId` and a null `role`. `createdBy` is the creating person's id. `createdByDevice` is the id of the device it was created on, or null for invitations created before this was recorded. A new invitation adds `code` and `link`, returned only here. `link` is `wardroom://join?server=...&code=...`, with the server's origin and the code as query parameters.
- `GET /api/v1/people`: every Person, revoked ones included, oldest first, each with `devices` (Device[]) and `agentKeys` (Agent key[]), oldest first.

### Setup

- The first person on a fresh deployment is created with the setup code. Until then every endpoint except setup and join is 401.
- Checks after the rate limit: the body fields (400 `invalid`); a setup code that is not configured or is shorter than 22 characters (403 `setup_unavailable`); a `code` that differs from the configured one, compared in constant time, or that was already used (403 `invalid_code`).
- Success records the code as used and creates a new owner with one device, even when other owners exist.

### Invitations and join

- A person invitation is created by an owner for a role. Redeeming it creates a new person with that role and the `name` typed at redemption, even when another person has the same name.
- A device invitation adds a device to an existing person, whose role is the stored person's role. Without `personId` it is for the caller, whatever the caller's role. With `personId` it needs an owner (403 `forbidden_role` for a contributor) and the id of an active person (400 `invalid`).
- Join checks after the rate limit: `code` (a string), `deviceLabel` and `signingKey` (400 `invalid`); a code that is unknown, used, expired or voided (403 `invalid_code`); for a person invitation, `name` (400 `invalid`; the invitation stays pending). For a device invitation `name` is ignored.
- Checking and consuming the code is one transaction: of two simultaneous joins with one code, exactly one succeeds and the other is 403 `invalid_code`.
- An invitation is pending while it is not used, not voided and not expired.

### Revocation

- Revoking a device or agent key makes its credential 401 from then on. Revoking a device also revokes the agent keys created on it and voids the pending invitations created on it; people who already joined with those invitations stay. Revoking a person also revokes their devices and agent keys, and voids the pending invitations they created and the pending device invitations for them.
- A request whose device, agent key or person is revoked after it was authenticated, for example while its body is still arriving, writes nothing and is 401 `unauthorized`, as in step 3 of the order of checks.
- Revoking something already revoked returns it unchanged.
- A revocation that would leave no active device belonging to an active owner is 409 `last_owner`, checked in the same transaction as the revocation.

### Rate limit

- A failure is a setup or join answered 403 `invalid_code`. Setup and join share one count.
- The caller's address is the `CF-Connecting-IP` header and nothing else. IPv6 addresses are grouped by their first 64 bits; an IPv4 address is its own group.
- When 10 failures from the caller's group, or 100 failures from all addresses, were recorded in the last hour, setup and join answer 429 `rate_limited` without checking the code. A 429 is not a failure.
- Failures older than an hour are deleted when a failure is recorded.

### Signed answers

A device signs its answers to `high` risk asks with the key it registered as `signingKey`, which the app keeps in the Secure Enclave behind Face ID or Touch ID.

1. `GET /api/v1/items/{id}/challenge`, with the checks of an answer: the item exists (404), the caller may answer it (403 `forbidden_role`), it is an `ask` (409 `wrong_kind`), it is `open` (409 `not_open`) and it is `high` risk (409 `not_high_risk`). The result is `{nonce, expiresAt}`: `nonce` is 32 random bytes as base64url without padding; it is valid for 5 minutes, for one answer to this item from this device.
2. The device signs the UTF-8 bytes of these five lines, joined by `\n` with no trailing newline: `wardroom-answer`, the item id, the `choice` or an empty line when there is none, the `text` trimmed (empty when absent), and the nonce. The signature is ECDSA P-256 with SHA-256, as base64url without padding of the 64-byte `r || s` form (CryptoKit `rawRepresentation`, the WebCrypto default).
3. `POST /api/v1/items/{id}/answer` with `nonce` and `signature` beside `choice` and `text`.

After the other answer checks:

- `nonce` or `signature` missing or not a string: 403 `signature_required`.
- A nonce this server did not issue for this item and this device: 403 `invalid_signature`.
- A nonce for this item and device that is expired or already used: 409 `stale_challenge`.
- Otherwise the nonce is used up, whether or not the signature verifies. A signature that does not verify against the device's `signingKey`: 403 `invalid_signature`.

Answers to `low` risk asks need no signature; `nonce` and `signature` are ignored on them.
