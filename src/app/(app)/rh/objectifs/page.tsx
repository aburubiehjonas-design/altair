import type { Metadata } from "next";
import Link from "next/link";
import "@/components/ui/phone-cards.css";
import { PhoneTable } from "@/components/ui/phone-table";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { planningObjectives } from "@/lib/services/team/planning-strip";
import { formatEUR, Money } from "@/lib/finance";
import { isoWeekNumber, mondayOf } from "@/lib/team/planning";
import { todayParis } from "@/lib/web/scope";
import { ActionForm } from "@/components/ui/action-form";
import { Card, EmptyState, Input, Label, tableClass } from "@/components/ui/primitives";
import { ObjectivesFields } from "@/components/planning/objectives-fields";
import { objectifsAffiches, type CaseObjectif } from "@/lib/finance/planning-objectives";
import { loadScope } from "../../scope-data";
import { RhShell, pickEstablishment } from "../rh-shell";
import { saveObjectivesFormAction } from "../../planning/strip-actions";
import { dateFr } from "@/lib/format/premier-du-mois";

export const metadata: Metadata = { title: "RH · Objectifs du planning" };

const num = (v: string | null) => (v ? v.replace(/\.00$/, "").replace(".", ",") : "");
/** Case sans valeur de l'historique : objectif retiré à cette date, ou inchangé. */
const vide = (h: { retires: readonly CaseObjectif[] }, k: CaseObjectif) => (h.retires.includes(k) ? "Retiré" : "—");
const frDay = (iso: string) =>
  dateFr({
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  }).format(new Date(`${iso}T12:00:00Z`));

/**
 * RH › Objectifs du planning (v0.375, demande du porteur du 12/12) : les objectifs de la semaine fixés une fois
 * (heures max, productivité minimale, coût max, masse salariale max en %) restent valables les semaines suivantes
 * tant qu'ils ne sont pas changés. Les mêmes cases sont dans le panneau du bas du planning.
 */
