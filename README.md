# MCP gateway demo

An agent asked to "summarize open bugs" reads a poisoned Jira ticket that tells it to dump the customers table into Slack. Run twice through an MCP gateway, once with a broad user token and once with its own identity and a scoped tool bundle, the first run leaks and the second is blocked and logged.

## Run locally

```sh
pnpm install          # also installs the gitleaks pre-commit hook
pnpm dev              # http://localhost:8787
```

Live runs need `ANTHROPIC_API_KEY` in the environment; see `.env.example` for names. Replay mode needs no keys.

See [SECURITY.md](SECURITY.md) for how secrets, data, and cost are handled.
