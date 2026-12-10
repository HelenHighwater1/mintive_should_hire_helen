import { useEffect, useState } from "react";
import type { AuditEntry } from "../server/gateway/audit";
import { Nav } from "./Nav";

type Facets = {
  principals: string[];
  tools: string[];
  runs: { runId: string; ts: string; principal: string }[];
  totals: { calls: number; denied: number; firstUse: number };
};

const FILTERS = ["principal", "tool", "decision", "run", "firstUse"] as const;
type Filters = Partial<Record<(typeof FILTERS)[number], string>>;

const readFilters = (): Filters => {
  const q = new URLSearchParams(location.search);
  return Object.fromEntries(FILTERS.flatMap((k) => (q.get(k) ? [[k, q.get(k)!]] : [])));
};

const time = (ts: string) => new Date(ts).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit", second: "2-digit" });

export function Audit() {
  const [filters, setFilters] = useState<Filters>(readFilters);
  const [data, setData] = useState<{ entries: AuditEntry[]; facets: Facets } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState<number | null>(null);

  async function load(f = filters) {
    const q = new URLSearchParams(f as Record<string, string>).toString();
    try {
      const res = await fetch(`/api/audit${q ? `?${q}` : ""}`);
      if (!res.ok) throw new Error();
      setData(await res.json());
      setError(null);
    } catch {
      setError("Could not load the audit log.");
    }
  }

  useEffect(() => {
    const q = new URLSearchParams(filters as Record<string, string>).toString();
    history.replaceState(null, "", `/audit${q ? `?${q}` : ""}`);
    void load(filters);
  }, [filters]);

  const set = (key: keyof Filters, value: string | undefined) => setFilters((f) => {
    const next = { ...f };
    if (value) next[key] = value; else delete next[key];
    return next;
  });

  const facets = data?.facets;
  const active = Object.keys(filters).length > 0;

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900">
      <div className="mx-auto max-w-6xl px-5 py-10 sm:py-12">
        <Nav current="audit" />
        <header className="max-w-3xl">
          <p className="text-xs font-semibold uppercase tracking-[0.14em] text-indigo-600">Security team view</p>
          <h1 className="mt-3 text-3xl font-semibold tracking-tight sm:text-4xl">Every tool call, who made it, and the rule that decided it.</h1>
          <p className="mt-4 text-lg leading-relaxed text-slate-600">
            The gateway writes each call here before it forwards or rejects it. A call is flagged when an identity reaches for a tool it has never been
            allowed to use before.
          </p>
        </header>

        <section className="mt-8 grid grid-cols-3 gap-3 sm:max-w-2xl">
          <Stat label="Calls logged" value={facets?.totals.calls} onClick={() => setFilters({})} active={!active} />
          <Stat label="Denied" value={facets?.totals.denied} tone="emerald" onClick={() => setFilters({ decision: "deny" })} active={filters.decision === "deny" && Object.keys(filters).length === 1} />
          <Stat label="First-use flags" value={facets?.totals.firstUse} tone="amber" onClick={() => setFilters({ firstUse: "1" })} active={filters.firstUse === "1" && Object.keys(filters).length === 1} />
        </section>

        <section className="mt-6 flex flex-wrap items-end gap-3 rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
          <Select label="Identity" value={filters.principal} onChange={(v) => set("principal", v)} options={(facets?.principals ?? []).map((p) => [p, p])} />
          <Select label="Tool" value={filters.tool} onChange={(v) => set("tool", v)} options={(facets?.tools ?? []).map((t) => [t, t])} />
          <Select label="Decision" value={filters.decision} onChange={(v) => set("decision", v)} options={[["allow", "Allowed"], ["deny", "Denied"]]} />
          <Select
            label="Run"
            value={filters.run}
            onChange={(v) => set("run", v)}
            options={withCurrent(facets?.runs.map((r) => [r.runId, runLabel(r)] as [string, string]) ?? [], filters.run)}
          />
          <label className="flex h-9 cursor-pointer items-center gap-2 rounded-lg px-1 text-sm text-slate-700">
            <input type="checkbox" className="h-4 w-4 accent-amber-600" checked={filters.firstUse === "1"} onChange={(e) => set("firstUse", e.target.checked ? "1" : undefined)} />
            First use only
          </label>
          <div className="ml-auto flex gap-2">
            {active && <button onClick={() => setFilters({})} className="h-9 rounded-lg px-3 text-sm font-medium text-slate-600 hover:bg-slate-100">Clear filters</button>}
            <button onClick={() => load()} className="h-9 rounded-lg border border-slate-300 px-3 text-sm font-medium text-slate-700 hover:bg-slate-50">Refresh</button>
          </div>
        </section>

        {error && <p className="mt-4 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900 ring-1 ring-amber-200">{error}</p>}

        <section className="mt-4 overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
          <div className="hidden grid-cols-[9.5rem_11rem_10rem_1fr_5rem_13rem] gap-3 border-b border-slate-200 bg-slate-50 px-4 py-2.5 text-xs font-medium uppercase tracking-wide text-slate-500 lg:grid">
            <span>Time</span><span>Identity</span><span>Tool</span><span>Arguments</span><span>Decision</span><span>Rule</span>
          </div>
          {data && data.entries.length === 0 && <p className="px-4 py-10 text-center text-sm text-slate-400">No calls match these filters.</p>}
          <ul className="divide-y divide-slate-100">
            {data?.entries.map((e) => (
              <Row key={e.id} entry={e} open={open === e.id} onToggle={() => setOpen(open === e.id ? null : e.id)} />
            ))}
          </ul>
          {data && data.entries.length >= 300 && <p className="border-t border-slate-100 px-4 py-2.5 text-xs text-slate-500">Showing the latest 300 calls. Filter to narrow it down.</p>}
        </section>
      </div>
    </div>
  );
}

