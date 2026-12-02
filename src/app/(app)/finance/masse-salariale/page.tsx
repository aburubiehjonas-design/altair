import type { Metadata } from "next";
import Link from "next/link";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { getPayrollParameters } from "@/lib/services/payroll-cost";
import { getPayrollTracking, PayrollTrackingError } from "@/lib/services/payroll-tracking";
import { listPayrollBonuses } from "@/lib/services/payroll-bonuses";
import { listEmployees } from "@/lib/services/team";
import { Alert, Card, CardTitle, Input, Label, PageHeader, Select, tableClass } from "@/components/ui/primitives";
import { ActionForm } from "@/components/ui/action-form";
import { FigureCard } from "@/components/finance/figure";
import { todayParis } from "@/lib/web/scope";
import { Money, formatEUR, fmtPayrollHours, type Amounts } from "@/lib/finance";
import { addDays, mondayOf } from "@/lib/team/planning";
import { loadScope } from "../../scope-data";
import { createPayrollBonusAction, deletePayrollBonusAction, deletePayrollParametersAction, savePayrollParametersAction } from "./actions";

export const metadata: Metadata = { title: "Masse salariale" };

const frDate = (iso: string) => iso.split("-").reverse().join("/");
const pct = (v: string | null) => (v === null ? "Donnée manquante" : `${v.replace(/\.?0+$/, "").replace(".", ",")} %`);