export default async function RhObjectivesPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("team.view");
  const sp = await searchParams;
  const scope = await loadScope(s.ctx, sp, { allowAll: false });
  const est = pickEstablishment(scope.establishments, scope.selection);
  if (!est) return <EmptyState title="Aucun établissement" />;
  const today = todayParis(),
    monday = mondayOf(today);
  const canManage = hasPermission(s.ctx, "team.manage");
  const { current, history, rate } = await planningObjectives(s.ctx, est.id, today);
  return (
    <RhShell
      ctx={s.ctx}
      est={est}
      ests={scope.establishments}
      active="objectifs"
      title="Objectifs du planning"
      description="Fixés une fois, ils restent valables toutes les semaines suivantes tant que vous ne les changez pas. Le panneau du bas du planning les affiche en vert (tenu) ou en rouge (dépassé)."
    >
      <div className="grid items-start gap-6 xl:grid-cols-[minmax(0,36rem)_1fr]">
        <Card>
          <h2 className="mb-3 text-lead font-semibold">Objectifs de la semaine</h2>
          <ActionForm
            action={saveObjectivesFormAction}
            hidden={{ establishmentId: est.id }}
            lus={{
              from: monday,
              objectivePeriod: current.objectivePeriod,
              ...objectifsAffiches(current),
            }}
            submit={canManage ? "Enregistrer les objectifs" : null}
          >
            <fieldset className="space-y-1.5" data-period-choice>
              <legend className="text-sm font-medium">Suivre les objectifs</legend>
              <div className="flex gap-2">
                {(["semaine", "mois"] as const).map((v) => (
                  <label
                    key={v}
                    className="flex flex-1 cursor-pointer items-center gap-2 rounded-btn border border-border px-3 py-2 text-sm has-[:checked]:border-accent has-[:checked]:bg-accent-soft"
                  >
                    <input
                      type="radio"
                      name="objectivePeriod"
                      value={v}
                      defaultChecked={current.objectivePeriod === v}
                      disabled={!canManage}
                    />
                    {v === "semaine" ? "À la semaine" : "Au mois"}
                  </label>
                ))}
              </div>
              <p className="text-xs text-muted">
                C&apos;est la période affichée à gauche du panneau du bas du planning.
              </p>
            </fieldset>
            <ObjectivesFields initial={current} loadedRate={rate?.loaded ?? null} disabled={!canManage} />
            <p className="text-xs text-muted" data-rate-note>
              {rate?.loaded ? (
                <>
                  Tapez le CA et le % : le reste se remplit (coût horaire moyen chargé{" "}
                  {formatEUR(Money.of(rate.loaded))}, {rate.contracts} contrat{rate.contracts > 1 ? "s" : ""}, hors
                  majorations).
                </>
              ) : rate ? (
                <>
                  Tapez le CA et le % : le coût se remplit. Pour les heures, ajoutez les{" "}
                  <Link href={`/rh/masse-salariale?e=${est.id}`} className="text-accent hover:underline">
                    charges patronales
                  </Link>
                  .
                </>
              ) : (
                <>Tapez le CA et le % : le coût se remplit. Heures : aucun contrat avec salaire en cours.</>
              )}
            </p>
            <div className="space-y-1">
              <Label htmlFor="ob-from">À partir de la semaine du</Label>
              <Input id="ob-from" name="from" type="date" defaultValue={monday} disabled={!canManage} />
              <p className="text-xs text-muted">
                Semaine {isoWeekNumber(monday)} par défaut. Les semaines d&apos;avant gardent leurs objectifs. Pour
                retirer un objectif, videz sa case et enregistrez.
              </p>
            </div>
          </ActionForm>
          {!canManage && (
            <p className="mt-2 text-xs text-muted">
              Lecture seule : seuls les responsables du planning modifient les objectifs.
            </p>
          )}
        </Card>
        <Card>
          <h2 className="mb-3 text-lead font-semibold">Historique</h2>
          {!history.length ? (
            <p className="text-sm text-muted">Aucun objectif fixé pour {est.name}.</p>
          ) : (
            <div className="overflow-x-auto">
              <PhoneTable className={tableClass} data-objectives-history>
                <thead>
                  <tr>
                    <th>À partir du</th>
                    <th>Suivi</th>
                    <th>CA visé / sem.</th>
                    <th>CA visé / mois</th>
                    <th>Heures max / sem.</th>
                    <th>Coût max / sem.</th>
                    <th>Heures max / mois</th>
                    <th>Coût max / mois</th>
                    <th>Productivité min.</th>
                    <th>Masse salariale max</th>
                  </tr>
                </thead>
                <tbody>
                  {history.map((h) => (
                    <tr key={h.effectiveFrom}>
                      <td>
                        {frDay(h.effectiveFrom)}{" "}
                        <span className="text-xs text-muted">(S. {isoWeekNumber(h.effectiveFrom)})</span>
                      </td>
                      <td>
                        {h.objectivePeriod === "mois"
                          ? "Au mois"
                          : h.objectivePeriod === "semaine"
                            ? "À la semaine"
                            : "—"}
                      </td>
                      <td
                        className="num"
                        data-vide={h.targetWeeklySalesHt || h.retires.includes("targetWeeklySalesHt") ? undefined : ""}
                      >
                        {h.targetWeeklySalesHt
                          ? formatEUR(Money.of(h.targetWeeklySalesHt))
                          : vide(h, "targetWeeklySalesHt")}
                      </td>
                      <td
                        className="num"
                        data-vide={
                          h.targetMonthlySalesHt || h.retires.includes("targetMonthlySalesHt") ? undefined : ""
                        }
                      >
                        {h.targetMonthlySalesHt
                          ? formatEUR(Money.of(h.targetMonthlySalesHt))
                          : vide(h, "targetMonthlySalesHt")}
                      </td>
                      <td
                        className="num"
                        data-vide={h.maxWeeklyHours || h.retires.includes("maxWeeklyHours") ? undefined : ""}
                      >
                        {h.maxWeeklyHours ? `${num(h.maxWeeklyHours)} h` : vide(h, "maxWeeklyHours")}
                      </td>
                      <td
                        className="num"
                        data-vide={h.maxWeeklyCost || h.retires.includes("maxWeeklyCost") ? undefined : ""}
                      >
                        {h.maxWeeklyCost ? formatEUR(Money.of(h.maxWeeklyCost)) : vide(h, "maxWeeklyCost")}
                      </td>
                      <td
                        className="num"
                        data-vide={h.maxMonthlyHours || h.retires.includes("maxMonthlyHours") ? undefined : ""}
                      >
                        {h.maxMonthlyHours ? `${num(h.maxMonthlyHours)} h` : vide(h, "maxMonthlyHours")}
                      </td>
                      <td
                        className="num"
                        data-vide={h.maxMonthlyCost || h.retires.includes("maxMonthlyCost") ? undefined : ""}
                      >
                        {h.maxMonthlyCost ? formatEUR(Money.of(h.maxMonthlyCost)) : vide(h, "maxMonthlyCost")}
                      </td>
                      <td
                        className="num"
                        data-vide={h.minProductivityHt || h.retires.includes("minProductivityHt") ? undefined : ""}
                      >
                        {h.minProductivityHt ? `${num(h.minProductivityHt)} €/h` : vide(h, "minProductivityHt")}
                      </td>
                      <td className="num" data-vide={h.maxCostPct || h.retires.includes("maxCostPct") ? undefined : ""}>
                        {h.maxCostPct ? `${num(h.maxCostPct)} %` : vide(h, "maxCostPct")}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </PhoneTable>
            </div>
          )}
          <p className="mt-3 text-xs text-muted">
            « — » : objectif inchangé à cette date (celui d&apos;avant continue).{" "}
            <Link href={`/planning?e=${est.id}`} className="text-accent hover:underline">
              Voir le planning
            </Link>
          </p>
        </Card>
      </div>
    </RhShell>
  );
}
