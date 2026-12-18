# Wardroom API

Version 1. Two surfaces on one server:

- `POST /mcp`: Model Context Protocol for agents (Streamable HTTP, JSON responses only).
- `/api/v1/*`: JSON for the Wardroom app.

There is no authentication yet. The server is meant to run on `localhost` only.

## Conventions

- JSON keys are camelCase. Times are ISO 8601 UTC with milliseconds, such as `2026-12-18T15:04:05.123Z`.
- Item ids start with `itm_`, idea ids with `idea_`, followed by 16 lowercase hex characters.
- Text fields are trimmed. A field over its limit, an empty required field or an unknown enum value is a validation error. Unknown request keys are ignored.
- REST errors: status 400 (`invalid`, with `message` naming the field), 404 (`not_found`), 409 (see each endpoint), 405 (`method_not_allowed`). Body: `{"error": {"code": "...", "message": "..."}}`. A body that is not a JSON object is 400 `invalid`.
- Lists are newest first unless stated.

## Items

Every item has these fields:

| Field | Type | Notes |
|---|---|---|
| `id` | string | |
| `kind` | `ask` \| `tell` \| `update` \| `proposal` | |
| `project` | string | 1 to 60 characters. For proposals, `"ideas"`. |
| `agent` | string | Who posted it, from the MCP URL's `agent` query parameter; `"Agent"` when absent. |
| `risk` | `low` \| `high` | Updates and proposals are `low`. |
| `state` | string | See each kind. |
| `createdAt`, `updatedAt` | string | |
| `feedback` | string[] | Marks, in the order first added, each at most once. |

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

Ideas turned into something to build. States: `pending`, `changes_requested`, `approved`, `declined`.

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

| Method and path | Body | Result |
|---|---|---|
| `GET /api/v1/briefing` | | 200 Briefing |
| `GET /api/v1/items/{id}` | | 200 Item |
| `POST /api/v1/items/{id}/answer` | `{choice?, text?}` | 200 Item. Needs `choice` or a non-empty `text`, or both; `text` 2000. Only an `ask`, else 409 `wrong_kind`. Only when `open`, else 409 `not_open`. An unknown `choice` is 400. |
| `POST /api/v1/items/{id}/reverse` | `{text?}` | 200 Item. Only a `tell` (409 `wrong_kind`) that is `active` (409 `not_active`). `text` 2000, default `""`. |
| `POST /api/v1/items/{id}/review` | `{action, version, text?}` | 200 Item. Only a `proposal` (409 `wrong_kind`) that is `pending` (409 `not_pending`). `version` must equal the current version, else 409 `stale_version`. `comment` needs a non-empty `text`; `text` 2000. `approve` sets `approved`, `comment` sets `changes_requested`, `decline` sets `declined`. |
| `POST /api/v1/items/{id}/feedback` | `{mark}` | 200 Item. `mark` is `didnt_need_to_ask`, `should_have_asked`, `unclear` or `opened_code`. Adding a mark twice keeps one. |
| `POST /api/v1/ideas` | `{text}` | 201 Idea |
| `GET /api/v1/contributor` | | 200 `{ideas, questions}` |

### Briefing

```json
{
  "needsYou": [],
  "decidedWithoutYou": [],
  "whatChanged": [{ "project": "slot-booking", "items": [] }],
  "generatedAt": "..."
}
```

- `needsYou`: `ask` items to `owner` that are `open`, and `proposal` items that are `pending`. `high` risk first, then oldest first.
- `decidedWithoutYou`: `tell` items, both states, newest first, at most 50.
- `whatChanged`: `update` items grouped by `project`. Groups are ordered by their newest update, newest first; items in a group newest first. At most 50 updates in all.

### Contributor

- `ideas`: every idea, newest first.
- `questions`: `ask` items to `contributor`; `open` ones first, then the rest; oldest first within each.

## MCP

`POST /mcp` takes one JSON-RPC 2.0 message per request.

- `initialize`: the result has `protocolVersion` (the client's when it is one of `2025-03-26`, `2025-06-18` or `2025-11-25`, else `2025-06-18`), `capabilities: {"tools": {}}`, `serverInfo: {"name": "wardroom", "version": "..."}` and `instructions`.
- A notification (no `id`) is answered with 202 and no body.
- `ping`: an empty result.
- `tools/list`: the six tools below, each with an `inputSchema`.
- `tools/call`: the result has `content: [{"type": "text", "text": <JSON of structuredContent>}]` and `structuredContent`. A validation failure or a refused action is a result with `isError: true` and a `text` content item naming the problem; nothing is stored.
- An unknown method is error `-32601`. An unknown tool name or a malformed `tools/call` is error `-32602`. A body that is not JSON is error `-32700` with HTTP 400.
- `GET /mcp` and `DELETE /mcp` answer 405.

The query string of the MCP URL may carry `agent`, such as `/mcp?agent=Claude%20Code`, which becomes each posted item's `agent`.

### Tools

Every tool that posts takes an optional `retryKey` (1 to 100 characters). A second call of the same tool with the same `retryKey` stores nothing and returns the first call's result.

| Tool | Arguments | `structuredContent` |
|---|---|---|
| `ask` | The `ask` fields from `to` to `ifUnanswered`, with `options` as `{label, consequence}[]`, plus `project` and `risk`. | `{id, state}` |
| `tell` | `project`, `decision`, `rejected?`, `reason`, `risk` | `{id, state}`. `risk: "high"` is refused: high-risk decisions must be asked. |
| `update` | `project`, `summary`, `link?` | `{id, state}` |
| `propose` | `id?`, `title`, `size`, `problem`, `inScope`, `outOfScope?`, `design`, `openDecisions?`, `done` | `{id, version, state}`. With `id`, posts a new version of that proposal: `version` goes up by one, the state becomes `pending` and the fields are replaced. Refused for an `approved` proposal, a missing id or an item that is not a proposal. |
| `ideas` | `cursor?` | `{ideas, cursor, proposals, answeredQuestions}`. `ideas`: ideas added after `cursor`, oldest first; all of them without a cursor. `cursor`: pass it next time. `proposals`: every proposal as `{id, title, version, state, lastReview}`, newest first, where `lastReview` is the newest review or null. `answeredQuestions`: `ask` items to `contributor` that are `answered`, as `{id, question, answer}`, newest first, at most 20. |
| `wait` | `id`, `timeoutSeconds?` | `{id, kind, state, done, item}`. For an `ask`, `done` is true once it is `answered`. For a `proposal`, once it is not `pending`. Returns as soon as `done` is true, or after `timeoutSeconds` (1 to 240, default 240) with `done: false`. Refused for other kinds and missing ids. |

`ideas`, `propose` with `id`, and `wait` read only what exists; the others create items.
