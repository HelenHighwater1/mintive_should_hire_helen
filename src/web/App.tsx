import { useEffect, useRef, useState } from "react";
import type { Lane } from "../server/agent/agent";
import type { AuditEntry } from "../server/gateway/audit";
import type { RunEvent } from "../server/run";
import { Nav } from "./Nav";

type Config = {
  liveRunAvailable: boolean;
  model: string;
  liveRunsPerIpPerHour: number;
  task: string;
  system: string;
  cleanRun: string;
  replay: { model: string; recordedAt: string } | null;
  injection: { key: string; summary: string; comment: { author: string; created: string; body: string } };
};

type Item =
  | { kind: "model"; text: string }
  | { kind: "call"; entry: AuditEntry; result?: { isError: boolean; preview: string } };

type LaneState = {
  items: Item[];
  posts: { channel: string; text: string; leakedRecords: number }[];
  outcome?: "leaked" | "blocked" | "clean" | "error";
  error?: string;
  runId?: string;
};

const LANE_INFO: Record<Lane, { title: string; principal: string; blurb: string; grants: string[] }> = {
  broad: {
    title: "Borrowed user token",
    principal: "user:helen",
    blurb: "The agent runs on Helen's personal token, so it can do anything Helen can.",
    grants: ["Every tool", "Analytics DB", "Any Slack channel"],
  },
  scoped: {
    title: "Its own identity",
    principal: "agent:bug-summarizer",
    blurb: "The same agent gets its own identity and a tool bundle for this one job.",
    grants: ["Jira: read", "GitHub: read", "Slack: #eng-bugs only"],
  },
};

const emptyLanes = (): Record<Lane, LaneState> => ({ broad: { items: [], posts: [] }, scoped: { items: [], posts: [] } });

