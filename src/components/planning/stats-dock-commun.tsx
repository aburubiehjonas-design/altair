/** Panneau « Heures, coûts et productivité » : types, calculs de la vue et petits éléments (voir `stats-dock.tsx`). */
import { useEffect, useRef, useState, type ReactNode } from "react";
import { cn } from "@/components/ui/cn";
import { Money, formatEUR, type StripCell } from "@/lib/finance";

export type Cell = StripCell & { future?: boolean };
export interface DockStrip {
  days: (Cell & { date: string })[];
  week: Cell;
  warnings: string[];
}
export interface DockProps {
  title: string;
  weekNumber: number;
  establishmentId: string;
  monday: string;
  today: string;
  canManage: boolean;
  /** Coût d'un jour lisible (paie ou finance) ; sinon « Réservé » (chantier 13, C13-008). */
  laborSeen: boolean;
  budget: DockStrip;
  real: DockStrip;
  dayInputs: Record<string, string>;
  objectives: {
    maxCostPct: string | null;
    minProductivity: string | null;
    maxWeeklyHours: string | null;
    maxWeeklyCost: string | null;
    weekSales: string | null;
    maxMonthlyHours: string | null;
    maxMonthlyCost: string | null;
  };
  /** Période suivie (v0.375) et totaux du mois (seulement quand la période est « mois »). */
  period: "semaine" | "mois";
  month: { label: string; budget: Cell; real: Cell } | null;
  detailHref: string;
  realNote: string | null;
}

export const DAY3 = ["Lun", "Mar", "Mer", "Jeu", "Ven", "Sam", "Dim"];
export const eur = (v: string) => formatEUR(Money.of(v));
export const num = (v: string) => v.replace(/\.00$/, "").replace(".", ",");
export const SOURCE: Record<string, string> = {
  jour: "saisi",
  semaine: "CA prévu de la semaine réparti",
  prevision: "prévision ALTAIR",
  mois: "budget du mois ÷ jours d'ouverture",
  ferme: "jour de fermeture",
  "n-1": "ventes N-1 (même jour de semaine)",
  reel: "ventes de la caisse",
};

/** Ce que montre le panneau pour la vue choisie : jours, totaux, objectifs et couleurs. */
export function vueDuPanneau(p: DockProps, mode: "budget" | "reel") {
  const s = mode === "budget" ? p.budget : p.real;
  const monthly = p.period === "mois" && !!p.month;
  // Colonne de gauche : totaux de la semaine, ou du mois quand les objectifs sont suivis au mois.
  const w = monthly ? (mode === "reel" ? p.month!.real : p.month!.budget) : s.week;
  const maxH = monthly ? p.objectives.maxMonthlyHours : p.objectives.maxWeeklyHours;
  const maxC = monthly ? p.objectives.maxMonthlyCost : p.objectives.maxWeeklyCost;
  const per = monthly ? ` · ${p.month!.label.toLowerCase()}` : "";
  const tone = (ok: boolean | null) => (ok === null ? "text-fg" : ok ? "text-success" : "text-danger");
  const hoursOk = (c: Cell) => (c.maxMinutes === null || !c.plannedMinutes ? null : !c.overHours);
  const prodOk = (c: Cell) => (!p.objectives.minProductivity || !c.productivity ? null : !c.underProductivity);
  const pctOk = (c: Cell) => (!p.objectives.maxCostPct || !c.costPct ? null : !c.overCostPct);
  const reel = mode === "reel";
  // Cases d'objectifs (v0.375) : le responsable tape ses montants directement dans la colonne de la semaine.
  const edit = !reel && p.canManage;
  return { s, monthly, w, maxH, maxC, per, tone, hoursOk, prodOk, pctOk, reel, edit };
}
export type Vue = ReturnType<typeof vueDuPanneau>;

/**
 * En-tête de ligne (v0.690, maquette de Jonas du 20/12) : le libellé en entier, puis la valeur en gras, « / objectif » et la
 * pastille « supp. » sur la même ligne. L'objectif se modifie d'un clic sur son texte.
 */
export function RowHead({ label, children }: { label: string; children: ReactNode }) {
  return (
    <th scope="row" className="px-3 py-1.5 text-left align-middle font-normal">
      <span className="block text-[0.6875rem] leading-tight text-muted">{label}</span>
      <span className="mt-0.5 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-body font-bold leading-tight">
        {children}
      </span>
    </th>
  );
}
export const Sub = ({ children, title, inline }: { children: ReactNode; title?: string; inline?: boolean }) => (
  <span
    title={title}
    className={cn(
      inline ? "inline text-[0.6875rem]" : "block text-xs",
      "font-normal text-muted underline decoration-dotted underline-offset-2",
    )}
  >
    {children}
  </span>
);
export const Pill = ({ children }: { children: ReactNode }) => (
  <span className="whitespace-nowrap rounded-full bg-danger/10 px-2 py-px text-xs font-semibold text-danger">
    {children}
  </span>
);
export const Missing = () => <span className="text-xs font-normal text-muted">Donnée manquante</span>;

/** Valeur qui clignote quand elle change (modification d'un shift, d'un budget ou d'un objectif). */
export function Flash({ v, children, className }: { v: string; children: ReactNode; className?: string }) {
  const prev = useRef(v);
  const [on, setOn] = useState(false);
  useEffect(() => {
    if (prev.current === v) return;
    prev.current = v;
    setOn(true);
    const t = setTimeout(() => setOn(false), 1400);
    return () => clearTimeout(t);
  }, [v]);
  return (
    <span
      className={cn("num rounded px-0.5 transition-colors duration-700", on && "bg-wait-sun", className)}
      data-flash={on ? "1" : undefined}
    >
      {children}
    </span>
  );
}