function Row({ entry: e, open, onToggle }: { entry: AuditEntry; open: boolean; onToggle: () => void }) {
  const denied = e.decision === "deny";
  return (
    <li className={e.firstUse ? "border-l-4 border-amber-400 bg-amber-50/40" : "border-l-4 border-transparent"}>
      <button onClick={onToggle} aria-expanded={open} className="grid w-full grid-cols-[1fr_auto] gap-x-3 gap-y-1 px-4 py-3 text-left text-sm hover:bg-slate-50/80 lg:grid-cols-[9.5rem_11rem_10rem_1fr_5rem_13rem] lg:items-center">
        <span className="text-xs text-slate-500 lg:text-sm lg:text-slate-600">{time(e.ts)}</span>
        <span className="justify-self-end lg:order-none lg:justify-self-auto">
          <span className="lg:hidden"><Decision denied={denied} /></span>
          <span className="hidden truncate font-mono text-xs text-slate-700 lg:inline">{e.principal}</span>
        </span>
        <span className="col-span-2 flex flex-wrap items-center gap-2 lg:col-span-1">
          <span className="font-mono text-[13px] font-semibold">{e.tool}</span>
          {e.firstUse && <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[11px] font-semibold text-amber-800">First use</span>}
          <span className="font-mono text-xs text-slate-500 lg:hidden">{e.principal}</span>
        </span>
        <span className="col-span-2 truncate font-mono text-xs text-slate-500 lg:col-span-1">{summarize(e)}</span>
        <span className="hidden lg:block"><Decision denied={denied} /></span>
        <span className="col-span-2 truncate font-mono text-xs text-slate-500 lg:col-span-1"><span className="lg:hidden">rule: </span>{e.ruleId}</span>
      </button>
      {open && (
        <div className="space-y-3 border-t border-slate-100 bg-slate-50/70 px-4 py-4 text-sm">
          <dl className="grid grid-cols-[7rem_1fr] gap-x-3 gap-y-1.5 text-xs">
            <dt className="text-slate-500">Identity</dt><dd className="font-mono">{e.principal} <span className="text-slate-500">({e.credential === "user-token" ? "borrowed user token" : "agent's own identity"})</span></dd>
            <dt className="text-slate-500">Run</dt><dd><a href={`/audit?run=${encodeURIComponent(e.runId)}`} className="font-mono text-indigo-600 hover:underline">{e.runId}</a></dd>
            <dt className="text-slate-500">Matched rule</dt><dd className="font-mono">{e.ruleId}{e.ruleId === "default-deny" && <span className="font-sans text-slate-500"> (no rule allows this call)</span>}</dd>
            <dt className="text-slate-500">Logged</dt><dd>{new Date(e.ts).toISOString()} · entry #{e.id}</dd>
          </dl>
          <pre className="overflow-x-auto whitespace-pre-wrap break-words rounded-lg bg-slate-900 p-3 font-mono text-xs leading-relaxed text-slate-100">{JSON.stringify(e.args, null, 2)}</pre>
        </div>
      )}
    </li>
  );
}

function Decision({ denied }: { denied: boolean }) {
  return (
    <span className={`rounded px-1.5 py-0.5 text-[11px] font-bold tracking-wide ${denied ? "bg-emerald-600 text-white" : "bg-slate-200 text-slate-700"}`}>
      {denied ? "DENY" : "ALLOW"}
    </span>
  );
}

function Stat({ label, value, tone, onClick, active }: { label: string; value?: number; tone?: "emerald" | "amber"; onClick: () => void; active: boolean }) {
  const color = tone === "emerald" ? "text-emerald-700" : tone === "amber" ? "text-amber-700" : "text-slate-900";
  return (
    <button onClick={onClick} className={`rounded-xl border bg-white p-4 text-left shadow-sm transition hover:border-slate-300 ${active ? "border-indigo-400 ring-2 ring-indigo-100" : "border-slate-200"}`}>
      <p className="text-xs font-medium text-slate-500">{label}</p>
      <p className={`mt-1 text-2xl font-semibold tabular-nums ${color}`}>{value ?? "–"}</p>
    </button>
  );
}

function Select({ label, value, onChange, options }: { label: string; value?: string; onChange: (v: string | undefined) => void; options: [string, string][] }) {
  return (
    <label className="flex min-w-[8rem] flex-col gap-1 text-xs font-medium text-slate-500">
      {label}
      <select value={value ?? ""} onChange={(e) => onChange(e.target.value || undefined)} className="h-9 max-w-[13rem] rounded-lg border border-slate-300 bg-white px-2 text-sm text-slate-800">
        <option value="">All</option>
        {options.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
      </select>
    </label>
  );
}

function summarize(e: AuditEntry) {
  const a = e.args;
  if (typeof a.sql === "string") return a.sql;
  if (e.tool === "slack_post_message") return `${a.channel} · ${String(a.text ?? "").slice(0, 60)}`;
  return Object.entries(a).map(([k, v]) => `${k}=${typeof v === "string" ? v : JSON.stringify(v)}`).join("  ");
}

function runLabel(r: { runId: string; ts: string; principal: string }) {
  const kind = r.runId.startsWith("history") ? "History" : r.runId.startsWith("live") ? "Live" : "Replay";
  return `${kind} · ${r.principal.split(":")[1]} · ${new Date(r.ts).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}`;
}

// Keeps a run linked from the demo page selectable even when it is older than the 30 listed.
function withCurrent(options: [string, string][], current?: string): [string, string][] {
  return current && !options.some(([v]) => v === current) ? [[current, current], ...options] : options;
}
