import { PhoneTable } from "@/components/ui/phone-table";
import { LienIci } from "@/components/ui/lien-ici";
import Link from "next/link";
import { Alert, Card, CardTitle, tableClass } from "@/components/ui/primitives";
import { PhoneFold } from "@/components/ui/phone-fold";
import { FigureCard } from "@/components/finance/figure";
import { Money, formatEUR, fmtPayrollHours, type Amounts } from "@/lib/finance";
import type { getPayrollTracking } from "@/lib/services/team/payroll-tracking";
import { pluriel } from "@/lib/format/pluriel";

/**
 * Vue du suivi de la masse salariale (prévu / réel, ratio au CA, jour par jour, par poste, par équipe, par semaine),
 * partagée par Finance › Masse salariale et RH › Masse salariale (v0.386 : extraite de la page Finance, sans copie).
 */
const frDate = (iso: string) => iso.split("-").reverse().join("/");
const pct = (v: string | null) => (v === null ? "Donnée manquante" : `${v.replace(/\.?0+$/, "").replace(".", ",")} %`);
export const eur = (v: string | null | undefined) =>
  v === null || v === undefined ? "Donnée manquante" : formatEUR(Money.of(v));
const pctOrDash = (v: string | null) => (v === null ? "—" : `${v.replace(".", ",")} %`);
const amt = (a: Amounts | null) =>
  a === null ? (
    <span className="text-muted">Donnée manquante</span>
  ) : a.loaded !== null ? (
    eur(a.loaded)
  ) : a.gross !== null ? (
    <span title="Brut : coefficient de charges non renseigné">{eur(a.gross)} brut</span>
  ) : (
    <span className="text-muted">Donnée manquante</span>
  );
const DAY_SHORT = ["Lun", "Mar", "Mer", "Jeu", "Ven", "Sam", "Dim"];
const dayLabel = (iso: string) =>
  `${DAY_SHORT[(new Date(`${iso}T00:00:00Z`).getUTCDay() + 6) % 7]} ${iso.slice(8, 10)}/${iso.slice(5, 7)}`;

export type TrackingData = Awaited<ReturnType<typeof getPayrollTracking>>;

