import Link from "next/link";
import type { LucideIcon } from "lucide-react";
import {
  Camera,
  CheckCircle2,
  CircleAlert,
  CircleDashed,
  Clock3,
  Droplets,
  ListChecks,
  Sparkles,
  Thermometer,
  Truck,
} from "lucide-react";
import { dailyStatus, type DailyGrid, type DailyModule } from "@/lib/services/haccp/haccp-daily";
import { cn } from "@/components/ui/cn";
import type { NowKind, NowTask } from "@/lib/haccp/now";
import { pluriel } from "@/lib/format/pluriel";

/**
 * Tuiles HACCP en couleurs (v0.193) : un coup d'œil suffit pour savoir où on en est.
 * Vert = fait, orange = commencé, rouge = rien de fait alors que c'est attendu, gris = rien de prévu.
 * Les couleurs d'état viennent du système ALTAIR (succès, alerte, danger) ; chaque module garde sa pastille de couleur.
 */
export type TileStatus = "complet" | "partiel" | "rien" | "info" | "ferme";

/** Une seule couleur pour l'HACCP (H-22, audit v0.429) : l'état se lit à la pastille, pas à l'icône. */
const HACCP_CHIP = "bg-emerald-600/12 text-emerald-700";

export const MODULE_TILES: {
  module: DailyModule;
  title: string;
  path: string;
  /** Page de consultation pour un accès en lecture seule (AP-10) : la page de saisie lui serait refusée. */
  readPath?: string;
  unit: string;
  icon: LucideIcon;
  chip: string;
}[] = [
  {
    module: "temperatures",
    title: "Températures",
    path: "/haccp/releves",
    readPath: "/haccp/temperatures",
    unit: "relevé",
    icon: Thermometer,
    chip: HACCP_CHIP,
  },
  {
    module: "receptions",
    title: "Livraisons",
    path: "/haccp/receptions/nouvelle",
    readPath: "/haccp/receptions",
    unit: "livraison contrôlée",
    icon: Truck,
    chip: HACCP_CHIP,
  },
  {
    module: "nettoyage",
    title: "Nettoyage",
    path: "/haccp/nettoyage",
    unit: "poste",
    icon: Sparkles,
    chip: HACCP_CHIP,
  },
  {
    module: "tracabilite",
    title: "Traçabilité",
    path: "/haccp/tracabilite",
    unit: "étiquette",
    icon: Camera,
    chip: HACCP_CHIP,
  },
  {
    module: "checklists",
    title: "Contrôles",
    path: "/haccp/checklists",
    unit: "liste",
    icon: ListChecks,
    chip: HACCP_CHIP,
  },
  { module: "huiles", title: "Huiles", path: "/haccp/huiles", unit: "contrôle", icon: Droplets, chip: HACCP_CHIP },
];

/**
 * Couleurs d'état franches (H-21, audit v0.429) : carte blanche, bord et pastille pleine verte, orange ou rouge,
 * lisibles à deux mètres. Plus de fond teinté (il donnait du beige et un orange qui se lisait marron).
 */
const STATUS: Record<TileStatus, { card: string; bar: string; pill: string; icon: LucideIcon; ink: string }> = {
  complet: {
    card: "border-2 border-green-700/50 bg-surface",
    bar: "bg-green-700",
    pill: "bg-green-700 text-white",
    icon: CheckCircle2,
    ink: "text-green-700",
  },
  partiel: {
    card: "border-2 border-orange-700/55 bg-surface",
    bar: "bg-orange-700",
    pill: "bg-orange-700 text-white",
    icon: Clock3,
    ink: "text-orange-700",
  },
  rien: {
    card: "border-2 border-red-600/60 bg-surface",
    bar: "bg-red-600",
    pill: "bg-red-600 text-white",
    icon: CircleAlert,
    ink: "text-red-600",
  },
  info: {
    card: "border border-border bg-surface",
    bar: "bg-border-strong",
    pill: "bg-surface-3 text-fg",
    icon: CircleDashed,
    ink: "text-muted",
  },
  ferme: {
    card: "border border-border bg-surface",
    bar: "bg-border",
    pill: "bg-surface-3 text-muted",
    icon: CircleDashed,
    ink: "text-muted",
  },
};

/** Module de la tuile pour chaque type de tâche de « À faire maintenant ». */
const NOW_MODULE: Record<NowKind, DailyModule> = {
  releve: "temperatures",
  nettoyage: "nettoyage",
  liste: "checklists",
  reception: "receptions",
};

/** Modules qui ont au moins une tâche dont l'heure limite est passée (src/lib/haccp/now.ts). */
export function lateModules(tasks: readonly Pick<NowTask, "kind" | "state">[]): Set<DailyModule> {
  return new Set(tasks.filter((t) => t.state === "en_retard").map((t) => NOW_MODULE[t.kind]));
}