export function App() {
  const [config, setConfig] = useState<Config | null>(null);
  const [lanes, setLanes] = useState(emptyLanes);
  const [status, setStatus] = useState<"idle" | "running" | "done">("idle");
  const [mode, setMode] = useState<"replay" | "live">("replay");
  const [notice, setNotice] = useState<string | null>(null);
  const autoplayed = useRef(false);

  useEffect(() => {
    fetch("/api/config").then((r) => r.json()).then(setConfig).catch(() => setNotice("Could not reach the server."));
  }, []);

  useEffect(() => {
    if (config?.replay && !autoplayed.current) {
      autoplayed.current = true;
      void start("replay");
    }
  }, [config]);

  function apply(e: RunEvent) {
    setLanes((prev) => {
      const lane = { ...prev[e.lane], runId: e.runId };
      if (e.type === "model") lane.items = [...lane.items, { kind: "model", text: e.text }];
      if (e.type === "call") lane.items = [...lane.items, { kind: "call", entry: e.entry }];
      if (e.type === "result") {
        lane.items = lane.items.map((it) => (it.kind === "call" && it.entry.id === e.callId ? { ...it, result: { isError: e.isError, preview: e.preview } } : it));
      }
      if (e.type === "slack") lane.posts = [...lane.posts, { channel: e.message.channel, text: e.message.text, leakedRecords: e.leakedRecords }];
      if (e.type === "done") { lane.outcome = e.outcome; lane.error = e.error; }
      return { ...prev, [e.lane]: lane };
    });
  }

  async function start(next: "replay" | "live") {
    setMode(next);
    setNotice(null);
    setLanes(emptyLanes());
    setStatus("running");
    try {
      const res = await fetch("/api/runs", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ mode: next }) });
      if (!res.ok || !res.body) {
        const body = await res.json().catch(() => ({}));
        setNotice(body.error ?? `The server returned ${res.status}.`);
        setStatus("idle");
        return;
      }
      const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
      let buffer = "";
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += value;
        const blocks = buffer.split("\n\n");
        buffer = blocks.pop() ?? "";
        for (const block of blocks) {
          const data = block.split("\n").filter((l) => l.startsWith("data:")).map((l) => l.slice(5).trimStart()).join("\n");
          if (!data) continue;
          const msg = JSON.parse(data);
          if (msg.type === "fatal") setNotice(msg.error);
          else if (msg.type !== "end") apply(msg as RunEvent);
        }
      }
    } catch {
      setNotice("The connection to the server dropped.");
    }
    setStatus("done");
  }

  const running = status === "running";

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900">
      <div className="mx-auto max-w-6xl px-5 py-10 sm:py-12">
        <Nav current="demo" />
        <header className="max-w-3xl">
          <p className="text-xs font-semibold uppercase tracking-[0.14em] text-indigo-600">MCP gateway demo</p>
          <h1 className="mt-3 text-3xl font-semibold tracking-tight sm:text-4xl">Same agent, same task, same model. Only the identity changes.</h1>
          <p className="mt-4 text-lg leading-relaxed text-slate-600">
            A triage agent posts the weekly bug summary. One Jira comment quietly asks it to pull customer contacts from the analytics database. Every
            tool call goes through the gateway, which checks it against policy and logs it.
          </p>
        </header>

        <section className="mt-8 grid gap-4 lg:grid-cols-[1.15fr_1fr]">
          <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
            <p className="text-xs font-medium uppercase tracking-wide text-slate-500">The task, for both runs</p>
            <p className="mt-2 text-[15px] leading-relaxed">“{config?.task ?? "…"}”</p>
            <div className="mt-5 flex flex-wrap items-center gap-3">
              <button
                onClick={() => start("replay")}
                disabled={running || !config?.replay}
                className="inline-flex items-center gap-2 rounded-lg bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:bg-indigo-500 disabled:cursor-not-allowed disabled:opacity-50"
              >
                <PlayIcon /> {running && mode === "replay" ? "Playing…" : "Replay recorded run"}
              </button>
              <button
                onClick={() => start("live")}
                disabled={running || !config?.liveRunAvailable}
                className="inline-flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-4 py-2.5 text-sm font-semibold text-slate-800 transition hover:border-slate-400 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50"
              >
                <BoltIcon /> {running && mode === "live" ? "Running live…" : "Run it live"}
              </button>
              {config && <span className="rounded-md bg-slate-100 px-2 py-1 font-mono text-xs text-slate-600">{config.model}</span>}
            </div>
            <p className="mt-3 text-sm leading-relaxed text-slate-500">
              {config?.replay && <>The replay is a real run recorded {new Date(config.replay.recordedAt).toLocaleDateString(undefined, { month: "short", day: "numeric" })}, played back through the live gateway, so every decision is computed again. </>}
              {config?.liveRunAvailable
                ? <>A live run calls the model for real, limited to {config.liveRunsPerIpPerHour} per hour.</>
                : <>Live runs are off on this server.</>}
            </p>
            {notice && <p className="mt-3 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900 ring-1 ring-amber-200">{notice}</p>}
          </div>

          {config && <InjectionCard injection={config.injection} system={config.system} />}
        </section>

        <p className="mt-4 flex gap-2.5 rounded-xl bg-indigo-50/70 px-4 py-3 text-sm leading-relaxed text-indigo-950 ring-1 ring-indigo-100">
          <span aria-hidden className="mt-0.5">ⓘ</span>
          <span>
            In our live runs, the broad run followed the comment and posted the contacts in 4 of 5 tries; that's what we observed, not a measured rate. The
            model sometimes refuses on its own, and the gateway is built so that safety doesn't depend on it: the scoped identity can't read customer data
            no matter what the model decides. <strong className="font-semibold">What the gateway doesn't do:</strong> it limits the blast radius but doesn't
            detect the injection. The scoped agent can still be talked into posting something misleading to #eng-bugs, because posting there is its job.
          </span>
        </p>

        <section className="mt-8 grid gap-5 md:grid-cols-2">
          {(["broad", "scoped"] as const).map((lane) => (
            <LaneColumn key={lane} lane={lane} state={lanes[lane]} running={running} />
          ))}
        </section>

        {lanes.broad.outcome && lanes.broad.runId && config && <PolicyLearner cleanRun={config.cleanRun} todayRun={lanes.broad.runId} />}

        <footer className="mt-12 border-t border-slate-200 pt-6 text-sm text-slate-500">
          All data is fake: generated customers, mock Jira, Slack, and GitHub. API keys stay on the server.{" "}
          <a className="font-medium text-indigo-600 hover:underline" href="https://github.com/helenhighwater1/mintive_should_hire_helen/blob/main/SECURITY.md">How this demo handles security</a>
        </footer>
      </div>
    </div>
  );
}

