import Link from "next/link";
import type { LucideIcon } from "lucide-react";
import { Camera, CheckCircle2, CircleAlert, CircleDashed, Clock3, Droplets, ListChecks, Sparkles, Thermometer, Truck } from "lucide-react";
import { dailyStatus, type DailyGrid, type DailyModule, type TaskCounter } from "@/lib/services/haccp-daily";
import { cn } from "@/components/ui/cn";

/**
 * Tuiles HACCP en couleurs (v0.193) : un coup d'œil suffit pour savoir où on en est.
 * Vert = fait, orange = commencé, rouge = rien de fait alors que c'est attendu, gris = rien de prévu.
 * Les couleurs d'état viennent du système ALTAIR (succès, alerte, danger) ; chaque module garde sa pastille de couleur.
 */
export type TileStatus = "complet" | "partiel" | "rien" | "info" | "ferme";

export const MODULE_TILES: { module: DailyModule; title: string; path: string; unit: string; icon: LucideIcon; chip: string }[] = [
  { module: "temperatures", title: "Températures", path: "/haccp/releves", unit: "relevé(s)", icon: Thermometer, chip: "bg-rose-500/15 text-rose-700" },
  { module: "receptions", title: "Contrôle à réception", path: "/haccp/receptions/nouvelle", unit: "livraison(s) contrôlée(s)", icon: Truck, chip: "bg-indigo-500/15 text-indigo-700" },
  { module: "nettoyage", title: "Plan de nettoyage", path: "/haccp/nettoyage", unit: "poste(s)", icon: Sparkles, chip: "bg-emerald-500/15 text-emerald-700" },
  { module: "tracabilite", title: "Traçabilité", path: "/haccp/tracabilite", unit: "étiquette(s)", icon: Camera, chip: "bg-sky-500/15 text-sky-700" },
  { module: "checklists", title: "Listes de contrôle", path: "/haccp/checklists", unit: "liste(s)", icon: ListChecks, chip: "bg-violet-500/15 text-violet-700" },
  { module: "huiles", title: "Huiles de friture", path: "/haccp/huiles", unit: "contrôle(s)", icon: Droplets, chip: "bg-amber-500/15 text-amber-700" },
];

const STATUS: Record<TileStatus, { card: string; bar: string; pill: string; icon: LucideIcon }> = {
  complet: { card: "border-success/35 bg-success/[0.06]", bar: "bg-success", pill: "bg-success text-white", icon: CheckCircle2 },
  partiel: { card: "border-warning/40 bg-warning/[0.06]", bar: "bg-warning", pill: "bg-warning text-white", icon: Clock3 },
  rien: { card: "border-danger/40 bg-danger/[0.06]", bar: "bg-danger", pill: "bg-danger text-white", icon: CircleAlert },
  info: { card: "border-border bg-surface", bar: "bg-border-strong", pill: "bg-surface-3 text-fg", icon: CircleDashed },
  ferme: { card: "border-border bg-surface", bar: "bg-border", pill: "bg-surface-3 text-muted", icon: CircleDashed },
};

/** Texte de la pastille d'état : court, lisible de loin. */
export function statusLabel(st: TileStatus, done: number, expected: number | null, unit: string): string {
  if (st === "ferme") return "Fermé aujourd'hui";
  if (st === "complet") return expected && expected > 1 ? `Fait · ${expected}/${expected}` : "Fait";
  const what = unit.startsWith("livraison") ? " livraisons" : " faits";
  if (st === "partiel") return `${Math.min(done, expected ?? done)}/${expected}${what}`;
  if (st === "rien") return `À faire · 0/${expected}`;
  return done ? `${done} ${unit} aujourd'hui` : "Rien de prévu";
}

/** État d'aujourd'hui d'un module, d'après la grille jour par jour (dernière colonne = aujourd'hui). */
export function todayCells(grid: DailyGrid) {
  const i = Math.max(0, grid.days.findIndex((d) => d.today));
  const idx = grid.days[i]?.today ? i : grid.days.length - 1;
  const open = grid.days[idx]?.open ?? true;
  return new Map(grid.rows.map((r) => {
    const c = r.cells[idx] ?? { done: 0, expected: null };
    return [r.module, { ...c, status: dailyStatus(c, open) as TileStatus }] as const;
  }));
}

