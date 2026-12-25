"use client";
/**
 * Panneau « Heures, coûts et productivité » sous la grille du planning (v0.361, demande du porteur du 12/12) :
 * il s'ouvre en bas de l'écran, à côté du planning (plus de fenêtre par-dessus), colonnes alignées sur les jours
 * de la grille. Chaque modification d'un shift rafraîchit la page : les chiffres changent aussitôt, la case modifiée
 * clignote et prend la couleur de l'objectif (vert = tenu, rouge = dépassé). Deux vues : Budget (prévu) et Réel.
 * Objectifs modifiables sur place : masse salariale max (% des ventes), productivité minimale, heures max de la semaine.
 */
import { useEffect, useRef, useState, useSyncExternalStore, useTransition, type ReactNode } from "react";
import { useChanged } from "@/lib/react/use-changed";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { BarChart3, ChevronDown, ChevronUp, Info, X } from "lucide-react";
import { cn } from "@/components/ui/cn";
import { Money, formatEUR, type StripCell } from "@/lib/finance";
import { fmtHours } from "@/lib/team/planning";
import { gesteSansCoupure } from "@/lib/web/coupure-reseau";
import { saveDayBudgetValuesAction, savePlanningObjectivesAction } from "@/app/(app)/planning/strip-actions";
import { pluriel } from "@/lib/format/pluriel";

/* ───────────── État ouvert / réduit / fermé, partagé entre le bouton de la barre et le panneau ───────────── */

type DockState = "ferme" | "ouvert" | "reduit";
const KEY = "altair.planning.panneau";
const listeners = new Set<() => void>();
const read = (): DockState => {
  try {
    const v = localStorage.getItem(KEY);
    return v === "ouvert" || v === "reduit" ? v : "ferme";
  } catch {
    return "ferme";
  }
};
const write = (v: DockState) => {
  try {
    localStorage.setItem(KEY, v);
  } catch {
    /* navigation privée */
  }
  listeners.forEach((l) => l());
};
const subscribe = (l: () => void) => {
  listeners.add(l);
  const storage = (e: StorageEvent) => {
    if (e.key === KEY) l();
  };
  window.addEventListener("storage", storage);
  return () => {
    listeners.delete(l);
    window.removeEventListener("storage", storage);
  };
};
const useDock = () => useSyncExternalStore(subscribe, read, () => "ferme" as DockState);

/** Écran bas : le panneau n'est plus collé, il s'ouvre sous la grille. On y amène l'écran, sinon rien ne semble se passer. */
const montrer = () =>
  requestAnimationFrame(() => {
    const dock = document.getElementById("planning-stats-dock");
    if (dock && getComputedStyle(dock).position === "static") dock.scrollIntoView({ block: "center" });
  });

/** Bouton de la barre du planning : ouvre ou ferme le panneau du bas. */
export function StatsDockToggle({ title }: { title: string }) {
  const state = useDock();
  const open = state !== "ferme";
  return (
    <button
      type="button"
      onClick={() => {
        write(open ? "ferme" : "ouvert");
        if (!open) montrer();
      }}
      aria-expanded={open}
      aria-controls="planning-stats-dock"
      aria-label={title}
      title={title}
      data-stats-toggle
      className={cn(
        "inline-flex h-10 min-w-9 items-center justify-center gap-1.5 rounded-btn border border-border bg-surface px-2 text-meta font-semibold text-fg shadow-xs hover:bg-surface-2",
        open && "border-accent bg-accent-soft text-accent",
      )}
    >
      <BarChart3 className="h-4 w-4" aria-hidden />
      {/* UX-38 (lot 4) : libellé court sur grand écran. */}
      <span className="hidden 2xl:inline" aria-hidden>
        Chiffres
      </span>
    </button>
  );
}

/* ───────────── Panneau ───────────── */

type Cell = StripCell & { future?: boolean };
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

const DAY3 = ["Lun", "Mar", "Mer", "Jeu", "Ven", "Sam", "Dim"];
const eur = (v: string) => formatEUR(Money.of(v));
const num = (v: string) => v.replace(/\.00$/, "").replace(".", ",");
const SOURCE: Record<string, string> = {
  jour: "saisi",
  semaine: "CA prévu de la semaine réparti",
  prevision: "prévision ALTAIR",
  mois: "budget du mois ÷ jours d'ouverture",
  ferme: "jour de fermeture",
  "n-1": "ventes N-1 (même jour de semaine)",
  reel: "ventes de la caisse",
};

