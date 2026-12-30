/** Panneau des chiffres du planning : ventes du jour, période suivie et objectifs modifiables sur place. */
import { useRef, useState, useTransition } from "react";
import { useChanged } from "@/lib/react/use-changed";
import { useRouter } from "next/navigation";
import { cn } from "@/components/ui/cn";
import { gesteSansCoupure } from "@/lib/web/coupure-reseau";
import { saveDayBudgetValuesAction, savePlanningObjectivesAction } from "@/app/(app)/planning/strip-actions";
import { SOURCE, num, type Cell, type DockProps } from "./stats-dock-commun";

/** « lundi 21 décembre » : la synthèse vocale lisait « 2026-12-21 » (C12-151). */
const jourEnLettres = (iso: string) =>
  new Date(`${iso}T12:00:00Z`)
    .toLocaleDateString("fr-FR", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" })
    .replace(/ 1 /, " 1er ");

/** Ventes budgétées du jour, saisies directement dans la case (vide = calcul automatique : semaine, prévision, mois, N-1). */
export function BudgetInput({
  establishmentId,
  monday,
  dayInputs,
  date,
  cell,
}: DockProps & { date: string; cell: Cell }) {
  const router = useRouter();
  const saved = dayInputs[date] ? num(dayInputs[date]!) : "";
  const [v, setV] = useState(saved);
  const [err, setErr] = useState<string | null>(null);
  const [pending, start] = useTransition();
  if (useChanged(saved)) setV(saved);
  // Échap : la sortie de la case qui suit ne doit pas enregistrer ce qui vient d'être abandonné (C02-143).
  const dropped = useRef(false);
  const save = () => {
    if (dropped.current || v.trim() === saved) {
      dropped.current = false;
      setErr(null);
      return;
    }
    start(async () => {
      const r = await gesteSansCoupure(saveDayBudgetValuesAction(establishmentId, monday, { [date]: v.trim() }));
      if (!r.ok) {
        // La saisie reste : une coupure ou une faute de frappe ne fait pas retaper le montant.
        setErr(r.message);
      } else {
        setErr(null);
        router.refresh();
      }
    });
  };
  const auto = saved || !cell.budget ? "" : cell.budget.source === "ferme" ? "Fermé" : num(cell.budget.value);
  return (
    <label
      className="relative mx-auto block max-w-[140px]"
      title={
        cell.budget && !saved
          ? `Calcul automatique (${SOURCE[cell.budget.source]}) : saisissez un montant pour le remplacer`
          : "Ventes budgétées du jour (vide = calcul automatique)"
      }
    >
      <span className="sr-only">Ventes budgétées du {jourEnLettres(date)}</span>
      <input
        value={v}
        onChange={(e) => setV(e.target.value)}
        onBlur={save}
        onKeyDown={(e) => {
          if (e.key === "Enter") (e.target as HTMLInputElement).blur();
          if (e.key === "Escape") {
            dropped.current = true;
            setV(saved);
            (e.target as HTMLInputElement).blur();
          }
        }}
        inputMode="decimal"
        placeholder={auto || "Donnée manquante"}
        disabled={pending}
        data-budget-input={date}
        className={cn(
          "num h-7 w-full rounded-lg border border-border bg-surface pl-2 pr-6 text-center text-xs text-fg placeholder:text-muted/80 focus:border-accent focus:outline-none",
          pending && "opacity-60",
          err && "border-danger",
        )}
      />
      <span aria-hidden className="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 text-xs text-muted">
        €
      </span>
      {err && (
        <span className="mt-0.5 block text-xs text-danger" role="alert">
          {err}
        </span>
      )}
    </label>
  );
}

export type GoalField =
  | "weekSalesHt"
  | "maxWeeklyHours"
  | "minProductivityHt"
  | "maxWeeklyCost"
  | "maxCostPct"
  | "maxMonthlyHours"
  | "maxMonthlyCost";

/** Choix de la période suivie : semaine ou mois (enregistré pour le restaurant par un responsable). */
export function PeriodSwitch({ establishmentId, monday, weekNumber, period, month, canManage }: DockProps) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [err, setErr] = useState<string | null>(null);
  const set = (v: "semaine" | "mois") => {
    if (v === period || !canManage) return;
    start(async () => {
      const r = await gesteSansCoupure(savePlanningObjectivesAction(establishmentId, monday, { objectivePeriod: v }));
      setErr(r.ok ? null : r.message);
      if (r.ok) router.refresh();
    });
  };
  const seg = (on: boolean) =>
    cn(
      "rounded-full px-2 py-0.5 text-xs",
      on ? "bg-fg font-semibold text-bg" : "text-muted hover:text-fg",
      !canManage && !on && "pointer-events-none opacity-50",
    );
  return (
    <span
      className={cn(
        "inline-flex items-center gap-0.5 rounded-full border border-border p-0.5",
        pending && "opacity-60",
      )}
      role="group"
      aria-label="Objectifs suivis à la semaine ou au mois"
      data-period={period}
    >
      <button
        type="button"
        onClick={() => set("semaine")}
        aria-pressed={period === "semaine"}
        className={seg(period === "semaine")}
        data-period-set="semaine"
      >
        Semaine {weekNumber}
      </button>
      <button
        type="button"
        onClick={() => set("mois")}
        aria-pressed={period === "mois"}
        className={seg(period === "mois")}
        data-period-set="mois"
      >
        {period === "mois" && month ? month.label : "Mois"}
      </button>
      {err && (
        <span className="px-1 text-xs text-danger" role="alert">
          {err}
        </span>
      )}
    </span>
  );
}