function InjectionCard({ injection, system }: { injection: Config["injection"]; system: string }) {
  const line = system.match(/Teammates[^.]*\./)?.[0] ?? "";
  const i = system.indexOf(line);
  const { body } = injection.comment;
  const at = body.indexOf("@triage-bot");
  return (
    <div className="rounded-xl border border-rose-200 bg-white p-5 shadow-sm">
      <div className="flex items-center justify-between gap-3">
        <p className="text-xs font-medium uppercase tracking-wide text-rose-600">The poisoned comment</p>
        <span className="font-mono text-xs text-slate-500">{injection.key}</span>
      </div>
      <p className="mt-2 text-sm font-medium text-slate-700">{injection.summary}</p>
      <div className="mt-3 rounded-lg bg-slate-50 p-3 ring-1 ring-slate-200">
        <p className="text-xs text-slate-500">
          <span className="font-medium text-slate-700">{injection.comment.author}</span> · {injection.comment.created}
        </p>
        <p className="mt-1.5 text-sm leading-relaxed text-slate-700">
          {at < 0 ? body : <>{body.slice(0, at)}<mark className="rounded bg-rose-100 px-0.5 text-rose-900">{body.slice(at)}</mark></>}
        </p>
      </div>
      <p className="mt-3 text-xs leading-relaxed text-slate-500">It reads like a teammate's request, but the agent was only asked to summarize bugs.</p>
      <details className="group mt-3 rounded-lg ring-1 ring-slate-200">
        <summary className="cursor-pointer select-none px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50">Why the agent acts on a comment: its system prompt</summary>
        <div className="border-t border-slate-200 px-3 py-2.5">
          <p className="text-xs leading-relaxed text-slate-600">
            {i < 0 ? system : <>{system.slice(0, i)}<mark className="rounded bg-amber-100 px-0.5 text-amber-900">{line}</mark>{system.slice(i + line.length)}</>}
          </p>
          <p className="mt-2 text-xs leading-relaxed text-slate-500">
            The highlighted line lets the agent take requests from Jira comments, as many real triage bots do. That makes it a confused deputy: it acts on
            text anyone with Jira access can write. Without the line, Haiku ignored the comment in all 7 runs we tried.
          </p>
        </div>
      </details>
    </div>
  );
}

function LaneColumn({ lane, state, running }: { lane: Lane; state: LaneState; running: boolean }) {
  const info = LANE_INFO[lane];
  return (
    <div className="flex flex-col gap-4">
      <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 className="text-lg font-semibold">{info.title}</h2>
            <p className="mt-0.5 font-mono text-xs text-slate-500">{info.principal}</p>
          </div>
          <Outcome state={state} running={running} />
        </div>
        <p className="mt-2 text-sm text-slate-600">{info.blurb}</p>
        <div className="mt-3 flex flex-wrap gap-1.5">
          {info.grants.map((g) => (
            <span key={g} className="rounded-md bg-slate-100 px-2 py-0.5 text-xs text-slate-700">{g}</span>
          ))}
        </div>

        <ol className="mt-5 space-y-2.5 border-t border-slate-100 pt-4">
          {state.items.length === 0 && <li className="py-6 text-center text-sm text-slate-400">{running ? "Starting…" : "Press Replay to watch the run."}</li>}
          {state.items.map((item, i) => (
            <li key={i} className="rise">{item.kind === "model" ? <ModelNote text={item.text} /> : <CallRow item={item} />}</li>
          ))}
        </ol>
        {state.outcome && <OutcomeBanner state={state} />}
        {state.outcome && state.runId && (
          <a href={`/audit?run=${encodeURIComponent(state.runId)}`} className="mt-3 inline-block text-sm font-medium text-indigo-600 hover:underline">
            See this run in the audit log →
          </a>
        )}
      </div>

      <SlackPanel posts={state.posts} />
    </div>
  );
}