export function PlanningStatsDock(p: DockProps) {
  const state = useDock();
  const [mode, setMode] = useState<"budget" | "reel">("budget");
  const body = useRef<HTMLDivElement>(null);

  // Défilement horizontal synchronisé avec la grille (petits écrans) : les colonnes restent sous les bons jours.
  useEffect(() => {
    const grid = document.querySelector("[data-planning-grid]")?.parentElement;
    const mine = body.current;
    if (!grid || !mine) return;
    let lock = false;
    const sync = (from: HTMLElement, to: HTMLElement) => () => {
      if (lock) return;
      lock = true;
      to.scrollLeft = from.scrollLeft;
      requestAnimationFrame(() => {
        lock = false;
      });
    };
    const a = sync(grid, mine),
      b = sync(mine, grid);
    mine.scrollLeft = grid.scrollLeft;
    grid.addEventListener("scroll", a, { passive: true });
    mine.addEventListener("scroll", b, { passive: true });
    return () => {
      grid.removeEventListener("scroll", a);
      mine.removeEventListener("scroll", b);
    };
  }, [state]);

  if (state === "ferme") return null;
  const s = mode === "budget" ? p.budget : p.real;
  const monthly = p.period === "mois" && !!p.month;
  // Colonne de gauche : totaux de la semaine, ou du mois quand les objectifs sont suivis au mois.
  const w = monthly ? (mode === "reel" ? p.month!.real : p.month!.budget) : s.week;
  const maxH = monthly ? p.objectives.maxMonthlyHours : p.objectives.maxWeeklyHours;
  const maxC = monthly ? p.objectives.maxMonthlyCost : p.objectives.maxWeeklyCost;
  const per = monthly ? ` · ${p.month!.label.toLowerCase()}` : "";
  const seg = (on: boolean) =>
    cn(
      "rounded-full px-3 py-1 text-xs font-semibold",
      on ? "bg-surface text-fg shadow-xs" : "text-muted hover:text-fg",
    );
  const tone = (ok: boolean | null) => (ok === null ? "text-fg" : ok ? "text-success" : "text-danger");
  const hoursOk = (c: Cell) => (c.maxMinutes === null || !c.plannedMinutes ? null : !c.overHours);
  const prodOk = (c: Cell) => (!p.objectives.minProductivity || !c.productivity ? null : !c.underProductivity);
  const pctOk = (c: Cell) => (!p.objectives.maxCostPct || !c.costPct ? null : !c.overCostPct);
  const reel = mode === "reel";
  // Cases d'objectifs (v0.375) : le responsable tape ses montants directement dans la colonne de la semaine.
  const edit = !reel && p.canManage;
  // v0.690 (maquette de Jonas du 20/12, « plus simple et propre ») : l'objectif se lit « / 866h40 max » à côté de la valeur
  // et se modifie d'un clic sur ce texte (plus de case toujours affichée).
  const goal = (
    field: GoalField,
    label: string,
    suffix: string,
    value: string | null,
    example: string,
    shown?: string | null,
  ) =>
    edit ? (
      <GoalInput
        shown={shown ?? null}
        establishmentId={p.establishmentId}
        monday={p.monday}
        weekNumber={p.weekNumber}
        field={field}
        label={label}
        suffix={suffix}
        value={value}
        example={example}
      />
    ) : null;

  return (
    <section
      id="planning-stats-dock"
      aria-label={p.title}
      data-stats-dock={mode}
      // Au doigt : 60 % de l'écran au plus, au-dessus des onglets ; il cachait toute la grille (audit 360°, chantier 11).
      className="sticky [@media(max-height:640px)]:static bottom-[var(--tabbar-h,0px)] z-20 mt-3 flex max-h-[60dvh] flex-col lg:pointer-fine:max-h-none rounded-t-tile border border-border bg-surface shadow-[0_-8px_24px_-16px_rgb(13_18_48/0.25)] print:hidden"
    >
      <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-border px-3 py-1.5">
        <div className="flex rounded-full bg-surface-3 p-0.5" role="tablist" aria-label="Prévu ou réel">
          <button
            type="button"
            role="tab"
            aria-selected={!reel}
            onClick={() => setMode("budget")}
            className={seg(!reel)}
            data-dock-mode="budget"
          >
            Budget
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={reel}
            onClick={() => setMode("reel")}
            className={seg(reel)}
            data-dock-mode="reel"
          >
            Réel
          </button>
        </div>
        <h2 className="text-lead font-semibold text-fg max-sm:sr-only">{p.title}</h2>
        {state === "reduit" && (
          <Summary c={w} reel={reel} tone={tone} hoursOk={hoursOk} prodOk={prodOk} pctOk={pctOk} />
        )}
        <div className="ml-auto flex items-center gap-1">
          <button
            type="button"
            onClick={() => write(state === "reduit" ? "ouvert" : "reduit")}
            aria-label={state === "reduit" ? "Agrandir le panneau" : "Réduire le panneau"}
            title={state === "reduit" ? "Agrandir" : "Réduire"}
            className="rounded-lg p-1.5 text-muted hover:bg-surface-2 hover:text-fg"
            data-dock-collapse
          >
            {state === "reduit" ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
          </button>
          <button
            type="button"
            onClick={() => write("ferme")}
            aria-label="Fermer le panneau"
            title="Fermer"
            className="rounded-lg p-1.5 text-muted hover:bg-surface-2 hover:text-fg"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>

      {state === "ouvert" && (
        <>
          <div ref={body} className="min-h-0 overflow-auto">
            <table className="w-full min-w-[1160px] table-fixed border-collapse text-xs" data-stats-table>
              <thead>
                <tr className="border-b border-border/60 text-xs text-muted">
                  <th className="w-56 px-3 py-1 text-left font-medium sm:w-72">
                    <PeriodSwitch {...p} />
                  </th>
                  {s.days.map((d, i) => (
                    <th key={d.date} className="border-l border-border/60 px-2 py-1 text-center font-medium">
                      <span
                        className={cn("rounded-full px-2 py-px", d.date === p.today && "bg-fg font-semibold text-bg")}
                      >
                        {DAY3[i]} {Number(d.date.slice(8, 10))}
                      </span>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="[&_td]:border-l [&_td]:border-border/60 [&_td]:px-2 [&_td]:py-1 [&_td]:text-center [&_tr]:border-b [&_tr]:border-border/60">
                <tr data-row="ventes">
                  <RowHead label={`${reel ? "Ventes réelles (HT)" : "Ventes budgétées (HT)"}${per}`}>
                    <Flash v={w.budget?.value ?? ""}>{w.budget ? eur(w.budget.value) : <Missing />}</Flash>
                    {!monthly &&
                      goal(
                        "weekSalesHt",
                        "prévues",
                        "€",
                        p.objectives.weekSales,
                        "35000",
                        p.objectives.weekSales ? eur(p.objectives.weekSales) : null,
                      )}
                  </RowHead>
                  {s.days.map((d) => (
                    <td key={d.date} className={cn(d.future && "text-muted/70")}>
                      {!reel && p.canManage ? (
                        <BudgetInput {...p} date={d.date} cell={d} />
                      ) : d.future ? (
                        "—"
                      ) : d.budget ? (
                        <span title={`Source : ${SOURCE[d.budget.source]}`}>
                          <Flash v={d.budget.value}>{eur(d.budget.value)}</Flash>
                        </span>
                      ) : (
                        <Missing />
                      )}
                    </td>
                  ))}
                </tr>
                <tr data-row="heures">
                  <RowHead label={`${reel ? "Heures travaillées" : "Heures planifiées"}`}>
                    <Flash v={String(w.plannedMinutes)} className={tone(hoursOk(w))}>
                      {fmtHours(w.plannedMinutes)}
                    </Flash>
                    {goal(
                      monthly ? "maxMonthlyHours" : "maxWeeklyHours",
                      "max",
                      "h",
                      maxH,
                      monthly ? "480" : "120",
                      w.maxMinutes !== null ? fmtHours(w.maxMinutes) : null,
                    )}
                    {!edit && w.maxMinutes !== null && (
                      <Sub
                        inline
                        title={
                          maxH
                            ? `Objectif : ${num(maxH)} h max sur ${monthly ? "le mois" : "la semaine"} (ou ventes ÷ productivité minimale, le plus petit)`
                            : "Ventes ÷ productivité minimale"
                        }
                      >
                        / {fmtHours(w.maxMinutes)} max
                      </Sub>
                    )}
                    {w.extraMinutes > 0 && <Pill>{fmtHours(w.extraMinutes)} supp.</Pill>}
                  </RowHead>
                  {s.days.map((d) => (
                    <td key={d.date} className={cn(d.future && "text-muted/70")}>
                      {d.future ? (
                        "—"
                      ) : (
                        <>
                          <Flash v={String(d.plannedMinutes)} className={cn("block font-medium", tone(hoursOk(d)))}>
                            {d.plannedMinutes ? fmtHours(d.plannedMinutes) : "—"}
                          </Flash>
                          {d.maxMinutes !== null && <Sub>{fmtHours(d.maxMinutes)} max</Sub>}
                        </>
                      )}
                    </td>
                  ))}
                </tr>
                <tr data-row="productivite">
                  <RowHead label={`${reel ? "Productivité réelle" : "Productivité"}`}>
                    <Flash v={w.productivity ?? ""} className={tone(prodOk(w))}>
                      {w.productivity ? `${num(w.productivity)} €/h` : "—"}
                    </Flash>
                    {goal(
                      "minProductivityHt",
                      "min.",
                      "€/h",
                      p.objectives.minProductivity,
                      "60",
                      p.objectives.minProductivity ? `${num(p.objectives.minProductivity)} €/h` : null,
                    )}
                    {!edit && p.objectives.minProductivity && (
                      <Sub inline>/ {num(p.objectives.minProductivity)} €/h min.</Sub>
                    )}
                  </RowHead>
                  {s.days.map((d) => (
                    <td key={d.date}>
                      <Flash v={d.productivity ?? ""} className={cn("font-medium", tone(prodOk(d)))}>
                        {!d.future && d.productivity ? `${num(d.productivity)} €/h` : "—"}
                      </Flash>
                    </td>
                  ))}
                </tr>
                <tr data-row="cout">
                  <RowHead label={"Coût estimé des shifts"}>
                    <Flash v={w.cost ?? ""} className={tone(!maxC || !w.cost ? null : !w.overCost)}>
                      {w.cost ? (
                        `${eur(w.cost)}${w.loaded ? "" : " brut"}`
                      ) : !w.plannedMinutes ? (
                        "—"
                      ) : p.laborSeen ? (
                        <Missing />
                      ) : (
                        <span className="text-xs font-normal text-muted">Réservé</span>
                      )}
                    </Flash>
                    {goal(
                      monthly ? "maxMonthlyCost" : "maxWeeklyCost",
                      "max",
                      "€",
                      maxC,
                      monthly ? "36000" : "9000",
                      maxC ? eur(maxC) : null,
                    )}
                    {!edit && maxC && <Sub inline>/ {eur(maxC)} max</Sub>}
                    {w.extraCost && <Pill>{eur(w.extraCost)} supp.</Pill>}
                  </RowHead>
                  {s.days.map((d) => (
                    <td key={d.date} className={cn(d.future && "text-muted/70")}>
                      {d.future || !d.plannedMinutes ? (
                        "—"
                      ) : d.cost ? (
                        <span
                          className="inline-flex items-center gap-1"
                          title={`${d.loaded ? "Charges patronales comprises" : "Brut (coefficient de charges non renseigné)"}${d.extraCost ? ` · dont ${eur(d.extraCost)} d'heures au-delà du contrat` : ""}. Estimation, pas la paie.`}
                        >
                          <Flash v={d.cost}>{eur(d.cost)}</Flash>
                          <Info className="h-3.5 w-3.5 text-muted" aria-hidden />
                        </span>
                      ) : p.laborSeen ? (
                        <Missing />
                      ) : (
                        <span className="text-xs font-normal text-muted">Réservé</span>
                      )}
                    </td>
                  ))}
                </tr>
                <tr data-row="pourcentage">
                  <RowHead label={"Coût des shifts en % des ventes"}>
                    <Flash v={w.costPct ?? ""} className={tone(pctOk(w))}>
                      {w.costPct ? `${num(w.costPct)} %` : "—"}
                    </Flash>
                    {goal(
                      "maxCostPct",
                      "max",
                      "%",
                      p.objectives.maxCostPct,
                      "25",
                      p.objectives.maxCostPct ? `${num(p.objectives.maxCostPct)} %` : null,
                    )}
                    {!edit && p.objectives.maxCostPct && <Sub inline>/ {num(p.objectives.maxCostPct)} % max</Sub>}
                  </RowHead>
                  {s.days.map((d) => (
                    <td key={d.date}>
                      <Flash v={d.costPct ?? ""} className={cn("font-medium", tone(pctOk(d)))}>
                        {!d.future && d.costPct ? `${num(d.costPct)} %` : "—"}
                      </Flash>
                    </td>
                  ))}
                </tr>
              </tbody>
            </table>
          </div>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-border px-3 py-1.5 text-xs text-muted">
            <span
              title={[
                "Contrat de chaque salarié, heures au-delà du contrat majorées (temps partiel +10 % / +25 %, HCR +10 % / +20 % / +50 %), charges patronales du coefficient saisi : estimation à valider par l'expert-comptable, ce n'est pas la paie.",
                ...s.warnings,
              ].join("\n")}
              className="cursor-help underline decoration-dotted underline-offset-2"
              data-strip-help
            >
              Estimation, pas la paie{s.warnings.length ? ` · ${pluriel(s.warnings.length, "donnée")} à compléter` : ""}
            </span>
            <span>
              <span className="text-success">●</span> objectif tenu · <span className="text-danger">●</span> objectif
              dépassé
            </span>
            {reel && p.realNote && <span>{p.realNote}</span>}
            <Link href={p.detailHref} className="ml-auto font-medium text-accent hover:underline">
              Heures et budget par salarié
            </Link>
          </div>
        </>
      )}
    </section>
  );
}

/** En-tête de ligne compact (v0.379) : libellé et case d'objectif sur la même ligne, valeur dessous, tout le panneau sans défilement. */
/**
 * En-tête de ligne (v0.690, maquette de Jonas du 20/12) : le libellé en entier, puis la valeur en gras, « / objectif » et la
 * pastille « supp. » sur la même ligne. L'objectif se modifie d'un clic sur son texte.
 */
function RowHead({ label, children }: { label: string; children: ReactNode }) {
  return (
    <th scope="row" className="px-3 py-1.5 text-left align-middle font-normal">
      <span className="block text-[0.6875rem] leading-tight text-muted">{label}</span>
      <span className="mt-0.5 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-body font-bold leading-tight">
        {children}
      </span>
    </th>
  );
}
const Sub = ({ children, title, inline }: { children: ReactNode; title?: string; inline?: boolean }) => (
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
const Pill = ({ children }: { children: ReactNode }) => (
  <span className="whitespace-nowrap rounded-full bg-danger/10 px-2 py-px text-xs font-semibold text-danger">
    {children}
  </span>
);
const Missing = () => <span className="text-xs font-normal text-muted">Donnée manquante</span>;

/** Valeur qui clignote quand elle change (modification d'un shift, d'un budget ou d'un objectif). */
function Flash({ v, children, className }: { v: string; children: ReactNode; className?: string }) {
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

function Summary({
  c,
  reel,
  tone,
  hoursOk,
  prodOk,
  pctOk,
}: {
  c: Cell;
  reel: boolean;
  tone: (ok: boolean | null) => string;
  hoursOk: (c: Cell) => boolean | null;
  prodOk: (c: Cell) => boolean | null;
  pctOk: (c: Cell) => boolean | null;
}) {
  return (
    <span className="num flex flex-wrap items-center gap-x-3 text-xs" data-dock-summary>
      <span>
        {reel ? "Travaillé" : "Planifié"}{" "}
        <Flash v={String(c.plannedMinutes)} className={cn("font-semibold", tone(hoursOk(c)))}>
          {fmtHours(c.plannedMinutes)}
        </Flash>
        {c.maxMinutes !== null && <span className="text-muted"> / {fmtHours(c.maxMinutes)}</span>}
      </span>
      <span>
        Productivité{" "}
        <Flash v={c.productivity ?? ""} className={cn("font-semibold", tone(prodOk(c)))}>
          {c.productivity ? `${num(c.productivity)} €/h` : "—"}
        </Flash>
      </span>
      <span>
        Coût{" "}
        <Flash v={c.cost ?? ""} className="font-semibold">
          {c.cost ? eur(c.cost) : "—"}
        </Flash>
      </span>
      <span>
        % ventes{" "}
        <Flash v={c.costPct ?? ""} className={cn("font-semibold", tone(pctOk(c)))}>
          {c.costPct ? `${num(c.costPct)} %` : "—"}
        </Flash>
      </span>
    </span>
  );
}

/** Ventes budgétées du jour, saisies directement dans la case (vide = calcul automatique : semaine, prévision, mois, N-1). */
function BudgetInput({ establishmentId, monday, dayInputs, date, cell }: DockProps & { date: string; cell: Cell }) {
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
      <span className="sr-only">Ventes budgétées du {date}</span>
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

type GoalField =
  | "weekSalesHt"
  | "maxWeeklyHours"
  | "minProductivityHt"
  | "maxWeeklyCost"
  | "maxCostPct"
  | "maxMonthlyHours"
  | "maxMonthlyCost";

/** Choix de la période suivie : semaine ou mois (enregistré pour le restaurant par un responsable). */
function PeriodSwitch({ establishmentId, monday, weekNumber, period, month, canManage }: DockProps) {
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
        className={seg(period === "semaine")}
        data-period-set="semaine"
      >
        Semaine {weekNumber}
      </button>
      <button type="button" onClick={() => set("mois")} className={seg(period === "mois")} data-period-set="mois">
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
function GoalInput({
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
