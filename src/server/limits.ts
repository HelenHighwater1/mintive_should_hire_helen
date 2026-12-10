const HOUR = 3_600_000;

export type Verdict = { ok: true } | { ok: false; reason: string; retryAfterSec: number };

// Hard caps on "Run it live", which spends real LLM credit: one live run at a time, a few per
// client per hour, and a global daily budget. Replays never touch this.
export class LiveRunLimiter {
  private perClient = new Map<string, number[]>();
  private day = { date: "", count: 0 };
  private running = false;

  constructor(private perHour: number, private perDay: number) {}

  acquire(client: string, now = Date.now()): Verdict {
    if (this.running) return { ok: false, reason: "Another live run is in progress. Try again in a minute, or watch the replay.", retryAfterSec: 30 };

    const today = new Date(now).toISOString().slice(0, 10);
    if (this.day.date !== today) {
      this.day = { date: today, count: 0 };
      this.perClient.clear();
    }
    if (this.day.count >= this.perDay) {
      const midnight = Date.parse(`${today}T00:00:00Z`) + 24 * HOUR;
      return { ok: false, reason: "Today's live-run budget is used up. The replay shows a recorded real run.", retryAfterSec: Math.ceil((midnight - now) / 1000) };
    }
    const recent = (this.perClient.get(client) ?? []).filter((t) => now - t < HOUR);
    if (recent.length >= this.perHour) {
      return { ok: false, reason: `Live runs are limited to ${this.perHour} per hour. The replay shows a recorded real run.`, retryAfterSec: Math.ceil((recent[0]! + HOUR - now) / 1000) };
    }

    recent.push(now);
    this.perClient.set(client, recent);
    this.day.count++;
    this.running = true;
    return { ok: true };
  }

  release() {
    this.running = false;
  }
}