/**
 * Couleur affichée d'une tuile (HX-21 + UX-A3, audit v0.610) : le rouge est réservé au retard. Tant que l'heure limite
 * n'est pas passée, une tuile « à faire » est ambre, même si rien n'est encore fait. Sans information de retard
 * (`late` absent), on garde l'ancien comportement.
 */
export function tileTone(status: TileStatus, late: boolean | undefined): TileStatus {
  if (late === undefined) return status;
  if (status === "rien" || status === "partiel") return late ? "rien" : "partiel";
  return status;
}

/** Texte de la pastille d'état : court, lisible de loin. */
export function statusLabel(st: TileStatus, done: number, expected: number | null, unit: string): string {
  if (st === "ferme") return "Fermé aujourd'hui";
  if (st === "complet") return expected && expected > 1 ? `Fait · ${expected}/${expected}` : "Fait";
  const what = unit.startsWith("livraison") ? " livraisons" : " faits";
  if (st === "partiel") return `${Math.min(done, expected ?? done)}/${expected}${what}`;
  if (st === "rien") return `À faire · 0/${expected}`;
  return done ? `${pluriel(done, unit)} aujourd'hui` : "Rien de prévu";
}

/** État d'aujourd'hui d'un module, d'après la grille jour par jour (dernière colonne = aujourd'hui). */
export function todayCells(grid: DailyGrid) {
  const i = Math.max(
    0,
    grid.days.findIndex((d) => d.today),
  );
  const idx = grid.days[i]?.today ? i : grid.days.length - 1;
  const open = grid.days[idx]?.open ?? true;
  return new Map(
    grid.rows.map((r) => {
      const c = r.cells[idx] ?? { done: 0, expected: null };
      return [r.module, { ...c, status: dailyStatus(c, open) as TileStatus }] as const;
    }),
  );
}

export function ModuleTiles({
  grid,
  query,
  large = false,
  hide,
  canRecord = true,
  late,
}: {
  grid: DailyGrid;
  query: string;
  large?: boolean;
  hide?: Set<DailyModule>;
  canRecord?: boolean;
  /** Modules en retard (lateModules) : rouge seulement pour eux, ambre pour le reste à faire. */
  late?: Set<DailyModule>;
}) {
  const cells = todayCells(grid);
  const tiles = MODULE_TILES.filter((t) => !hide?.has(t.module));
  return (
    <section
      aria-label="Modules HACCP"
      className={cn("grid gap-3", large ? "grid-cols-2 lg:grid-cols-3" : "grid-cols-2 md:grid-cols-3 xl:grid-cols-6")}
    >
      {tiles.map((t) => {
        const c = cells.get(t.module) ?? { done: 0, expected: null, status: "info" as TileStatus };
        const tone = tileTone(c.status, late ? late.has(t.module) : undefined);
        const st = STATUS[tone];
        const pct = c.expected ? Math.min(100, Math.round((c.done / c.expected) * 100)) : c.done ? 100 : 0;
        return (
          <Link
            key={t.module}
            href={`${canRecord ? t.path : (t.readPath ?? t.path)}${query}`}
            data-module-tile={t.module}
            data-status={c.status}
            data-tone={tone}
            className={cn(
              "lift relative flex flex-col justify-between overflow-hidden rounded-2xl p-3 shadow-xs sm:p-4 touch-manipulation",
              large ? "min-h-40" : "min-h-32",
              st.card,
            )}
          >
            <span className="flex items-start justify-between gap-2">
              <span
                className={cn(
                  "grid shrink-0 place-items-center rounded-2xl",
                  large ? "h-14 w-14" : "h-11 w-11",
                  t.chip,
                )}
              >
                <t.icon className={large ? "h-7 w-7" : "h-5 w-5"} aria-hidden />
              </span>
              <st.icon className={cn("h-6 w-6", st.ink)} aria-hidden />
            </span>
            <span className="mt-3 block">
              <span className={cn("block font-semibold leading-tight", large ? "text-lg" : "text-base")}>
                {t.title}
              </span>
              <span className={cn("mt-1.5 inline-flex rounded-full px-2.5 py-1 text-meta font-bold", st.pill)}>
                {statusLabel(c.status, c.done, c.expected, t.unit)}
              </span>
            </span>
            <span className="absolute inset-x-0 bottom-0 h-1.5 bg-black/5" aria-hidden>
              <span className={cn("block h-full", st.bar)} style={{ width: `${pct}%` }} />
            </span>
          </Link>
        );
      })}
    </section>
  );
}

/**
 * Tuiles sans objet pour cet établissement (H-02) : pas de friteuse ni de contrôle d'huile, pas de liste de contrôle.
 * Elles restent dans « Tout le HACCP ».
 */
export function unusedTiles(grid: DailyGrid, fryers: number): Set<DailyModule> {
  const none = (m: DailyModule) =>
    grid.rows.find((r) => r.module === m)?.cells.every((c) => !c.done && !c.expected) ?? true;
  const out = new Set<DailyModule>();
  if (!fryers && none("huiles")) out.add("huiles");
  if (none("checklists")) out.add("checklists");
  return out;
}