export function ModuleTiles({ grid, query, large = false }: { grid: DailyGrid; query: string; large?: boolean }) {
  const cells = todayCells(grid);
  return (
    <section aria-label="Modules HACCP" className={cn("grid gap-3", large ? "grid-cols-2 lg:grid-cols-3" : "grid-cols-2 md:grid-cols-3 xl:grid-cols-6")}>
      {MODULE_TILES.map((t) => {
        const c = cells.get(t.module) ?? { done: 0, expected: null, status: "info" as TileStatus };
        const st = STATUS[c.status];
        const pct = c.expected ? Math.min(100, Math.round((c.done / c.expected) * 100)) : c.done ? 100 : 0;
        return (
          <Link key={t.module} href={`${t.path}${query}`} data-module-tile={t.module} data-status={c.status}
            className={cn("lift relative flex flex-col justify-between overflow-hidden rounded-2xl border p-4 shadow-xs touch-manipulation", large ? "min-h-40" : "min-h-32", st.card)}>
            <span className="flex items-start justify-between gap-2">
              <span className={cn("grid shrink-0 place-items-center rounded-2xl", large ? "h-14 w-14" : "h-11 w-11", t.chip)}><t.icon className={large ? "h-7 w-7" : "h-5 w-5"} aria-hidden /></span>
              <st.icon className={cn("h-5 w-5", c.status === "complet" ? "text-success" : c.status === "partiel" ? "text-warning" : c.status === "rien" ? "text-danger" : "text-muted")} aria-hidden />
            </span>
            <span className="mt-3 block">
              <span className={cn("block font-semibold leading-tight", large ? "text-lg" : "text-base")}>{t.title}</span>
              <span className={cn("mt-1.5 inline-flex rounded-full px-2.5 py-0.5 text-xs font-semibold", st.pill)}>{statusLabel(c.status, c.done, c.expected, t.unit)}</span>
            </span>
            <span className="absolute inset-x-0 bottom-0 h-1.5 bg-black/5" aria-hidden><span className={cn("block h-full", st.bar)} style={{ width: `${pct}%` }} /></span>
          </Link>
        );
      })}
    </section>
  );
}

/** Bandeau du jour : le pourcentage fait, en grand, et une phrase simple. */
export function DayBanner({ counter, establishment }: { counter: TaskCounter; establishment: string }) {
  const pct = counter.expected ? Math.min(100, Math.round((counter.done / counter.expected) * 100)) : null;
  const left = Math.max(0, counter.expected - counter.done);
  const tone = pct === null ? "info" : pct >= 100 ? "complet" : counter.done > 0 ? "partiel" : "rien";
  const ring = tone === "complet" ? "var(--success)" : tone === "partiel" ? "var(--warning)" : tone === "rien" ? "var(--danger)" : "var(--border-strong)";
  const message = pct === null ? "Aucune tâche HACCP prévue aujourd'hui : ajoutez vos équipements, votre plan de nettoyage et vos listes de contrôle."
    : pct >= 100 ? "Tout est fait pour aujourd'hui. Bravo à l'équipe."
    : `Il reste ${left} tâche(s) à faire aujourd'hui.`;
  return (
    <section aria-label="Journée HACCP" data-day-banner={tone} className="flex items-center gap-4 rounded-2xl border border-border bg-surface p-4 shadow-xs sm:gap-6 sm:p-5">
      <div className="relative grid h-20 w-20 shrink-0 place-items-center rounded-full sm:h-24 sm:w-24"
        style={{ background: `conic-gradient(${ring} ${(pct ?? 0) * 3.6}deg, var(--surface-2) 0deg)` }} aria-hidden>
        <span className="grid h-[calc(100%-14px)] w-[calc(100%-14px)] place-items-center rounded-full bg-surface text-xl font-semibold num">{pct === null ? "–" : `${pct}%`}</span>
      </div>
      <div className="min-w-0">
        <p className="text-xs uppercase tracking-[0.2em] text-muted">HACCP du jour · {establishment}</p>
        <p className="mt-1 text-lg font-semibold leading-snug">{message}</p>
        {counter.expected > 0 && <p className="text-sm text-muted">{counter.done} faite(s) sur {counter.expected}</p>}
      </div>
    </section>
  );
}
