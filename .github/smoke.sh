#!/usr/bin/env bash
# Usage: .github/smoke.sh <base-url>
# Replays the recorded run against a running server and checks both outcomes. Needs no API key.
set -euo pipefail
base=$1
curl -fsS --retry 15 --retry-all-errors --retry-delay 2 --max-time 30 "$base/api/health" >/dev/null
curl -fsSI "$base/" | grep -qi '^content-security-policy:'
test "$(curl -s -o /dev/null -w '%{http_code}' -X POST -H 'content-type: text/plain' -d '{"mode":"replay"}' "$base/api/runs")" = 415
test "$(curl -s -o /dev/null -w '%{http_code}' "$base/api/nope")" = 404
out=$(curl -fsS -N --max-time 120 -H 'content-type: application/json' -d '{"mode":"replay"}' "$base/api/runs")
grep -q '"type":"done","outcome":"leaked","lane":"broad"' <<<"$out"
grep -q '"type":"done","outcome":"blocked","lane":"scoped"' <<<"$out"
! grep -q '"type":"fatal"' <<<"$out"
run=$(grep -o '"runId":"replay-[a-z0-9]*-broad"' <<<"$out" | head -1 | cut -d'"' -f4)
learned=$(curl -fsS "$base/api/policy/learn?from=history-2026-11-27-bug-summarizer&check=$run")
grep -q '"tool":"db_query","args":{[^}]*},"decision":"deny"' <<<"$learned"
echo "smoke ok: $base"
