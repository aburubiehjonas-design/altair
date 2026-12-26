/** Panneau des chiffres du planning : ventes, heures, productivité, coût et part des ventes, jour par jour. */
import Link from "next/link";
import { Info } from "lucide-react";
import { cn } from "@/components/ui/cn";
import { fmtHours } from "@/lib/team/planning";
import { pluriel } from "@/lib/format/pluriel";
import { Flash, Missing, Pill, RowHead, SOURCE, Sub, eur, num, type DockProps, type Vue } from "./stats-dock-commun";
import { BudgetInput, GoalInput, type GoalField } from "./stats-dock-saisies";

// v0.690 (maquette de Jonas du 20/12, « plus simple et propre ») : l'objectif se lit « / 866h40 max » à côté de la valeur
// et se modifie d'un clic sur ce texte (plus de case toujours affichée).
const goal = (
  p: DockProps,
  v: Vue,
  field: GoalField,
  label: string,
  suffix: string,
  value: string | null,
  example: string,
  shown?: string | null,
) =>
  v.edit ? (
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

export function LigneVentes({ p, v }: { p: DockProps; v: Vue }) {
  const { s, w, per, monthly, reel } = v;
  return (
    <tr data-row="ventes">
      <RowHead label={`${reel ? "Ventes réelles (HT)" : "Ventes budgétées (HT)"}${per}`}>
        <Flash v={w.budget?.value ?? ""}>{w.budget ? eur(w.budget.value) : <Missing />}</Flash>
        {!monthly &&
          goal(
            p,
            v,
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
  );
}

export function LigneHeures({ p, v }: { p: DockProps; v: Vue }) {
  const { s, w, monthly, maxH, reel, edit, tone, hoursOk } = v;
  return (
    <tr data-row="heures">
      <RowHead label={`${reel ? "Heures travaillées" : "Heures planifiées"}`}>
        <Flash v={String(w.plannedMinutes)} className={tone(hoursOk(w))}>
          {fmtHours(w.plannedMinutes)}
        </Flash>
        {goal(
          p,
          v,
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
  );
}

export function LigneProductivite({ p, v }: { p: DockProps; v: Vue }) {
  const { s, w, reel, edit, tone, prodOk } = v;
  return (
    <tr data-row="productivite">
      <RowHead label={`${reel ? "Productivité réelle" : "Productivité"}`}>
        <Flash v={w.productivity ?? ""} className={tone(prodOk(w))}>
          {w.productivity ? `${num(w.productivity)} €/h` : "—"}
        </Flash>
        {goal(
          p,
          v,
          "minProductivityHt",
          "min.",
          "€/h",
          p.objectives.minProductivity,
          "60",
          p.objectives.minProductivity ? `${num(p.objectives.minProductivity)} €/h` : null,
        )}
        {!edit && p.objectives.minProductivity && <Sub inline>/ {num(p.objectives.minProductivity)} €/h min.</Sub>}
      </RowHead>
      {s.days.map((d) => (
        <td key={d.date}>
          <Flash v={d.productivity ?? ""} className={cn("font-medium", tone(prodOk(d)))}>
            {!d.future && d.productivity ? `${num(d.productivity)} €/h` : "—"}
          </Flash>
        </td>
      ))}
    </tr>
  );
}

export function LigneCout({ p, v }: { p: DockProps; v: Vue }) {
  const { s, w, monthly, maxC, edit, tone } = v;
  return (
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
          p,
          v,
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
  );
}

export function LignePourcentage({ p, v }: { p: DockProps; v: Vue }) {
  const { s, w, edit, tone, pctOk } = v;
  return (
    <tr data-row="pourcentage">
      <RowHead label={"Coût des shifts en % des ventes"}>
        <Flash v={w.costPct ?? ""} className={tone(pctOk(w))}>
          {w.costPct ? `${num(w.costPct)} %` : "—"}
        </Flash>
        {goal(
          p,
          v,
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
  );
}

export function PiedDuPanneau({ p, v }: { p: DockProps; v: Vue }) {
  const { s, reel } = v;
  return (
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
        <span className="text-success">●</span> objectif tenu · <span className="text-danger">●</span> objectif dépassé
      </span>
      {reel && p.realNote && <span>{p.realNote}</span>}
      <Link href={p.detailHref} className="ml-auto font-medium text-accent hover:underline">
        Heures et budget par salarié
      </Link>
    </div>
  );
}
