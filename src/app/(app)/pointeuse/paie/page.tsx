import "@/components/ui/phone-cards.css";
import { PhoneTable } from "@/components/ui/phone-table";
import { deMois } from "@/lib/home/dates";
import { Ensuite } from "@/components/ui/ensuite";
import type { Metadata } from "next";
import { SubmitOnChange } from "@/components/ui/submit-on-change";
import { Hint } from "@/components/ui/hint";
import Link from "next/link";
import { requirePage } from "@/lib/auth/session";
import { payrollMonth } from "@/lib/services/team/payroll";
import { contractKindLabel } from "@/lib/team/hr";
import { absenceShort } from "@/lib/team/planning";
import { decimalHours } from "@/lib/team/payroll";
import { Alert, Card, EmptyState, Input, PageHeader, buttonClass, tableClass } from "@/components/ui/primitives";
import { todayParis } from "@/lib/web/scope";
import { loadScope } from "../../scope-data";
import { hasPermission } from "@/lib/auth/permissions";
import { DeductionsCard } from "./deductions-card";
import { pluriel } from "@/lib/format/pluriel";
import { StaffSearch, nomCherche, parNom } from "../staff-search";

export const metadata: Metadata = { title: "Préparation de la paie" };
const MONTHS = [
  "janvier",
  "février",
  "mars",
  "avril",
  "mai",
  "juin",
  "juillet",
  "août",
  "septembre",
  "octobre",
  "novembre",
  "décembre",
];
const fr = (d: string) => d.split("-").reverse().join("/");
const hh = (min: number) => (min ? decimalHours(min) : "—");