export function PayrollTrackingView({
  t,
  est,
  period,
  today,
  resultLink = true,
}: {
  t: TrackingData;
  est: string;
  period: { from: string; to: string };
  today: string;
  resultLink?: boolean;
}) {
  const over = t.daysOverThreshold.length;
  // Aucun montant (prime comprise) et aucune heure connue : rien à détailler. Le détail absent faute de droit ne compte pas.
  const noHours =
    [t.plannedLoaded, t.actualLoaded, t.plannedGross, t.actualGross, t.extras].every((f) => f.value === null) &&
    t.withDetail &&
    !t.days.some((d) => d.planned.minutes > 0 || d.actual);
  const varianceUp =
    t.variance.value !== null && t.variance.value.startsWith("-") === false && t.variance.value !== "0.00";
  return (
    <div data-section="payroll-tracking">
      {over > 0 && (
        <Alert
          tone="warning"
          title={`${pluriel(over, "jour")} au-dessus du seuil masse salariale / CA (${pct(t.threshold.value)})`}
        >
          {t.daysOverThreshold.map((d) => frDate(d)).join(", ")}. Vérifiez l&apos;organisation des prochains services ;
          le réel est une estimation à valider par le cabinet de paie.
        </Alert>
      )}
      {varianceUp && (
        <div className="mt-2">
          <Alert tone="info" title={`Réel au-dessus du prévu de ${eur(t.variance.value)} sur les jours réalisés`}>
            Comparez jour par jour ci-dessous : heures non planifiées, dépassements ou shifts ajoutés.
          </Alert>
        </div>
      )}
      {noHours ? (
        // C19-222 : sans aucune heure, six cartes et une ligne par jour répétaient « Donnée manquante ». Une phrase le dit, avec quoi faire.
        <>
          <div data-no-hours>
            <Alert tone="info" title="Aucune heure sur cette période">
              Le coût de l&apos;équipe se calcule avec les heures du planning publié et de la pointeuse. Il n&apos;y en
              a pas du {frDate(period.from)} au {frDate(period.to)}.{" "}
              <LienIci href="/planning" className="font-semibold text-accent hover:underline">
                Ouvrir le planning
              </LienIci>
            </Alert>
          </div>
          <section aria-label="Repères" className="mt-4 grid grid-cols-2 items-start gap-3 sm:gap-4 lg:grid-cols-4">
            <h2 className="sr-only">Chiffres clés</h2>
            <FigureCard compact figure={t.salesHt} />
            <FigureCard compact figure={t.threshold} />
          </section>
        </>
      ) : (
        <>
          <section
            aria-label="Prévu et réel"
            className="mt-4 grid grid-cols-2 items-start gap-3 sm:gap-4 lg:grid-cols-4"
          >
            <h2 className="sr-only">Chiffres clés</h2>
            <FigureCard compact figure={t.plannedLoaded} />
            <FigureCard compact figure={t.actualLoaded} emphasis />
            <FigureCard compact figure={t.variance} />
            <FigureCard compact figure={t.projection} />
          </section>
          <section
            aria-label="Ratio au chiffre d'affaires"
            className="mt-4 grid grid-cols-2 items-start gap-3 sm:gap-4 lg:grid-cols-4"
          >
            <FigureCard compact figure={t.salesHt} />
            <FigureCard compact figure={t.ratioActual} lowerIsBetter />
            <FigureCard compact figure={t.ratioPlanned} lowerIsBetter />
            <FigureCard compact figure={t.threshold} />
          </section>
        </>
      )}
      {!noHours && (
        <p className="mt-2 text-xs text-muted">
          Du {frDate(period.from)} au {frDate(period.to)} ; réel arrêté au{" "}
          {frDate(today < period.to ? today : period.to)}. Brut : prévu {eur(t.plannedGross.value)}, réel{" "}
          {eur(t.actualGross.value)}. Primes et repas inclus : {t.extras.value === null ? "aucun" : eur(t.extras.value)}
          .
          {resultLink && (
            <>
              {" "}
              Détail et recoupements avec la paie saisie :{" "}
              <Link
                className="text-accent hover:underline"
                href={`/finance/resultat?e=${est}&from=${period.from}&to=${period.to}`}
              >
                Finance › Résultat
              </Link>
              .
            </>
          )}
        </p>
      )}
      {t.warnings.length > 0 && (
        <ul className="mt-2 list-disc space-y-1 pl-5 text-xs text-muted">
          {t.warnings.map((w) => (
            <li key={w}>{w}</li>
          ))}
        </ul>
      )}

      {noHours ? null : !t.withDetail ? (
        <p className="mt-6 text-xs text-muted">
          Détail par jour, par semaine et par équipe : réservé aux rôles qui voient l&apos;équipe (un montant journalier
          pourrait révéler un salaire).
        </p>
      ) : (
        <div className="mt-6">
          <PhoneFold label="Détail par jour, poste, équipe et semaine">
            <Card className="overflow-x-auto" data-section="payroll-days">
              <CardTitle hint="Chargé (brut si le coefficient manque). Réel : heures validées, sinon pointées. « Non confirmé » : heures planifiées d'un jour passé sans validation ni pointage.">
                Jour par jour
              </CardTitle>
              {!t.days.some((d) => d.planned.minutes > 0 || d.planned.gross !== null || d.actual || d.salesHt) ? (
                <p className="text-sm text-muted">Aucune heure ni vente sur la période.</p>
              ) : (
                <PhoneTable
                  className={`${tableClass} md:max-xl:[&_td]:px-1.5 md:max-xl:[&_th]:px-1.5 xl:min-w-[860px]`}
                >
                  <thead>
                    <tr>
                      <th>Jour</th>
                      <th className="text-right">Heures prévues</th>
                      <th className="text-right">Prévu</th>
                      <th className="text-right">Heures réelles</th>
                      <th className="text-right">Réel</th>
                      <th className="text-right">CA HT</th>
                      <th className="text-right">% CA réel</th>
                      <th className="text-right">% CA prévu</th>
                    </tr>
                  </thead>
                  <tbody>
                    {t.days
                      .filter((d) => d.planned.minutes > 0 || d.planned.gross !== null || d.actual || d.salesHt)
                      .map((d) => (
                        <tr key={d.date} data-day={d.date} className={d.overThreshold ? "bg-warning/10" : undefined}>
                          <td>
                            {dayLabel(d.date)}
                            {!d.past && <span className="ml-1 text-xs text-muted">à venir</span>}
                          </td>
                          <td className="num text-right">
                            {d.planned.minutes ? fmtPayrollHours(d.planned.minutes) : "—"}
                          </td>
                          <td className="num text-right">
                            {d.planned.minutes || d.planned.gross !== null ? amt(d.planned) : "—"}
                          </td>
                          <td className="num text-right">
                            {d.actual ? (
                              fmtPayrollHours(d.actual.minutes)
                            ) : d.past && d.planned.minutes ? (
                              <span className="text-warning">Non confirmé</span>
                            ) : (
                              "—"
                            )}
                            {d.actual && d.unconfirmedMinutes > 0 && (
                              <span className="block text-xs text-warning">
                                {fmtPayrollHours(d.unconfirmedMinutes)} non confirmées
                              </span>
                            )}
                          </td>
                          <td className="num text-right">{d.past ? amt(d.actual) : "—"}</td>
                          <td className="num text-right">
                            {d.salesHt ? (
                              eur(d.salesHt)
                            ) : (
                              <span className="text-muted">{t.canSales ? "Donnée manquante" : "Non visible"}</span>
                            )}
                          </td>
                          <td className={`num text-right ${d.overThreshold ? "font-semibold text-warning" : ""}`}>
                            {pctOrDash(d.ratioActual)}
                          </td>
                          <td className="num text-right">{pctOrDash(d.ratioPlanned)}</td>
                        </tr>
                      ))}
                  </tbody>
                </PhoneTable>
              )}
            </Card>
            {/* Côte à côte dès 1 280 px : sur iPad en paysage, « Heures réelles », « Part » et « CA HT » sortaient des cartes (audit 23/12). */}
            <div className="grid gap-6 xl:grid-cols-2">
              {t.withGroups ? (
                <>
                  <Card className="overflow-x-auto" data-section="payroll-positions">
                    <CardTitle hint="Poste du contrat en vigueur le jour travaillé. Part : réel du poste ÷ réel total.">
                      Par poste
                    </CardTitle>
                    <GroupTable
                      rows={t.positions.map((g) => ({ label: g.key, ...g }))}
                      head="Poste"
                      share={t.actualLoaded.value ?? t.actualGross.value}
                    />
                  </Card>
                  <Card className="overflow-x-auto" data-section="payroll-teams">
                    <CardTitle hint="Équipe du shift ; un pointage sans shift prend l'équipe de la fiche salarié.">
                      Par équipe
                    </CardTitle>
                    <GroupTable rows={t.teams.map((g) => ({ label: g.key, ...g }))} head="Équipe" />
                  </Card>
                </>
              ) : (
                <p className="text-xs text-muted" data-section="payroll-groups-reserved">
                  Détail par poste et par équipe : réservé aux rôles qui lisent la paie (un poste tenu par une seule
                  personne révélerait son salaire).
                </p>
              )}
              <Card className="overflow-x-auto" data-section="payroll-weeks">
                <CardTitle hint="« Prévu à date » : prévu limité aux jours où le réel est connu.">
                  Par semaine
                </CardTitle>
                <GroupTable
                  rows={t.weeks.map((g) => ({
                    label: `${frDate(g.from).slice(0, 5)} → ${frDate(g.to).slice(0, 5)}`,
                    ...g,
                  }))}
                  head="Semaine"
                  sales
                />
              </Card>
            </div>
          </PhoneFold>
        </div>
      )}
    </div>
  );
}

