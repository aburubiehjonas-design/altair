import Link from "next/link";
import { Camera, ClipboardList, Printer, Droplets, Flame, ListChecks, ShieldAlert, Sparkles, Thermometer, Truck } from "lucide-react";
import type { AccessContext } from "@/lib/auth/permissions";
import { haccpDailyGrid, taskCounters, type TaskCounter } from "@/lib/services/haccp-daily";
import { openCorrectiveCount } from "@/lib/services/haccp-corrective";
import { cn } from "@/components/ui/cn";

/**
 * Accueil de la tablette HACCP (v0.160) : le nom de l'établissement, les compteurs de tâches
 * Aujourd'hui / Semaine / Mois et une grande tuile par module, à toucher avec le doigt.
 */
export async function TabletHome({ ctx, establishmentId, establishmentName }: { ctx: AccessContext; establishmentId: string; establishmentName: string }) {
  const [grid, ca] = await Promise.all([haccpDailyGrid(ctx, establishmentId, { days: 31 }), openCorrectiveCount(ctx, establishmentId)]);
  const today = grid.days.find((d) => d.today)?.day ?? grid.days[grid.days.length - 1]!.day;
  const c = taskCounters(grid, today);
  const iToday = grid.days.findIndex((d) => d.day === today);
  const cell = (m: string) => grid.rows.find((r) => r.module === m)?.cells[iToday];
  const hint = (m: string, unit: string) => {
    const x = cell(m);
    if (!x) return "";
    return x.expected ? `${Math.min(x.done, x.expected)}/${x.expected} ${unit} aujourd'hui` : `${x.done} ${unit} aujourd'hui`;
  };
  const q = `?e=${establishmentId}`;
  const tiles = [
    { href: `/haccp/tracabilite${q}`, title: "Traçabilité", hint: hint("tracabilite", "étiquette(s)"), icon: Camera, tone: "bg-sky-500/15 text-sky-600 dark:text-sky-300" },
    { href: `/haccp/releves${q}`, title: "Températures", hint: hint("temperatures", "relevé(s)"), icon: Thermometer, tone: "bg-rose-500/15 text-rose-600 dark:text-rose-300" },
    { href: `/haccp/nettoyage${q}`, title: "Plan de nettoyage", hint: hint("nettoyage", "poste(s)"), icon: Sparkles, tone: "bg-emerald-500/15 text-emerald-600 dark:text-emerald-300" },
    { href: `/haccp/checklists${q}`, title: "Checklist", hint: hint("checklists", "check-list(s)"), icon: ListChecks, tone: "bg-violet-500/15 text-violet-600 dark:text-violet-300" },
    { href: `/haccp/huiles${q}`, title: "Huiles", hint: hint("huiles", "contrôle(s)"), icon: Droplets, tone: "bg-amber-500/15 text-amber-600 dark:text-amber-300" },
  ];
  const more = [
    { href: `/haccp/receptions/nouvelle${q}`, title: "Réception", icon: Truck },
    { href: `/haccp/etiquettes${q}`, title: "Étiquettes", icon: Printer },
    { href: `/haccp/temperatures-produit${q}`, title: "T° produit", icon: Flame },
    { href: `/haccp/actions-correctives${q}`, title: ca.open ? `Actions correctives (${ca.open})` : "Actions correctives", icon: ShieldAlert },
  ];
  return (
    <div className="space-y-6" data-tablet-home>
      <div>
        <p className="text-xs uppercase tracking-[0.2em] text-muted">HACCP</p>
        <h1 className="text-2xl font-semibold">{establishmentName}</h1>
      </div>
      <section aria-label="Tâches">
        <div className="mb-2 flex items-center gap-2 text-sm font-semibold"><ClipboardList className="h-4 w-4" aria-hidden />Tâches</div>
        <div className="grid grid-cols-3 gap-3">
          <Counter label="Aujourd'hui" c={c.today} />
          <Counter label="Semaine" c={c.week} />
          <Counter label="Mois" c={c.month} />
        </div>
      </section>
      <section aria-label="Modules" className="grid grid-cols-2 gap-3 lg:grid-cols-3">
        {tiles.map((t) => (
          <Link key={t.title} href={t.href} className="lift flex min-h-36 flex-col justify-between rounded-2xl border border-border bg-surface p-4 shadow-xs touch-manipulation">
            <span className={cn("grid h-14 w-14 place-items-center rounded-2xl", t.tone)}><t.icon className="h-7 w-7" aria-hidden /></span>
            <span><span className="block text-lg font-semibold">{t.title}</span>{t.hint && <span className="block text-xs text-muted">{t.hint}</span>}</span>
          </Link>
        ))}
      </section>
      <section aria-label="Autres contrôles" className="grid gap-2 sm:grid-cols-3">
        {more.map((t) => (
          <Link key={t.href} href={t.href} className="flex items-center gap-3 rounded-xl border border-border bg-surface px-4 py-3 text-sm font-medium shadow-xs hover:border-border-strong hover:bg-surface-2 touch-manipulation">
            <t.icon className="h-5 w-5 text-accent" aria-hidden />{t.title}
          </Link>
        ))}
      </section>
    </div>
  );
}

function Counter({ label, c }: { label: string; c: TaskCounter }) {
  const pct = c.expected ? Math.round((c.done / c.expected) * 100) : 0;
  const bar = !c.expected ? "bg-border" : c.done >= c.expected ? "bg-success" : c.done > 0 ? "bg-warning" : "bg-danger";
  return (
    <div className="rounded-2xl border border-border bg-surface p-3 shadow-xs" data-counter={label}>
      <p className="text-xs text-muted">{label}</p>
      <p className="num text-xl font-semibold">{c.expected ? <>{c.done}<span className="text-sm font-normal text-muted">/{c.expected}</span></> : <span className="text-sm font-normal text-muted">Rien de prévu</span>}</p>
      <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-surface-2" aria-hidden><div className={cn("h-full rounded-full", bar)} style={{ width: `${Math.min(pct, 100)}%` }} /></div>
    </div>
  );
}
