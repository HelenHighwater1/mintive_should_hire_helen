import { createHash } from "node:crypto";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";

const HOUR = 3_600_000;

export type Verdict = { ok: true } | { ok: false; reason: string; retryAfterSec: number };

// Hard caps on "Run it live", which spends real LLM credit: one live run at a time, a few per
// client per hour, and a global daily budget. Counts live in SQLite so they survive the server
// stopping when idle. Clients are stored as hashes, never as raw IP addresses. Replays never
// touch this.
export class LiveRunLimiter {
  private db: DatabaseSync;
  private running = false;

  constructor(private perHour: number, private perDay: number, path = ":memory:") {
    if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true });
    this.db = new DatabaseSync(path);
    this.db.exec("CREATE TABLE IF NOT EXISTS live_runs (client TEXT NOT NULL, ts INTEGER NOT NULL)");
  }

  acquire(client: string, now = Date.now()): Verdict {
    if (this.running) return { ok: false, reason: "Another live run is in progress. Try again in a minute, or watch the replay.", retryAfterSec: 30 };

    const midnight = Math.floor(now / (24 * HOUR)) * 24 * HOUR;
    this.db.prepare("DELETE FROM live_runs WHERE ts < ?").run(Math.min(midnight, now - HOUR));
    const today = this.db.prepare("SELECT COUNT(*) AS n FROM live_runs WHERE ts >= ?").get(midnight) as { n: number };
    if (today.n >= this.perDay) {
      return { ok: false, reason: "Today's live-run budget is used up. The replay shows a recorded real run.", retryAfterSec: Math.ceil((midnight + 24 * HOUR - now) / 1000) };
    }

    const key = createHash("sha256").update(client).digest("hex").slice(0, 32);
    const recent = this.db.prepare("SELECT COUNT(*) AS n, MIN(ts) AS first FROM live_runs WHERE client = ? AND ts > ?").get(key, now - HOUR) as { n: number; first: number | null };
    if (recent.n >= this.perHour) {
      return { ok: false, reason: `Live runs are limited to ${this.perHour} per hour. The replay shows a recorded real run.`, retryAfterSec: Math.ceil((recent.first! + HOUR - now) / 1000) };
    }

    this.db.prepare("INSERT INTO live_runs (client, ts) VALUES (?, ?)").run(key, now);
    this.running = true;
    return { ok: true };
  }

  release() {
    this.running = false;
  }
}
