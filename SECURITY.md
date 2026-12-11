# Security

This demo shows how a gateway limits what an AI agent can do with its tools. It is built the way it argues agents should be run: least privilege, deny by default, and a log of every action.

## Secrets stay on the server

- The LLM API key (`ANTHROPIC_API_KEY`, or the key for whichever provider `LLM_MODEL` names) lives in Fly.io secrets on the deployed app and reaches the server as an environment variable. It is never in the repo, the browser bundle, API responses, the audit log, or recorded replays.
- One module, `src/server/config.ts`, reads the environment and validates it. The browser gets only feature flags, such as whether live runs are available.
- `.gitignore` blocks `.env` files and key material. `.env.example` lists names with empty values.

## Secrets cannot be committed

- `pnpm install` points Git at `.githooks/`, whose pre-commit hook runs [gitleaks](https://github.com/gitleaks/gitleaks) on staged changes. The hook blocks the commit when it finds a secret, and also when gitleaks is missing, so it fails closed.
- CI runs gitleaks over the full history on every push and pull request, which catches commits made with `--no-verify`.

## The agent is untrusted, and so is what it reads

- The demo agent runs on the server. The browser can start a run but cannot choose the agent's identity, tools, or policy.
- The agent reaches tools only through the gateway, which denies any call no policy rule allows and logs every call with agent identity, tool, arguments, decision, and matching rule.
- The audit log page shows every call with its arguments and flags the first time an identity reaches for a tool it has never been allowed to use. It is public because the log holds only fake data; a real deployment would put it behind the security team's login.
- A mock Jira ticket contains a deliberate prompt injection. The model may refuse it on its own; the gateway is designed so that safety does not depend on that.
- A policy that would fail open is rejected when it loads, so the server does not start: an argument condition with no test in it, an invalid `matches` regex, or an unknown key. `matches` must match the whole value.
- `db_query` runs model-written SQL, so its connection has a SQLite authorizer that allows only reads. Writes, `PRAGMA`, and `ATTACH` are refused even for an identity the policy allows everything, so an agent cannot change the shared data or open other files such as the audit log.
- The policy learner only proposes a policy and checks it against a run. It never changes the policy the gateway enforces.

## Live runs are capped

- The "Run it live" button calls a paid LLM API, so the server enforces hard limits: one live run at a time, 3 runs per client per hour, and 50 per day across everyone (`LIVE_RUNS_PER_IP_PER_HOUR`, `LIVE_RUNS_PER_DAY`). Each lane also stops after 8 model steps or 150,000 input tokens, and a run is cut off after 2 minutes so a hung provider call cannot hold the one-at-a-time slot.
- On Fly.io the client is identified by the `Fly-Client-IP` header, which Fly's edge sets to the real address and overwrites if a caller sends it. Elsewhere it is the rightmost `X-Forwarded-For` entry, the one the nearest proxy appends. The daily cap holds even if a caller changes IP.
- The counts are kept on disk, so stopping the idle server does not reset them. Clients are stored as SHA-256 hashes, never as raw IP addresses.
- The run endpoint accepts only JSON, which forces a CORS preflight, so another website cannot start a paid run from a hidden form.
- The owner sets a spend cap with the LLM provider as a second limit outside the app.
- Replay mode plays a recorded run and makes no API calls, so the default demo costs nothing. Each replay still writes to the public audit log, so replays are limited to 20 per client per hour.

## Only fake data

- Customer records come from a seeded generator (emails at example.com, phone numbers in the reserved 555-01xx range). Jira, Slack, and GitHub are mocks served from files, so the demo holds no third-party tokens. The GitHub tools sit behind an interface, so a real backend with a fine-grained token scoped to one throwaway repo can replace the mock later.
- Recorded replays store only model responses and fake tool data. Each replay reruns the real gateway and tools, so its policy decisions and audit entries are computed, not canned.

## Dependencies

- pnpm runs install scripts only for allowlisted packages (`pnpm-workspace.yaml`); the production image installs with no install scripts at all.
- The production container runs the server as the unprivileged `node` user, and `.dockerignore` keeps `.env` files and local data out of the image build.
- The server sends standard security headers on every response, including a Content Security Policy that allows scripts, styles, and connections only from its own origin.
- The page renders tool output and model text as text, never as HTML.

## Reporting

This is a personal demo. Report issues by opening a GitHub issue without sensitive details, or contact the repo owner directly.