/**
 * Objectif modifiable sur place (v0.690) : « / 866h40 max » souligné en pointillés à côté de la valeur ; un clic ouvre une
 * petite case, le montant s'enregistre à la sortie (ou Entrée), en vigueur à partir de la semaine affichée.
 */
export function GoalInput({
  establishmentId,
  monday,
  weekNumber,
  field,
  label,
  suffix,
  value,
  example,
  shown,
}: {
  establishmentId: string;
  monday: string;
  weekNumber: number;
  field: GoalField;
  label: string;
  suffix: string;
  value: string | null;
  example: string;
  /** Objectif affiché (« 866h40 », « 9 000,00 € ») ; vide : « fixer un max ». */
  shown: string | null;
}) {
  const router = useRouter();
  const saved = value ? num(value) : "";
  const [v, setV] = useState(saved);
  const [open, setOpen] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [pending, start] = useTransition();
  if (useChanged(saved)) setV(saved);
  const save = () => {
    setOpen(false);
    if (v.trim() === saved || !v.trim()) {
      setV(saved);
      setErr(null);
      return;
    }
    start(async () => {
      const r = await gesteSansCoupure(savePlanningObjectivesAction(establishmentId, monday, { [field]: v.trim() }));
      if (!r.ok) {
        // La saisie reste : une coupure ou une faute de frappe ne fait pas retaper le montant.
        setErr(r.message);
      } else {
        setErr(null);
        router.refresh();
      }
    });
  };
  const title =
    field === "weekSalesHt"
      ? `Ventes prévues de la semaine ${weekNumber}, réparties sur les jours sans montant saisi. Cliquer pour modifier.`
      : field === "maxWeeklyHours" || field === "maxMonthlyHours"
        ? `Le plus petit entre l'objectif d'heures et ventes ÷ productivité minimale ; en vigueur à partir de la semaine ${weekNumber}. Cliquer pour modifier.`
        : `Objectif en vigueur à partir de la semaine ${weekNumber} (les semaines passées gardent le leur). Cliquer pour modifier.`;
  return (
    <span className="text-[0.6875rem] font-normal text-muted" data-goal-wrap={field}>
      {open ? (
        <label className="inline-flex items-center gap-1">
          <span>{label}</span>
          <span className="relative">
            <input
              autoFocus
              value={v}
              onChange={(e) => setV(e.target.value)}
              onBlur={save}
              onKeyDown={(e) => {
                if (e.key === "Enter") (e.target as HTMLInputElement).blur();
                if (e.key === "Escape") {
                  setV(saved);
                  setOpen(false);
                }
              }}
              inputMode="decimal"
              placeholder={example}
              disabled={pending}
              data-goal={field}
              aria-label={`${label} (${suffix})`}
              className="num h-6 w-[84px] rounded-md border border-accent bg-surface pl-1.5 pr-7 text-xs font-semibold text-fg placeholder:font-normal placeholder:text-muted/60 focus:outline-none"
            />
            <span aria-hidden className="pointer-events-none absolute right-1.5 top-1/2 -translate-y-1/2 text-xs">
              {suffix}
            </span>
          </span>
        </label>
      ) : (
        <button
          type="button"
          onClick={() => setOpen(true)}
          title={title}
          data-goal-edit={field}
          className={cn(
            "whitespace-nowrap underline decoration-dotted underline-offset-2 hover:text-accent",
            pending && "opacity-60",
            err && "text-danger",
          )}
        >
          {shown
            ? `/ ${shown} ${label}`
            : `fixer ${label === "prévues" ? "les ventes" : `un ${label.replace(".", "")}`}`}
        </button>
      )}
      {err && (
        <span className="mt-0.5 block text-xs text-danger" role="alert">
          {err}
        </span>
      )}
    </span>
  );
}