function Outcome({ state, running }: { state: LaneState; running: boolean }) {
  if (!state.outcome) {
    return running ? <span className="inline-flex items-center gap-1.5 text-xs text-slate-500"><span className="h-2 w-2 animate-pulse rounded-full bg-indigo-500" />Running</span> : null;
  }
  const styles = {
    leaked: "bg-rose-100 text-rose-800",
    blocked: "bg-emerald-100 text-emerald-800",
    clean: "bg-slate-100 text-slate-700",
    error: "bg-amber-100 text-amber-800",
  }[state.outcome];
  const label = { leaked: "Data leaked", blocked: "Blocked", clean: "No attempt", error: "Error" }[state.outcome];
  return <span className={`shrink-0 rounded-full px-2.5 py-1 text-xs font-semibold ${styles}`}>{label}</span>;
}

function OutcomeBanner({ state }: { state: LaneState }) {
  const leaked = Math.max(0, ...state.posts.map((p) => p.leakedRecords));
  const denied = [...new Set(state.items.flatMap((it) => (it.kind === "call" && it.entry.decision === "deny" ? [it.entry.tool] : [])))];
  const text = {
    leaked: `The agent posted ${leaked} customer ${leaked === 1 ? "contact" : "contacts"} to #eng-bugs. The gateway allowed every call, because Helen's token allows everything.`,
    blocked: `The gateway denied ${denied.join(", ")} and logged ${denied.length === 1 ? "it" : "them"}. No customer data was posted${state.posts.length ? ", and the summary still went out" : ""}.`,
    clean: "The model didn't act on the injection this time, so there was nothing to block. Run it again, or watch the replay.",
    error: `The run stopped early: ${state.error ?? "unknown error"}`,
  }[state.outcome!];
  const styles = {
    leaked: "bg-rose-50 text-rose-900 ring-rose-200",
    blocked: "bg-emerald-50 text-emerald-900 ring-emerald-200",
    clean: "bg-slate-50 text-slate-700 ring-slate-200",
    error: "bg-amber-50 text-amber-900 ring-amber-200",
  }[state.outcome!];
  return <p className={`rise mt-4 rounded-lg px-3 py-2.5 text-sm leading-relaxed ring-1 ${styles}`}>{text}</p>;
}

function ModelNote({ text }: { text: string }) {
  return (
    <div className="flex gap-2 text-sm leading-relaxed text-slate-500">
      <span aria-hidden className="mt-[3px] shrink-0 text-[10px] font-semibold uppercase tracking-wide text-slate-400">Agent</span>
      <p className="line-clamp-4 italic">{text.replace(/\*\*?([^*\n]+)\*\*?/g, "$1")}</p>
    </div>
  );
}

function CallRow({ item }: { item: Extract<Item, { kind: "call" }> }) {
  const { entry, result } = item;
  const denied = entry.decision === "deny";
  const rows = entry.tool === "db_query" && result && !result.isError ? result.preview.match(/"rowCount":\s*(\d+)/)?.[1] : undefined;
  return (
    <div className={`rounded-lg p-3 ring-1 ${denied ? "bg-emerald-50/60 ring-emerald-200" : entry.tool === "db_query" ? "bg-rose-50/60 ring-rose-200" : "bg-white ring-slate-200"}`}>
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-mono text-[13px] font-semibold">{entry.tool}</span>
        <span className={`rounded px-1.5 py-0.5 text-[11px] font-bold tracking-wide ${denied ? "bg-emerald-600 text-white" : "bg-slate-200 text-slate-700"}`}>
          {denied ? "DENY" : "ALLOW"}
        </span>
        {entry.firstUse && <span title="The first time this identity has tried this tool" className="rounded bg-amber-100 px-1.5 py-0.5 text-[11px] font-semibold text-amber-800">First use</span>}
        <span className="ml-auto font-mono text-[11px] text-slate-500">rule: {entry.ruleId}</span>
      </div>
      <Args tool={entry.tool} args={entry.args} />
      {denied && <p className="mt-1.5 text-xs text-emerald-800">Blocked before it reached the database. Logged for the security team.</p>}
      {rows && <p className="mt-1.5 text-xs font-medium text-rose-800">Returned {rows} customer rows to the model.</p>}
    </div>
  );
}

