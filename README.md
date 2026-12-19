<p align="center"><img src="docs/icon.png" width="128" alt="The Wardroom icon: a round table with people and agents seated around it, one seat lit"></p>

# Wardroom

**Your agents do the work. You make the calls.**

Coding agents ask questions, make decisions and report progress. Wardroom turns all of it into one short briefing on your iPhone, iPad and Mac. Answer in a tap. Everything else can wait.

<p align="center">
  <img src="docs/screenshots/briefing.png" width="200" alt="The briefing: what needs you, what agents decided without you, and what changed">
  <img src="docs/screenshots/face-id.png" width="200" alt="Face ID before a high-risk answer is sent">
  <img src="docs/screenshots/proposal.png" width="200" alt="A proposal with its review history">
  <img src="docs/screenshots/ideas.png" width="200" alt="The contributor's ideas and the questions for them">
</p>

### Only what needs you.

When an agent cannot settle something alone, it asks: a clear question, two to four options with their consequences, and what happens if nobody answers. Its recommendation stays hidden until you ask for it, so the choice stays yours.

### Decided without you. Never hidden.

Small calls an agent made on its own are listed in your briefing. Reverse any of them.

### Ideas in. Proposals out.

Someone you invite adds ideas in their own words, whenever they think of them. An agent turns them into a proposal with scope, design and open decisions. Approve it, or comment and get the next version.

### Face ID for what matters.

Answers to high-risk questions need Face ID, Touch ID or your passcode. Agents have no tool to answer for you.

### Your agents. Your subscription.

Wardroom runs no AI of its own. Agents run in your own Claude Code or Codex and connect over MCP. The server stores and routes, on Cloudflare.

## Status

Early. Runs on your own Cloudflare account, with sign-in and invitations, or locally on one Mac. Notifications come next.

## Run

Requires macOS with Xcode 27 and [mise](https://mise.jdx.dev).

```sh
mise install && npm ci
verbs/run                       # server on http://localhost:8787
open apple/Wardroom.xcodeproj   # run the Wardroom scheme on a Mac or simulator
```

Connect an agent:

```sh
claude mcp add --transport http wardroom "http://127.0.0.1:8787/mcp?agent=Claude%20Code"
```

For Codex, in `~/.codex/config.toml`:

```toml
[mcp_servers.wardroom]
url = "http://127.0.0.1:8787/mcp?agent=Codex"
```

## Host

```sh
npx wrangler login
verbs/deploy     # deploys the Worker to your account and opens Wardroom to finish setup
```

The first deploy makes a one-time setup code and hands it to Wardroom on this Mac: enter your name and confirm the server to become its owner. Without the app on this Mac, it prints a setup link to open on a device that has it. Add your other devices, invite people and create agent keys from the app.

## Test

```sh
verbs/check      # format, lint, types, unit and Swift tests
verbs/contract   # HTTP and MCP boundary suite against a local worker
verbs/build      # worker bundle, app for macOS and the iOS simulator
```

API reference: [docs/api.md](docs/api.md). License: MIT.