export default async function PayrollSettingsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const s = await requirePage("finance.view");
  const scope = await loadScope(s.ctx, await searchParams, { allowAll: false });
  const est = scope.establishments.find((e) => e.id === scope.selection) ?? null;
  const canEdit = hasPermission(s.ctx, "budget.manage");
  const today = todayParis();
  const sp = await searchParams;
  const one = (k: string) => (typeof sp[k] === "string" ? (sp[k] as string) : "");
  const iso = /^\d{4}-\d{2}-\d{2}$/;
  const monthStart = `${today.slice(0, 7)}-01`;
  const monthEnd = lastDayOfMonth(monthStart);
  const presets = [
    { key: "semaine", label: "Cette semaine", from: mondayOf(today), to: addDays(mondayOf(today), 6) },
    { key: "semaine-suivante", label: "Semaine prochaine", from: addDays(mondayOf(today), 7), to: addDays(mondayOf(today), 13) },
    { key: "mois", label: "Ce mois", from: monthStart, to: monthEnd },
    { key: "mois-precedent", label: "Mois précédent", from: `${addDays(monthStart, -1).slice(0, 7)}-01`, to: addDays(monthStart, -1) },
  ];
  const preset = presets.find((x) => x.key === one("p"));
  const period = preset ? { from: preset.from, to: preset.to }
    : iso.test(one("from")) && iso.test(one("to")) && one("from") <= one("to") ? { from: one("from"), to: one("to") } : { from: monthStart, to: monthEnd };
  const canBonus = hasPermission(s.ctx.role, "team.sensitive") && hasPermission(s.ctx.role, "team.view");
  const [versions, tr, bonuses, people] = est ? await Promise.all([
    getPayrollParameters(s.ctx, est.id),
    getPayrollTracking(s.ctx, est.id, period, today).catch((e: unknown) => { if (e instanceof PayrollTrackingError) return e.message; throw e; }),
    // Lecture en échec : « Donnée manquante », jamais « aucune prime » (TEC-008).
    canBonus ? listPayrollBonuses(s.ctx, est.id, period).catch((e: unknown) => { console.error("[masse salariale] primes illisibles", e); return null; }) : Promise.resolve([]),
    canBonus ? listEmployees(s.ctx, [est.id]) : Promise.resolve([]),
  ]) : [[], null, [], []] as const;
  const t = typeof tr === "string" ? null : tr;
  // Une version sans coefficient (seuil seul) reprend le coefficient de la version précédente (`chargeRateAt`).
  const current = versions.find((v) => v.effectiveFrom <= today && v.employerChargePct !== null) ?? null;

  return (
    <>
      <PageHeader eyebrow="ALTAIR Finance" title="Masse salariale"
        description="Prévu (planning) et réel (heures validées, sinon pointées) × taux horaire brut du contrat × (1 + coefficient de charges patronales), comparés au chiffre d'affaires importé. Estimation de gestion : elle ne remplace ni les bulletins de paie (cabinet de paie ou expert-comptable) ni la comptabilité Pennylane."
        actions={
          <form method="get" action="/finance/masse-salariale" className="flex flex-wrap items-end gap-2" aria-label="Choisir l'établissement et la période">
            <div><label htmlFor="ms-e" className="mb-1 block text-[11px] text-muted">Établissement</label>
              <Select id="ms-e" name="e" defaultValue={scope.selection} className="h-9 min-w-48 text-[13px]">
                {scope.establishments.map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}
              </Select></div>
            <div><label htmlFor="ms-du" className="mb-1 block text-[11px] text-muted">Du</label><Input id="ms-du" name="from" type="date" defaultValue={period.from} className="h-9 text-[13px]" /></div>
            <div><label htmlFor="ms-au" className="mb-1 block text-[11px] text-muted">Au</label><Input id="ms-au" name="to" type="date" defaultValue={period.to} className="h-9 text-[13px]" /></div>
            <button type="submit" className="h-9 rounded-[10px] border border-border bg-surface font-semibold shadow-xs hover:border-border-strong hover:bg-surface-2 px-3 text-sm">Afficher</button>
          </form>
        } />
      {!est ? <Alert tone="info" title="Aucun établissement accessible." /> : (
        <>
          <nav aria-label="Périodes rapides" className="mb-4 flex flex-wrap gap-2 text-xs">
            {presets.map((x) => (
              <Link key={x.key} href={`/finance/masse-salariale?e=${est.id}&p=${x.key}`}
                className={`rounded-full border px-3 py-1 ${x.from === period.from && x.to === period.to ? "border-accent text-accent" : "border-border hover:border-accent"}`}>{x.label}</Link>
            ))}
          </nav>
          {typeof tr === "string" && <Alert tone="warning" title={tr} />}
          {t && <Tracking t={t} est={est.id} period={period} today={today} />}

          <div className="mt-4">
            {current?.employerChargePct
              ? <Alert tone="info" title={`Coefficient de charges patronales en vigueur : ${pct(current.employerChargePct)} (à valider par l'expert-comptable)`}>{current.sourceNote ?? "Origine du taux non précisée."}</Alert>
              : <Alert tone="warning" title="Coefficient de charges patronales : Donnée manquante — à renseigner">Sans coefficient, la masse salariale chargée n&apos;est pas calculée et rien n&apos;est injecté dans le résultat estimé. ALTAIR ne propose aucun taux par défaut.</Alert>}
          </div>

          {canBonus && (
            <Card className="mt-6" data-section="payroll-bonuses">
              <CardTitle hint="Saisie de secours tant que la paie n'est pas importée : chaque prime s'ajoute au prévu et au réel de son jour, chargée avec le coefficient en vigueur. Les repas pris sur place sont valorisés tout seuls (repas validés au planning × valeur du repas des paramètres).">Primes de la période</CardTitle>
              {bonuses === null ? <p className="text-sm text-warning" data-bonuses-missing>Donnée manquante : les primes de la période n&apos;ont pas pu être lues. Rechargez la page.</p> : bonuses.length === 0 ? <p className="text-sm text-muted">Aucune prime saisie du {frDate(period.from)} au {frDate(period.to)}.</p> : (
                <div className="overflow-x-auto">
                  <table className={tableClass}>
                    <thead><tr><th>Date</th><th>Salarié</th><th>Libellé</th><th className="text-right">Montant brut</th><th><span className="sr-only">Actions</span></th></tr></thead>
                    <tbody>
                      {bonuses.map((b) => (
                        <tr key={b.id} data-bonus={b.label}>
                          <td>{frDate(b.date)}</td><td>{b.firstName} {b.lastName}</td><td>{b.label}</td><td className="num text-right">{eur(b.amountGross)}</td>
                          <td>
                            <ActionForm action={deletePayrollBonusAction} hidden={{ id: b.id }} submit="Supprimer" confirm="Supprimer cette prime ?" className="flex items-center gap-2 space-y-0" buttonClass="h-8 rounded-[10px] border border-border bg-surface font-semibold shadow-xs hover:border-danger hover:bg-surface-2 px-2.5 text-xs">
                              <Input name="reason" required minLength={3} placeholder="Motif" aria-label="Motif de suppression" className="h-8 w-32 text-xs" />
                            </ActionForm>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
              <ActionForm action={createPayrollBonusAction} hidden={{ establishmentId: est.id }} submit="Ajouter la prime" className="mt-3 space-y-3">
                <div className="grid gap-3 sm:grid-cols-4">
                  <div><Label htmlFor="pb-emp" required>Salarié</Label>
                    <Select id="pb-emp" name="employeeId" required defaultValue="">
                      <option value="" disabled>Choisir…</option>
                      {people.map(({ employee: e }) => <option key={e.id} value={e.id}>{e.firstName} {e.lastName}</option>)}
                    </Select></div>
                  <div><Label htmlFor="pb-date" required>Date</Label><Input id="pb-date" name="date" type="date" required defaultValue={today < period.from ? period.from : today > period.to ? period.to : today} /></div>
                  <div><Label htmlFor="pb-label" required>Libellé</Label><Input id="pb-label" name="label" required maxLength={120} placeholder="ex. prime de fin d'année" /></div>
                  <div><Label htmlFor="pb-amount" required>Montant brut (€)</Label><Input id="pb-amount" name="amountGross" inputMode="decimal" required placeholder="ex. 150" /></div>
                </div>
              </ActionForm>
            </Card>
          )}

          <Card className="mt-6" data-section="payroll-versions">
            <CardTitle hint="Une version s'applique à partir de sa date d'effet jusqu'à la suivante : les mois passés (N-1, N-2) gardent le taux de leur époque.">Paramètres — {est.name}</CardTitle>
            {versions.length === 0 ? <p className="text-sm text-muted">Aucune version enregistrée.</p> : (
              <div className="overflow-x-auto">
                <table className={tableClass}>
                  <thead><tr><th>À partir du</th><th className="text-right">Charges patronales</th><th className="text-right">Seuil d&apos;alerte</th><th className="text-right">Productivité min.</th><th className="text-right">Repas</th><th>Origine du taux</th><th>Saisi par</th>{canEdit && <th><span className="sr-only">Actions</span></th>}</tr></thead>
                  <tbody>
                    {versions.map((v) => (
                      <tr key={v.id} data-version={v.effectiveFrom}>
                        <td>{frDate(v.effectiveFrom)}</td>
                        <td className="num text-right">{v.employerChargePct !== null ? pct(v.employerChargePct) : <span className="text-muted">Version précédente</span>}</td>
                        <td className="num text-right">{v.laborAlertPct ? pct(v.laborAlertPct) : <span className="text-muted">Version précédente, sinon objectif du budget</span>}</td>
                        <td className="num text-right">{v.minProductivityHt ? `${v.minProductivityHt.replace(".", ",")} €/h` : <span className="text-muted">Version précédente</span>}</td>
                        <td className="num text-right">{v.mealValue ? eur(v.mealValue) : <span className="text-muted">Version précédente</span>}</td>
                        <td className="text-xs">{v.sourceNote ?? "—"}</td>
                        <td className="text-xs text-muted">{v.author}</td>
                        {canEdit && (
                          <td>
                            <ActionForm action={deletePayrollParametersAction} hidden={{ id: v.id }} submit="Supprimer" confirm="Supprimer cette version ? Les calculs des périodes concernées changeront." className="flex items-center gap-2 space-y-0" buttonClass="h-8 rounded-[10px] border border-border bg-surface font-semibold shadow-xs hover:border-danger hover:bg-surface-2 px-2.5 text-xs">
                              <Input name="reason" required minLength={3} placeholder="Motif" aria-label="Motif de suppression" className="h-8 w-32 text-xs" />
                            </ActionForm>
                          </td>
                        )}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>

          {canEdit ? (
            <Card className="mt-6" data-section="payroll-form">
              <CardTitle hint="Taux fourni par votre expert-comptable ou votre cabinet de paie. ALTAIR ne propose aucun taux par défaut. La même date d'effet remplace la version existante.">Nouvelle version</CardTitle>
              <ActionForm action={savePayrollParametersAction} hidden={{ establishmentId: est.id }} submit="Enregistrer" className="space-y-3">
                <div className="grid items-end gap-3 sm:grid-cols-2">
                  <div><Label htmlFor="ms-from" required>À partir du</Label><Input id="ms-from" name="effectiveFrom" type="date" required defaultValue={monthStart} /></div>
                  <div><Label htmlFor="ms-coef">Charges patronales (% du brut)</Label><Input id="ms-coef" name="employerChargePct" inputMode="decimal" placeholder="vide : version précédente" /></div>
                  <div><Label htmlFor="ms-seuil">Seuil d&apos;alerte (% du CA HT)</Label><Input id="ms-seuil" name="laborAlertPct" inputMode="decimal" placeholder="vide : version précédente, sinon budget" /></div>
                  <div><Label htmlFor="ms-prod">Productivité minimale (€ HT / heure)</Label><Input id="ms-prod" name="minProductivityHt" inputMode="decimal" placeholder="ex. 60 ; vide : version précédente" /></div>
                </div>
                <div className="grid items-end gap-3 sm:grid-cols-2">
                  <div><Label htmlFor="ms-meal">Valeur d&apos;un repas (avantage en nature, €)</Label><Input id="ms-meal" name="mealValue" inputMode="decimal" placeholder="à valider par l'expert-comptable" /></div>
                </div>
                <div><Label htmlFor="ms-note">Origine du taux</Label><Input id="ms-note" name="sourceNote" maxLength={300} placeholder="ex. taux transmis par le cabinet le 12/11/2026" /></div>
                <p className="text-[11px] text-muted">Le coefficient est affiché partout avec la mention « à valider par l&apos;expert-comptable ». Un champ laissé vide reprend la valeur de la version précédente (même date d&apos;effet : la valeur déjà saisie est gardée ; pour l&apos;effacer, supprimez la version). Sans seuil ni objectif labor cost au budget du mois, aucune alerte n&apos;est émise.</p>
              </ActionForm>
            </Card>
          ) : <p className="mt-4 text-xs text-muted">Lecture seule : la direction ou le comptable renseignent ces paramètres.</p>}
        </>
      )}
    </>
  );
}

function lastDayOfMonth(first: string) {
  const [y, m] = first.split("-").map(Number) as [number, number];
  return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
}
const eur = (v: string | null | undefined) => (v === null || v === undefined ? "Donnée manquante" : formatEUR(Money.of(v)));
const pctOrDash = (v: string | null) => (v === null ? "—" : `${v.replace(".", ",")} %`);
const amt = (a: Amounts | null) => (a === null ? <span className="text-muted">Donnée manquante</span> : a.loaded !== null ? eur(a.loaded) : a.gross !== null ? <span title="Brut : coefficient de charges non renseigné">{eur(a.gross)} brut</span> : <span className="text-muted">Donnée manquante</span>);
const DAY_SHORT = ["Lun", "Mar", "Mer", "Jeu", "Ven", "Sam", "Dim"];
const dayLabel = (iso: string) => `${DAY_SHORT[(new Date(`${iso}T00:00:00Z`).getUTCDay() + 6) % 7]} ${iso.slice(8, 10)}/${iso.slice(5, 7)}`;

type TrackingData = Awaited<ReturnType<typeof getPayrollTracking>>;

function Tracking({ t, est, period, today }: { t: TrackingData; est: string; period: { from: string; to: string }; today: string }) {
  const over = t.daysOverThreshold.length;
  const varianceUp = t.variance.value !== null && t.variance.value.startsWith("-") === false && t.variance.value !== "0.00";
  return (
    <div data-section="payroll-tracking">
      {over > 0 && (
        <Alert tone="warning" title={`${over} jour(s) au-dessus du seuil masse salariale / CA (${pct(t.threshold.value)})`}>
          {t.daysOverThreshold.map((d) => frDate(d)).join(", ")}. Vérifiez l&apos;organisation des prochains services ; le réel est une estimation à valider par le cabinet de paie.
        </Alert>
      )}
      {varianceUp && (
        <div className="mt-2"><Alert tone="info" title={`Réel au-dessus du prévu de ${eur(t.variance.value)} sur les jours réalisés`}>Comparez jour par jour ci-dessous : heures non planifiées, dépassements ou shifts ajoutés.</Alert></div>
      )}
      <section aria-label="Prévu et réel" className="mt-4 grid items-start gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <FigureCard figure={t.plannedLoaded} />
        <FigureCard figure={t.actualLoaded} emphasis />
        <FigureCard figure={t.variance} />
        <FigureCard figure={t.projection} />
      </section>
      <section aria-label="Ratio au chiffre d'affaires" className="mt-4 grid items-start gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <FigureCard figure={t.salesHt} />
        <FigureCard figure={t.ratioActual} lowerIsBetter />
        <FigureCard figure={t.ratioPlanned} lowerIsBetter />
        <FigureCard figure={t.threshold} />
      </section>
      <p className="mt-2 text-xs text-muted">Du {frDate(period.from)} au {frDate(period.to)} ; réel arrêté au {frDate(today < period.to ? today : period.to)}. Brut : prévu {eur(t.plannedGross.value)}, réel {eur(t.actualGross.value)}. Primes et repas inclus : {t.extras.value === null ? "aucun" : eur(t.extras.value)}. Détail et recoupements avec la paie saisie : <Link className="text-accent hover:underline" href={`/finance/resultat?e=${est}&from=${period.from}&to=${period.to}`}>Finance › Résultat</Link>.</p>
      {t.warnings.length > 0 && <ul className="mt-2 list-disc space-y-1 pl-5 text-xs text-muted">{t.warnings.map((w) => <li key={w}>{w}</li>)}</ul>}

      {!t.withDetail ? (
        <p className="mt-6 text-xs text-muted">Détail par jour, par semaine et par équipe : réservé aux rôles qui voient l&apos;équipe (un montant journalier pourrait révéler un salaire).</p>
      ) : (
        <>
          <Card className="mt-6 overflow-x-auto" data-section="payroll-days">
            <CardTitle hint="Chargé (brut si le coefficient manque). Réel : heures validées, sinon pointées. « Non confirmé » : heures planifiées d'un jour passé sans validation ni pointage.">Jour par jour</CardTitle>
            {!t.days.some((d) => d.planned.minutes > 0 || d.planned.gross !== null || d.actual || d.salesHt) ? <p className="text-sm text-muted">Aucune heure ni vente sur la période.</p> : (
            <table className={`${tableClass} min-w-[860px]`}>
              <thead><tr><th>Jour</th><th className="text-right">Heures prévues</th><th className="text-right">Prévu</th><th className="text-right">Heures réelles</th><th className="text-right">Réel</th><th className="text-right">CA HT</th><th className="text-right">% CA réel</th><th className="text-right">% CA prévu</th></tr></thead>
              <tbody>
                {t.days.filter((d) => d.planned.minutes > 0 || d.planned.gross !== null || d.actual || d.salesHt).map((d) => (
                  <tr key={d.date} data-day={d.date} className={d.overThreshold ? "bg-warning/10" : undefined}>
                    <td>{dayLabel(d.date)}{!d.past && <span className="ml-1 text-[11px] text-muted">à venir</span>}</td>
                    <td className="num text-right">{d.planned.minutes ? fmtPayrollHours(d.planned.minutes) : "—"}</td>
                    <td className="num text-right">{d.planned.minutes || d.planned.gross !== null ? amt(d.planned) : "—"}</td>
                    <td className="num text-right">{d.actual ? fmtPayrollHours(d.actual.minutes) : d.past && d.planned.minutes ? <span className="text-warning">Non confirmé</span> : "—"}{d.actual && d.unconfirmedMinutes > 0 && <span className="block text-[11px] text-warning">{fmtPayrollHours(d.unconfirmedMinutes)} non confirmées</span>}</td>
                    <td className="num text-right">{d.past ? amt(d.actual) : "—"}</td>
                    <td className="num text-right">{d.salesHt ? eur(d.salesHt) : <span className="text-muted">{t.canSales ? "Donnée manquante" : "Non visible"}</span>}</td>
                    <td className={`num text-right ${d.overThreshold ? "font-semibold text-warning" : ""}`}>{pctOrDash(d.ratioActual)}</td>
                    <td className="num text-right">{pctOrDash(d.ratioPlanned)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            )}
          </Card>
          <div className="mt-6 grid gap-6 lg:grid-cols-2">
            <Card className="overflow-x-auto" data-section="payroll-teams">
              <CardTitle hint="Équipe du shift ; un pointage sans shift prend l'équipe de la fiche salarié.">Par équipe</CardTitle>
              <GroupTable rows={t.teams.map((g) => ({ label: g.key, ...g }))} />
            </Card>
            <Card className="overflow-x-auto" data-section="payroll-weeks">
              <CardTitle hint="« Prévu à date » : prévu limité aux jours où le réel est connu.">Par semaine</CardTitle>
              <GroupTable rows={t.weeks.map((g) => ({ label: `${frDate(g.from).slice(0, 5)} → ${frDate(g.to).slice(0, 5)}`, ...g }))} sales />
            </Card>
          </div>
        </>
      )}
    </div>
  );
}

function GroupTable({ rows, sales = false }: { rows: { label: string; planned: Amounts; actual: Amounts; comparablePlanned: Amounts; salesHt?: string | null }[]; sales?: boolean }) {
  if (!rows.length) return <p className="text-sm text-muted">Aucune heure sur la période.</p>;
  return (
    <table className={tableClass}>
      <thead><tr><th>{sales ? "Semaine" : "Équipe"}</th><th className="text-right">Prévu</th><th className="text-right">Prévu à date</th><th className="text-right">Réel</th>{sales && <th className="text-right">CA HT</th>}</tr></thead>
      <tbody>
        {rows.map((r) => (
          <tr key={r.label}>
            <td>{r.label}</td>
            <td className="num text-right">{amt(r.planned)}</td>
            <td className="num text-right">{r.comparablePlanned.minutes ? amt(r.comparablePlanned) : "—"}</td>
            <td className="num text-right">{r.actual.minutes || r.actual.gross ? amt(r.actual) : "—"}</td>
            {sales && <td className="num text-right">{eur(r.salesHt)}</td>}
          </tr>
        ))}
      </tbody>
    </table>
  );
}
