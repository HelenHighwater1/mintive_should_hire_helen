export function Nav({ current }: { current: "demo" | "audit" }) {
  const link = (href: string, label: string, active: boolean) => (
    <a
      href={href}
      aria-current={active ? "page" : undefined}
      className={`rounded-md px-3 py-1.5 text-sm font-medium transition ${active ? "bg-slate-900 text-white" : "text-slate-600 hover:bg-slate-200/70 hover:text-slate-900"}`}
    >
      {label}
    </a>
  );
  return (
    <nav className="mb-8 flex items-center gap-1">
      {link("/", "Blast-radius demo", current === "demo")}
      {link("/audit", "Audit log", current === "audit")}
    </nav>
  );
}