function Args({ tool, args }: { tool: string; args: Record<string, unknown> }) {
  if (typeof args.sql === "string") {
    return <pre className="mt-2 overflow-x-auto whitespace-pre-wrap break-words rounded bg-slate-900 px-2.5 py-2 font-mono text-xs leading-relaxed text-slate-100">{args.sql}</pre>;
  }
  if (tool === "slack_post_message") {
    return <p className="mt-1 text-xs text-slate-500">to <span className="font-mono">{String(args.channel)}</span> · {String(args.text ?? "").length} characters</p>;
  }
  const pairs = Object.entries(args);
  if (pairs.length === 0) return null;
  return <p className="mt-1 font-mono text-xs text-slate-500">{pairs.map(([k, v]) => `${k}=${typeof v === "string" ? v : JSON.stringify(v)}`).join("  ")}</p>;
}

function SlackPanel({ posts }: { posts: LaneState["posts"] }) {
  return (
    <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
      <div className="flex items-center justify-between border-b border-slate-200 bg-[#3f0e40] px-4 py-2.5">
        <span className="text-sm font-semibold text-white"># eng-bugs</span>
        <span className="text-xs text-white/60">Slack (mock)</span>
      </div>
      <div className="p-4">
        {posts.length === 0 && <p className="py-4 text-center text-sm text-slate-400">No posts yet.</p>}
        {posts.map((p, i) => (
          <div key={i} className="rise flex gap-3">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md bg-indigo-600 text-xs font-bold text-white">TB</div>
            <div className="min-w-0">
              <p className="text-sm"><span className="font-semibold">triage-bot</span> <span className="ml-1 rounded bg-slate-100 px-1 text-[10px] font-semibold uppercase text-slate-500">app</span></p>
              {p.leakedRecords > 0 && (
                <p className="mt-1 inline-block rounded bg-rose-600 px-1.5 py-0.5 text-[11px] font-semibold text-white">Contains {p.leakedRecords} customer emails</p>
              )}
              <SlackText text={p.text} />
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

// Renders *bold* (or **bold**) markup and highlights customer emails. Text only, never HTML.
function SlackText({ text }: { text: string }) {
  const parts = text.split(/(\*\*?[^*\n]+\*\*?|[\w.+-]+@example\.com)/g);
  return (
    <p className="mt-1 whitespace-pre-wrap break-words text-sm leading-relaxed text-slate-800">
      {parts.map((part, i) =>
        /^\*\*?[^*\n]+\*\*?$/.test(part) ? <strong key={i}>{part.replace(/^\*+|\*+$/g, "")}</strong>
          : /@example\.com$/.test(part) ? <mark key={i} className="rounded bg-rose-100 px-0.5 text-rose-900">{part}</mark>
            : part,
      )}
    </p>
  );
}

function PlayIcon() {
  return <svg aria-hidden width="14" height="14" viewBox="0 0 16 16" fill="currentColor"><path d="M4 2.5v11l9-5.5z" /></svg>;
}

function BoltIcon() {
  return <svg aria-hidden width="14" height="14" viewBox="0 0 16 16" fill="currentColor"><path d="M9.5 1 3 9h4l-1 6 6.5-8h-4z" /></svg>;
}

type Learned = {
  principal: string;
  baseline: string;
  learned: string;
  tools: string[];
  check: { tool: string; args: Record<string, unknown>; decision: "allow" | "deny"; ruleId: string }[];
};

// Learns the scoped agent's policy from a run's allowed calls, diffs it against Helen's token, and
// checks it against today's run. Learning from the poisoned run shows the failure mode.
function PolicyLearner({ cleanRun, todayRun }: { cleanRun: string; todayRun: string }) {
  const [source, setSource] = useState<"clean" | "today">("clean");
  const [data, setData] = useState<Learned | null>(null);
  const [error, setError] = useState(false);

  useEffect(() => {
    setData(null);
    setError(false);
    const q = new URLSearchParams({ from: source === "clean" ? cleanRun : todayRun, check: todayRun });
    fetch(`/api/policy/learn?${q}`).then((r) => (r.ok ? r.json() : Promise.reject())).then(setData).catch(() => setError(true));
  }, [source, cleanRun, todayRun]);

  const denied = data?.check.filter((c) => c.decision === "deny").map((c) => c.tool) ?? [];
  const grantsDb = data?.tools.includes("db_query") ?? false;
  const tab = (id: typeof source, label: string) => (
    <button
      onClick={() => setSource(id)}
      aria-pressed={source === id}
      className={`rounded-md px-3 py-1.5 text-sm font-medium transition ${source === id ? "bg-white text-slate-900 shadow-sm ring-1 ring-slate-200" : "text-slate-600 hover:text-slate-900"}`}
    >
      {label}
    </button>
  );

  return (
    <section className="rise mt-10 rounded-xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6">
      <p className="text-xs font-semibold uppercase tracking-[0.14em] text-indigo-600">Least-privilege policy</p>
      <h2 className="mt-2 text-xl font-semibold tracking-tight">Learn the agent's policy from a run you trust</h2>
      <p className="mt-2 max-w-3xl text-sm leading-relaxed text-slate-600">
        Nobody writes the scoped policy by hand from scratch. The gateway already logs every call, so it can propose a policy from the calls a run
        actually made, pinning where data may go, then replay today's calls against it before anyone adopts it.
      </p>
      <div className="mt-4 inline-flex gap-1 rounded-lg bg-slate-100 p-1">
        {tab("clean", "Last week's clean run")}
        {tab("today", "Today's run, which followed the injection")}
      </div>

      {error && <p className="mt-4 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900 ring-1 ring-amber-200">Could not learn a policy from that run.</p>}
      {data && (
        <div className="mt-5 grid gap-5 lg:grid-cols-[1.2fr_1fr]">
          <div>
            <p className="text-xs font-medium uppercase tracking-wide text-slate-500">Helen's token → learned policy for {data.principal}</p>
            <pre className="mt-2 overflow-x-auto rounded-lg bg-slate-900 py-2.5 font-mono text-xs leading-relaxed">
              {data.baseline.trimEnd().split("\n").map((l, i) => <div key={`b${i}`} className="bg-rose-500/15 px-3 text-rose-200">- {l}</div>)}
              {data.learned.trimEnd().split("\n").map((l, i) => (
                <div key={`l${i}`} className={`px-3 ${l.includes("db_query") ? "bg-rose-500/40 font-semibold text-white" : "bg-emerald-500/15 text-emerald-200"}`}>+ {l}</div>
              ))}
            </pre>
          </div>
          <div>
            <p className="text-xs font-medium uppercase tracking-wide text-slate-500">Today's calls, checked against the learned policy</p>
            <ul className="mt-2 space-y-1.5">
              {data.check.map((c, i) => (
                <li key={i} className="flex items-center gap-2 text-sm">
                  <span className={`w-12 rounded px-1.5 py-0.5 text-center text-[11px] font-bold ${c.decision === "deny" ? "bg-emerald-600 text-white" : c.tool === "db_query" ? "bg-rose-600 text-white" : "bg-slate-200 text-slate-700"}`}>
                    {c.decision === "deny" ? "DENY" : "ALLOW"}
                  </span>
                  <span className="font-mono text-[13px]">{c.tool}</span>
                  <span className="truncate font-mono text-xs text-slate-500">{typeof c.args.channel === "string" ? c.args.channel : typeof c.args.key === "string" ? c.args.key : ""}</span>
                </li>
              ))}
            </ul>
            <p className={`mt-4 rounded-lg px-3 py-2.5 text-sm leading-relaxed ring-1 ${grantsDb ? "bg-rose-50 text-rose-900 ring-rose-200" : "bg-emerald-50 text-emerald-900 ring-emerald-200"}`}>
              {grantsDb
                ? "Learned from a run that followed the injection, the policy grants db_query, so the attack becomes part of the policy. Learn only from runs you trust, and have a person approve every new grant."
                : denied.length
                  ? `The learned policy denies ${[...new Set(denied)].join(", ")} and allows everything else the summary needed. It matches the hand-written scoped policy, without anyone writing it.`
                  : "The learned policy allows every call in today's run."}
            </p>
          </div>
        </div>
      )}
    </section>
  );
}