function GroupTable({
  rows,
  head,
  sales = false,
  share,
}: {
  rows: { label: string; planned: Amounts; actual: Amounts; comparablePlanned: Amounts; salesHt?: string | null }[];
  head: string;
  sales?: boolean;
  share?: string | null;
}) {
  if (!rows.length) return <p className="text-sm text-muted">Aucune heure sur la période.</p>;
  const withShare = share !== undefined;
  const partOf = (a: Amounts) => {
    const v = share ? (a.loaded ?? a.gross) : null;
    if (!share || v === null || Money.of(share).isZero()) return "—";
    return pct(Money.of(v).mul(100).div(share).round().toFixed());
  };
  return (
    <PhoneTable className={`${tableClass} [&_td:first-child]:min-w-32`}>
      <thead>
        <tr>
          <th>{head}</th>
          <th className="text-right">Prévu</th>
          <th className="text-right">Prévu à date</th>
          <th className="text-right">Réel</th>
          {withShare && <th className="text-right">Heures réelles</th>}
          {withShare && <th className="text-right">Part</th>}
          {sales && <th className="text-right">CA HT</th>}
        </tr>
      </thead>
      <tbody>
        {rows.map((r) => (
          <tr key={r.label} data-group={r.label}>
            <td>{r.label}</td>
            <td className="num text-right">{amt(r.planned)}</td>
            <td className="num text-right">{r.comparablePlanned.minutes ? amt(r.comparablePlanned) : "—"}</td>
            <td className="num text-right">{r.actual.minutes || r.actual.gross ? amt(r.actual) : "—"}</td>
            {withShare && (
              <td className="num text-right">{r.actual.minutes ? fmtPayrollHours(r.actual.minutes) : "—"}</td>
            )}
            {withShare && (
              <td className="num text-right">{r.actual.minutes || r.actual.gross ? partOf(r.actual) : "—"}</td>
            )}
            {sales && <td className="num text-right">{eur(r.salesHt)}</td>}
          </tr>
        ))}
      </tbody>
    </PhoneTable>
  );
}
