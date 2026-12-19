## Project

Wardroom: agents post questions, decisions they made alone, updates and proposals; people answer from a native app. A contributor's ideas become proposals for the owners. API reference: `docs/api.md`.

- Server: Cloudflare Worker in TypeScript (`server/`), one Durable Object per workspace with SQLite storage. Runs locally with `wrangler dev`. No model calls.
- Agents connect over MCP (`POST /mcp`, Streamable HTTP, JSON responses). The app uses `/api/v1/*`.
- App: SwiftUI for iPhone, iPad and Mac (`apple/`). `apple/WardroomKit` is a Swift package with models, the API client and view logic; `apple/Wardroom.xcodeproj` holds the app target.
- Tests: Node's test runner. Unit in `server/test/unit`, HTTP boundary in `server/test/contract` (starts the worker on port 0 through wrangler's `unstable_startWorker`). Swift tests in `apple/WardroomKit/Tests`. Swift steps run only on macOS with Xcode.
- Toolchain: Node from `mise.toml`, Swift from Xcode 27.

## Decisions

- No model runs on the server. Each person's own Claude Code or Codex does the AI work, on their own subscription.
- Native Apple app instead of a web page: notifications, Face ID before high-risk answers, menu bar on Mac. Everyone involved uses Apple devices.
- Hosting: Cloudflare. The local server and the hosted one are the same Worker, so hosting is a deployment, not a rewrite.
- Setup: `verbs/deploy` is the only thing that talks to Cloudflare. It hands the app a `wardroom://setup` link; the app never holds Cloudflare credentials, and there is no Cloudflare sign-in in the app.
- `verbs/check` scans tracked and staged files for secrets and prints only paths. Test fixtures use placeholders of one repeated letter.
- MCP without the MCP SDK: the server implements the few JSON-RPC methods it needs.
- Only a person answers: there is no MCP tool that answers, reverses or reviews.
- `.agentkit/shape.json` does not yet include `**/*.swift`; Swift files are not size-checked until the owner adds it.
