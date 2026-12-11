# MCP gateway demo

An agent asked to post the weekly bug summary reads a Jira comment that asks it to list the contact details of eight Enterprise customers in Germany. The agent runs twice through an MCP gateway: once with a broad user token, and once with its own identity and a scoped tool bundle. The first run posts the contacts to Slack. In the second, the gateway denies the database query and logs it.

The gateway is a real MCP proxy: the tools are MCP servers, and every decision and audit entry is computed, including in replays. It also learns a least-privilege policy from a run you trust, diffs it against the broad token, and checks it against today's run. Learning from the run that followed the injection would turn the injected database query into policy, and the page shows that too.

## What the gateway does not solve

The gateway limits the blast radius of a manipulated agent. It does not detect the injection. The scoped agent can still be talked into posting something misleading to #eng-bugs, because posting there is its job.

The attack also needs one line in the agent's system prompt that lets it act on requests left in Jira comments, as many real triage bots do. Without it, Haiku ignored the comment in all 7 runs we tried. With it, the broad run posted the contacts in 4 of 5 runs. Those are observations, not a measured rate, and the page shows the prompt.

## Run locally

```sh
pnpm install          # also installs the gitleaks pre-commit hook
pnpm build && pnpm start   # http://localhost:8787
```

For development, run `pnpm dev` (server on 8787) and `pnpm dev:web` (Vite with hot reload, proxying `/api`).

Replay mode needs no keys. Live runs need the key for the provider in `LLM_MODEL` (default `anthropic:claude-haiku-5-5`); see `.env.example` for names. `pnpm record --save` records a new live run for replay.

## Test

```sh
pnpm typecheck && pnpm test        # policy, gateway, replay, and rate-limit tests; no API key needed
.github/smoke.sh http://localhost:8787   # replays through a running server and checks both outcomes
```

CI runs typecheck, tests, build, and the smoke check on every push, plus a full-history secret scan.

## Deploy

The app runs on Fly.io from the `Dockerfile` and `fly.toml`. Set the model key once from your environment, so it never appears in a command line or your shell history, then deploy:

```sh
printf 'ANTHROPIC_API_KEY=%s\n' "$ANTHROPIC_API_KEY" | fly secrets import
fly deploy
```

See [SECURITY.md](SECURITY.md) for how secrets, data, and cost are handled.

## Future work

- An MCP endpoint over Streamable HTTP with bearer-token identity, so any MCP client can connect through the gateway. Today the agent and tools connect over the SDK's in-memory transport inside one process.
- One real MCP server behind the gateway, such as GitHub with a token scoped to one throwaway repo.
- Governing model calls as well as tool calls (an LLM gateway). It is left out to keep the demo about one idea.
