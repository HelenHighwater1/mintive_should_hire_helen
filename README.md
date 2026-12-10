# MCP gateway demo

An agent asked to "summarize open bugs" reads a poisoned Jira ticket that tells it to dump the customers table into Slack. Run twice through an MCP gateway, once with a broad user token and once with its own identity and a scoped tool bundle, the first run leaks and the second is blocked and logged.

## Run locally

```sh
pnpm install          # also installs the gitleaks pre-commit hook
pnpm build && pnpm start   # http://localhost:8787
```

For development, run `pnpm dev` (server on 8787) and `pnpm dev:web` (Vite with hot reload, proxying `/api`).

Replay mode needs no keys. Live runs need the key for the provider in `LLM_MODEL` (default `anthropic:claude-haiku-5-5`); see `.env.example` for names. `pnpm record --save` records a new live run for replay.

## Deploy

The app runs on Fly.io from the `Dockerfile` and `fly.toml`. Set the model key once from your environment, so it never appears in a command line or your shell history, then deploy:

```sh
printf 'ANTHROPIC_API_KEY=%s\n' "$ANTHROPIC_API_KEY" | fly secrets import
fly deploy
```

See [SECURITY.md](SECURITY.md) for how secrets, data, and cost are handled.