export default async function PayrollPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("clock.manage");
  const sp = await searchParams;
  const scope = await loadScope(s.ctx, sp, { allowAll: false });
  const est = scope.establishments.find((e) => e.id === scope.selection) ?? scope.establishments[0];
  const today = todayParis();
  const raw = typeof sp.m === "string" ? sp.m : "";
  const defaultMonth = (() => {
    const d = new Date(`${today.slice(0, 7)}-01T12:00:00Z`);
    d.setUTCMonth(d.getUTCMonth() - (Number(today.slice(8, 10)) <= 10 ? 1 : 0));
    return d.toISOString().slice(0, 7);
  })();
  const month = /^(19|20|21)\d{2}-(0[1-9]|1[0-2])$/.test(raw) ? raw : defaultMonth;
  const p = est ? await payrollMonth(s.ctx, est.id, month) : null;
  const label = `${MONTHS[Number(month.slice(5, 7)) - 1]} ${month.slice(0, 4)}`;
  const cherche = nomCherche(sp.q);
  const rows = parNom(p?.rows ?? [], cherche);
  // Colonnes vides pour toute l'équipe : dites en une phrase, le tableau respire (C02-204).
  const withComp = !!p?.rows.some((r) => r.split.comp10 + r.split.comp25 > 0),
    withMeals = !!p?.rows.some((r) => r.meals > 0);
  const planned = p?.rows.reduce((t, r) => t + r.days.planned, 0) ?? 0;
  const pending = p?.rows.reduce((t, r) => t + r.pendingClock, 0) ?? 0;
  const absentClocked = p?.rows.flatMap((r) => r.absentClocked).sort() ?? [];
  const incomplete = p?.rows.reduce((t, r) => t + r.incompleteDays.length, 0) ?? 0;
  return (
    <>
      <PageHeader
        eyebrow="RH & Planning"
        title="Préparation de la paie"
        description="Tout ce que la comptable doit savoir pour la paie du mois : heures travaillées, heures complémentaires et supplémentaires, repas pris sur place, absences. Le bulletin reste fait par votre cabinet."
        actions={
          <form method="get" action="/pointeuse/paie" className="flex flex-wrap items-end gap-2">
            {scope.establishments.length > 1 && (
              <div>
                <label htmlFor="p-e" className="mb-1.5 block text-meta font-medium text-fg">
                  Établissement
                </label>
                <select
                  id="p-e"
                  name="e"
                  defaultValue={est?.id}
                  className="h-10 rounded-btn border border-border bg-field px-3 pr-8 text-sm text-fg shadow-xs"
                >
                  {scope.establishments.map((e) => (
                    <option key={e.id} value={e.id}>
                      {e.name}
                    </option>
                  ))}
                </select>
              </div>
            )}
            <div>
              <label htmlFor="p-m" className="mb-1.5 block text-meta font-medium text-fg">
                Mois
              </label>
              <Input id="p-m" name="m" type="month" defaultValue={month} className="h-10 w-auto" />
            </div>
            <SubmitOnChange />
            <button
              data-soc-fallback
              type="submit"
              className="h-10 rounded-btn border border-border px-4 text-sm bg-surface font-semibold text-fg shadow-xs hover:border-border-strong hover:bg-surface-2"
            >
              Afficher
            </button>
          </form>
        }
      />
      {!est || !p ? (
        <EmptyState title="Aucun établissement accessible" />
      ) : (
        <div className="space-y-4">
          <Alert tone="info" title="Pour envoyer à la comptable : RH › Fin de mois">
            Cette page détaille le calcul. L&apos;envoi se fait en un seul endroit, avec les contrôles et le fichier
            Excel.{" "}
            <Link href={`/rh/fin-de-mois?e=${est.id}&mois=${month}`} className="font-medium underline">
              Ouvrir la Fin de mois
            </Link>
            <br />« Sup. » = heures au-delà du contrat, à ajouter au bulletin ; « Majorées du contrat » = déjà dans le
            salaire mensuel.
          </Alert>
          <p className="text-sm text-muted">
            {est.name} · paie {deMois(label)} : semaines du lundi {fr(p.from)} au dimanche {fr(p.to)} ({p.weeks}{" "}
            semaines dont le lundi tombe dans le mois). Absences&nbsp;: mois civil.
          </p>
          {p.hourBank && (
            <Alert tone="info" title="Bande d'heures activée">
              Chaque salarié est payé sur la base de son contrat : seules les heures majorées prévues au contrat (39 h :
              de la 36e à la 39e heure) sont comptées, dans la colonne « Majorées du contrat ». L&apos;écart de chaque
              semaine va au compteur, dans{" "}
              <Link href={`/planning/bande-heures?e=${est.id}`} className="underline">
                Bande d&apos;heures
              </Link>
              .
            </Alert>
          )}
          {(planned > 0 || pending > 0 || incomplete > 0 || absentClocked.length > 0) && (
            <Alert tone="warning" title="À vérifier avant l'envoi">
              {planned > 0 && (
                <>
                  {pluriel(planned, "journée comptée")} d&apos;après le planning faute de shift validé ou de
                  pointage.{" "}
                </>
              )}
              {pending > 0 && (
                <>
                  {pluriel(pending, "pointage")} hors ligne à valider dans{" "}
                  <Link href={`/pointeuse?e=${est.id}`} className="underline">
                    Aujourd&apos;hui
                  </Link>{" "}
                  (non comptés).{" "}
                </>
              )}
              {incomplete > 0 && (
                <>
                  {pluriel(incomplete, "journée")} avec une arrivée pointée sans départ (heures non comptées) : à
                  corriger dans{" "}
                  <Link
                    href={`/pointeuse/emargement?e=${est.id}&d=${p.rows.flatMap((r) => r.incompleteDays).sort()[0]}`}
                    className="underline"
                  >
                    Émargement
                  </Link>
                  .{" "}
                </>
              )}
              {absentClocked.length > 0 && (
                <>
                  {pluriel(absentClocked.length, "absence validée", "absences validées")} alors que l&apos;arrivée est
                  pointée (aucune heure comptée) : à trancher dans{" "}
                  <Link href={`/pointeuse/emargement?e=${est.id}&d=${absentClocked[0]}`} className="underline">
                    Émargement
                  </Link>
                  .
                </>
              )}
            </Alert>
          )}
          {!p.rows.length ? (
            <EmptyState title="Aucune heure ce mois-ci">
              Rien n&apos;est planifié, validé ni pointé sur ces semaines.
            </EmptyState>
          ) : (
            <Card data-payroll>
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <p className="text-xs text-muted">
                  Heures en décimal (7,50 = 7 h 30). Source : shift validé, sinon pointage, sinon planning.
                  {(!withComp || !withMeals) && (
                    <span className="block" data-paie-colonnes-vides>
                      {!withComp && !withMeals
                        ? "Aucune heure complémentaire ni repas ce mois-ci."
                        : withMeals
                          ? "Aucune heure complémentaire ce mois-ci."
                          : "Aucun repas ce mois-ci."}
                    </span>
                  )}
                </p>
                <div className="flex flex-wrap gap-2">
                  <a
                    href={`/planning/export-mois?e=${est.id}&mois=${month}`}
                    target="_blank"
                    rel="noopener"
                    className={buttonClass("primary", "sm")}
                    data-payroll-month-pdf
                  >
                    Export PDF
                  </a>
                  <a
                    href={`/planning/export-mois?e=${est.id}&mois=${month}&format=xlsx`}
                    className={buttonClass("secondary", "sm")}
                    data-payroll-month-xlsx
                  >
                    Export Excel
                  </a>
                  <a
                    href={`/pointeuse/paie/export?e=${est.id}&m=${month}`}
                    className={buttonClass("ghost", "sm")}
                    data-payroll-export
                  >
                    CSV détaillé
                  </a>
                </div>
              </div>
              <div className="mb-3">
                <StaffSearch
                  action="/pointeuse/paie"
                  keep={{ e: est.id, m: month }}
                  q={cherche}
                  total={p.rows.length}
                  found={rows.length}
                />
              </div>
              <div className="overflow-x-auto">
                <PhoneTable className={tableClass}>
                  <thead>
                    <tr>
                      <th>Salarié</th>
                      <th>Contrat</th>
                      <th className="!text-right">Travaillées</th>
                      {withComp && <th className="!text-right">Complém. +10 %</th>}
                      {withComp && <th className="!text-right">Complém. +25 %</th>}
                      <th
                        className="!text-right"
                        title="Heures majorées prévues au contrat (39 h : 36e à 39e heure), déjà dans le salaire mensuel"
                      >
                        Majorées du contrat
                      </th>
                      <th className="!text-right">Sup. +10 %</th>
                      <th className="!text-right">Sup. +20 %</th>
                      <th className="!text-right">Sup. +50 %</th>
                      {withMeals && <th className="!text-right">Repas</th>}
                      <th>Absences</th>
                      <th>Sources</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((r) => (
                      <tr key={r.employee.id} data-payroll-row={r.employee.name}>
                        <td className="whitespace-nowrap">
                          <span className="font-medium">{r.employee.name}</span>
                          <span className="block text-xs text-muted">{r.employee.team}</span>
                        </td>
                        <td className="whitespace-nowrap text-xs">
                          {r.contract ? (
                            `${contractKindLabel(r.contract.kind)}${r.contract.inDays ? " forfait jours" : r.contract.weeklyHours ? ` ${r.contract.weeklyHours.replace(/\.00$/, "").replace(".", ",")} h` : ""}`
                          ) : (
                            <span className="text-warning">Aucun contrat</span>
                          )}
                        </td>
                        <td className="num text-right font-medium">
                          {hh(r.workedMin)}
                          {r.leaveThresholdMin > 0 && (
                            <span className="block text-xs font-normal text-muted" data-paie-conges-seuil>
                              + {hh(r.leaveThresholdMin)} de congés payés, comptées dans le seuil des heures sup.
                            </span>
                          )}
                          {r.elsewhereMin > 0 && (
                            <span className="block text-xs font-normal text-muted">
                              + {hh(r.elsewhereMin)} ailleurs
                            </span>
                          )}
                          {r.elsewhereHidden && (
                            <span className="block text-xs font-normal text-muted">
                              + heures dans un autre établissement (hors de votre périmètre)
                            </span>
                          )}
                          {r.elsewherePendingMin > 0 && (
                            <span className="block text-xs font-normal text-muted">
                              {hh(r.elsewherePendingMin)} planifiées ailleurs, à valider
                            </span>
                          )}
                        </td>
                        {withComp && (
                          <td className="num text-right" data-vide={r.split.comp10 === 0 || undefined}>
                            {hh(r.split.comp10)}
                          </td>
                        )}
                        {withComp && (
                          <td className="num text-right" data-vide={r.split.comp25 === 0 || undefined}>
                            {hh(r.split.comp25)}
                          </td>
                        )}
                        <td
                          className="num text-right text-muted"
                          data-vide={r.contractOt.ot10 + r.contractOt.ot20 + r.contractOt.ot50 === 0 || undefined}
                        >
                          {hh(r.contractOt.ot10 + r.contractOt.ot20 + r.contractOt.ot50)}
                        </td>
                        <td className="num text-right" data-vide={r.split.ot10 - r.contractOt.ot10 === 0 || undefined}>
                          {hh(r.split.ot10 - r.contractOt.ot10)}
                        </td>
                        <td className="num text-right" data-vide={r.split.ot20 - r.contractOt.ot20 === 0 || undefined}>
                          {hh(r.split.ot20 - r.contractOt.ot20)}
                        </td>
                        <td
                          className="num text-right"
                          data-vide={(r.split.ot50 - r.contractOt.ot50 === 0 && !r.restMin) || undefined}
                        >
                          {hh(r.split.ot50 - r.contractOt.ot50)}
                          {r.restMin > 0 && (
                            <span className="block text-xs font-normal text-muted">
                              + {hh(r.restMin)} converties en repos, soit {hh(r.restCreditMin)} de repos à créditer
                            </span>
                          )}
                        </td>
                        {withMeals && (
                          <td className="num text-right" data-vide={!r.meals || undefined}>
                            {r.meals || "—"}
                          </td>
                        )}
                        <td className="text-xs">
                          {Object.entries(r.absences)
                            .map(([k, n]) => `${absenceShort(k)} ${String(n).replace(".", ",")} j`)
                            .join(" · ") || "—"}
                        </td>
                        <td className="text-xs text-muted">
                          {[
                            r.days.validated && `${pluriel(r.days.validated, "validé")}`,
                            r.days.clock && `${pluriel(r.days.clock, "pointé")}`,
                            r.days.planned && (
                              <span key="p" className="text-warning">
                                {pluriel(r.days.planned, "prévu")}
                              </span>
                            ),
                          ]
                            .filter(Boolean)
                            .map((x, i) => (
                              <span key={i}>
                                {i > 0 && " · "}
                                {x}
                              </span>
                            ))}
                          {r.halfAbsentDays.length > 0 && (
                            <span className="block text-warning" data-paie-demi-absence>
                              Absent une partie du service, à vérifier : {r.halfAbsentDays.map(fr).join(", ")}
                            </span>
                          )}
                          {r.mixedWeeks.length > 0 && (
                            <span className="block text-warning" data-paie-avenant>
                              Contrat changé en milieu de semaine, heures complémentaires à vérifier : semaine du{" "}
                              {r.mixedWeeks.map(fr).join(", ")}
                            </span>
                          )}
                          {r.noShows ? (
                            <span className="text-danger"> · {pluriel(r.noShows, "absence injustifiée")}</span>
                          ) : null}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </PhoneTable>
              </div>
              <div className="mt-3 flex items-center gap-1.5 text-xs text-muted" data-ot-help>
                Majorations HCR <Hint rule="heures_sup" />
              </div>
              <details className="mt-1 text-xs text-muted">
                <summary className="cursor-pointer">Détails du calcul</summary>
                <p className="mt-1">
                  Tranches de la convention HCR : 36e à 39e heure +10 %, 40e à 43e +20 %, au-delà +50 % ; temps partiel
                  : heures complémentaires +10 % jusqu&apos;au dixième du contrat, +25 % au-delà. Un jour de congé payé
                  compte dans le seuil des heures supplémentaires de la semaine, pour 1/5 de la durée du contrat (Cour
                  de cassation, 10 septembre 2025, n° 23-14.455). Une semaine faite dans plusieurs établissements de la
                  même société est décomptée en entier (« ailleurs ») : les heures majorées reviennent à
                  l&apos;établissement où elles tombent. Non traités : contingent annuel, repos compensateur,
                  modulation, cadres au forfait. À faire vérifier par le cabinet de paie.
                </p>
              </details>
            </Card>
          )}
          {hasPermission(s.ctx, "team.sensitive") && (
            <Ensuite telephone>
              <DeductionsCard
                ctx={s.ctx}
                establishmentId={est.id}
                month={month}
                employees={p.rows.map((r) => ({ id: r.employee.id, name: r.employee.name }))}
              />
            </Ensuite>
          )}
        </div>
      )}
    </>
  );
}
