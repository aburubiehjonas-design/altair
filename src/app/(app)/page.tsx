import Link from "next/link";
import { redirect } from "next/navigation";
import type { Metadata } from "next";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { getOperatingResult, getTicketMetrics } from "@/lib/services/reporting";
import { Alert, Card, CardTitle, EmptyState, PageHeader, buttonClass } from "@/components/ui/primitives";
import { FigureCard } from "@/components/finance/figure";
import { RevenueChart } from "@/components/finance/revenue-chart";
import { ScopeFilter } from "@/components/shell/period-filter";
import { listAlerts, type AlertKind } from "@/lib/services/alerts";
import { dashboardTiles } from "@/lib/services/dashboard";
import { socialTile } from "@/lib/services/social";
import { budgetVsActual } from "@/lib/services/budget";
import { COGS_METHOD_LABEL, Money, formatEUR } from "@/lib/finance";
import { todayParis } from "@/lib/web/scope";
import { sameLastYear, sameYearsBack } from "@/lib/reports/period";
import { loadScope } from "./scope-data";
import { gettingStarted } from "@/lib/services/getting-started";
import { GettingStarted } from "@/components/onboarding/getting-started";
import type { ReactNode } from "react";
import { Activity, ArrowUpRight, Bell, Briefcase, CalendarCheck, CloudSun, Euro, HandCoins, Landmark, PackageSearch, Receipt, Share2, ShieldCheck, Star, Target, Users, Wallet, Wrench, type LucideIcon } from "lucide-react";
import { requestDashboardLayout } from "./request-cache";
import { landingFor } from "@/lib/shell/navigation";
import { teamDevelopmentTile } from "@/lib/services/team-development";
import { SIZE_CLASS, blockDef, presetLabel, visibleBlocks, type BlockKey } from "@/lib/dashboard/layouts";
import { dashboardToday } from "@/lib/services/dashboard-today";
import { FigureInline } from "@/components/finance/figure";
import { formatFigure } from "@/components/finance/figure";

const tile = "lift group relative block h-full rounded-[var(--radius-card)] border border-border bg-surface p-5 shadow-xs";
/** En-tête d'une tuile du centre de commande : pictogramme, libellé et flèche qui apparaît au survol. */
function TileLabel({ icon: I, children }: { icon: LucideIcon; children: ReactNode }) {
  return (
    <p className="flex items-center gap-2.5 text-[13px] font-medium text-muted">
      <span aria-hidden className="grid h-8 w-8 shrink-0 place-items-center rounded-[10px] bg-accent-soft text-accent"><I className="h-4 w-4" /></span>
      <span className="min-w-0 flex-1">{children}</span>
      <ArrowUpRight aria-hidden className="h-4 w-4 shrink-0 -translate-x-1 opacity-0 transition-all duration-200 group-hover:translate-x-0 group-hover:opacity-100" />
    </p>
  );
}
function SectionTitle({ children, hint }: { children: ReactNode; hint?: ReactNode }) {
  return <div className="mb-3 flex items-baseline justify-between gap-3"><h2 className="text-[17px] font-bold tracking-[-0.02em] text-fg">{children}</h2>{hint && <p className="text-xs text-muted">{hint}</p>}</div>;
}
const frDay = (iso: string) => iso.split("-").reverse().join("/");
/** « mardi 1 décembre 2026 » à partir d'une date ISO (affichage seul). */
const longDay = (iso: string) => new Date(`${iso}T12:00:00Z`).toLocaleDateString("fr-FR", { weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
/** Salutation selon l'heure de Paris. */
const greeting = () => (Number(new Date().toLocaleString("fr-FR", { hour: "2-digit", hour12: false, timeZone: "Europe/Paris" }).slice(0, 2)) >= 18 ? "Bonsoir" : "Bonjour");
export const metadata: Metadata = { title: "Tableau de bord" };
const ALERT_KIND_LABELS: [AlertKind, string][] = [["prix", "prix"], ["stock", "stock"], ["commande", "commande(s)"], ["reception", "écart(s) de réception"], ["avoir", "avoir(s)"], ["marge", "marge(s)"], ["fiche", "fiche(s) incomplète(s)"], ["masse_salariale", "masse salariale"], ["surstock", "surstock(s)"], ["peremption", "date(s) limite(s)"], ["ecart_fournisseur", "écart(s) fournisseur"], ["tresorerie", "trésorerie"]];

export default async function Dashboard({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const s0 = await requirePage();
  // Compte « Employé » : son espace remplace le centre de commande.
  // Compte sans centre de commande : sa page d'arrivée (espace salarié, HACCP, ou premier onglet permis, MET-011).
  if (!hasPermission(s0.ctx, "dashboard.view")) redirect(landingFor(s0.ctx, { hasEmployee: false }));
  const s = await requirePage("dashboard.view");
  const scope = await loadScope(s.ctx, await searchParams, { allowEmpty: true, closedDays: true });
  const canFinance = hasPermission(s.ctx, "finance.view");
  const start = hasPermission(s.ctx, "structure.manage") ? await gettingStarted(s.ctx) : null;
  const startCard = start?.show ? <GettingStarted steps={start.steps} done={start.done} total={start.total} /> : null;

  if (!scope.establishments.length) {
    return (
      <>
        <PageHeader eyebrow={s.org.name} title="Tableau de bord" />
        {startCard}
        <EmptyState title="Aucun établissement configuré" action={hasPermission(s.ctx, "structure.manage") ? <Link className={buttonClass()} href="/administration">Créer une société et un établissement</Link> : undefined}>
          Les indicateurs s&apos;afficheront dès qu&apos;un établissement aura été créé et que des ventes auront été importées.
        </EmptyState>
      </>
    );
  }
  const canSales = hasPermission(s.ctx, "sales.view");
  const today = todayParis();
  const social = hasPermission(s.ctx, "marketing.view") ? await socialTile(s.ctx, scope.establishmentIds) : null;
  const periods = [scope.period, sameLastYear(scope.period), sameYearsBack(scope.period, 2)] as const;
  // Tout est lancé en même temps : les lectures en base se chevauchent au lieu de s'enchaîner.
  const layout = await requestDashboardLayout(s.ctx);
  const shown = (...keys: BlockKey[]) => layout.blocks.some((b) => b.visible && keys.includes(b.key));
  const [results, metrics, alerts, tiles0, team, budget, day] = await Promise.all([
    canFinance ? Promise.all(periods.map((p) => getOperatingResult(s.ctx, scope.establishmentIds, p))) : [null, null, null],
    // Tickets et ticket moyen calculés en base (TEC-001) : aucune ligne de vente chargée pour les 3 périodes.
    canFinance && canSales ? Promise.all(periods.map((p) => getTicketMetrics(s.ctx, scope.establishmentIds, p))) : [null, null, null],
    listAlerts(s.ctx, scope.establishmentIds, today), dashboardTiles(s.ctx, scope.establishmentIds, scope.selection, today),
    layout.blocks.some((b) => b.key === "equipe" && b.visible) ? teamDevelopmentTile(s.ctx, scope.establishmentIds, today) : null,
    canFinance ? budgetVsActual(s.ctx, scope.establishmentIds, today.slice(0, 7), today) : null,
    // Widgets du jour (V2 § 2) : calculés seulement si l'un d'eux est affiché.
    shown("ventes_jour", "masse_salariale", "groupes", "commandes", "haccp", "maintenance", "acomptes", "meteo") ? dashboardToday(s.ctx, scope.establishmentIds, today) : null,
  ]);
  const [r, n1, n2] = results;
  const [m, m1, m2] = metrics;
  const budgetRevenue = budget?.lines.find((l) => l.key === "revenueHt");
  const q = scope.selection === "all" ? "" : `?e=${scope.selection}`;
  // Lien « Détail » : même établissement et même période que le tableau de bord.
  const resultQuery = new URLSearchParams({ ...(scope.selection === "all" ? {} : { e: scope.selection }), from: scope.period.from, to: scope.period.to }).toString();
  // Comparaisons N-1 / N-2 : signaler un changement de méthode du coût des marchandises (FIN-RESULT-001).
  const methodChanges = r ? ([["N-1", n1], ["N-2", n2]] as const).filter(([, x]) => x && x.cogsMethod.method !== r.cogsMethod.method)
    .map(([n, x]) => `en ${n} (${COGS_METHOD_LABEL[x!.cogsMethod.method].toLowerCase()}) qu'en N (${COGS_METHOD_LABEL[r.cogsMethod.method].toLowerCase()})`) : [];
  const alertDanger = alerts.some((a) => a.severity === "danger");
  const alertSummary = ALERT_KIND_LABELS.map(([k, l]) => [alerts.filter((a) => a.kind === k).length, l] as const).filter(([n]) => n > 0).map(([n, l]) => `${n} ${l}`).join(" · ");
  const scopeLabel = scope.selection === "all" ? `Groupe — ${scope.establishments.length} établissements` : scope.establishments.find((e) => e.id === scope.selection)?.name;

  const large: Partial<Record<BlockKey, ReactNode>> = !r ? {} : {
    activite: (
      <div><SectionTitle>Activité</SectionTitle><section aria-label="Activité" className="stagger grid gap-4 @xl:grid-cols-2 @4xl:grid-cols-3 @7xl:grid-cols-4">
        <FigureCard figure={r.revenueTtc} previous={n1?.revenueTtc} previous2={n2?.revenueTtc} />
        <FigureCard figure={r.revenueHt} previous={n1?.revenueHt} previous2={n2?.revenueHt} />
        <FigureCard figure={r.covers} previous={n1?.covers} previous2={n2?.covers} />
        <FigureCard figure={r.averageTicketTtc} previous={n1?.averageTicketTtc} previous2={n2?.averageTicketTtc} />
        {m && <FigureCard figure={m.tickets} previous={m1?.tickets} previous2={m2?.tickets} />}
        {m && <FigureCard figure={m.averageTicketTtc} previous={m1?.averageTicketTtc} previous2={m2?.averageTicketTtc} />}
      </section></div>
    ),
    rentabilite: (
      <div className="space-y-3">
        <SectionTitle hint="Estimations de gestion, jamais un résultat comptable">Rentabilité</SectionTitle>
        <section aria-label="Rentabilité" className="stagger !mt-0 grid gap-4 @xl:grid-cols-2 @4xl:grid-cols-3 @7xl:grid-cols-4">
          <FigureCard figure={r.operatingResult} previous={n1?.operatingResult} previous2={n2?.operatingResult} emphasis />
          <FigureCard figure={r.operatingMargin} previous={n1?.operatingMargin} previous2={n2?.operatingMargin} />
          <FigureCard figure={r.grossMargin} previous={n1?.grossMargin} previous2={n2?.grossMargin} />
          <FigureCard figure={r.grossMarginRate} previous={n1?.grossMarginRate} previous2={n2?.grossMarginRate} />
          <FigureCard figure={r.chargesHt} previous={n1?.chargesHt} previous2={n2?.chargesHt} lowerIsBetter />
          <FigureCard figure={r.primeCostRatio} previous={n1?.primeCostRatio} previous2={n2?.primeCostRatio} lowerIsBetter />
          <FigureCard figure={r.foodCostRatio} previous={n1?.foodCostRatio} previous2={n2?.foodCostRatio} lowerIsBetter />
          <FigureCard figure={r.beverageCostRatio} previous={n1?.beverageCostRatio} previous2={n2?.beverageCostRatio} lowerIsBetter />
          <FigureCard figure={r.laborCostRatio} previous={n1?.laborCostRatio} previous2={n2?.laborCostRatio} lowerIsBetter />
        </section>
        <p className="text-[11px] text-muted" data-cogs-method={r.cogsMethod.method}>
          Coût des marchandises : {r.cogsMethod.label}{r.excludedExpenses.length ? ` · ${r.excludedExpenses.length} charge(s) exclue(s) pour double comptage` : ""} · <Link href={`/finance/resultat?${resultQuery}`} className="text-accent hover:underline">Détail</Link>
        </p>
        {methodChanges.length > 0 && (
          <p className="text-[11px] text-warning" data-cogs-method-change>
            Comparaison à lire avec prudence : le coût des marchandises n&apos;est pas calculé de la même façon {methodChanges.join(" ; ")} (marge brute, ratios, charges et résultat).
          </p>
        )}
      </div>
    ),
    courbe: (
      <Card>
        <CardTitle hint={`Ventes présentes sur ${r.salesDaysCovered} jour(s) sur ${r.periodDays}`}>Chiffre d&apos;affaires HT par jour</CardTitle>
        <RevenueChart data={r.dailyRevenueHt} />
      </Card>
    ),
  };
  const tiles: Partial<Record<BlockKey, ReactNode>> = {
    alertes: (
      <Link href="/alertes" className={tile}>
        <TileLabel icon={Bell}>Alertes</TileLabel>
        <p className={`num mt-3 text-[26px] font-bold leading-none tracking-[-0.035em] ${alertDanger ? "text-danger" : ""}`}>{alerts.length}</p>
        <p className="mt-2 text-xs leading-snug text-muted">{alerts.length ? alertSummary || "À consulter" : "Rien à signaler"}</p>
      </Link>
    ),
    jour: tiles0.activity && (
      <Link href={tiles0.activity.present !== null ? `/pointeuse${q}` : `/achats/commandes${q}`} className={tile} data-tile="activite">
          <TileLabel icon={Activity}>Activité aujourd&apos;hui</TileLabel>
          <p className="num mt-3 text-[26px] font-bold leading-none tracking-[-0.035em]">{tiles0.activity.present === null ? "—" : `${tiles0.activity.present} présent${tiles0.activity.present > 1 ? "s" : ""}`}{tiles0.activity.planned ? <span className="text-sm font-normal tracking-normal text-muted"> / {tiles0.activity.planned} prévu{tiles0.activity.planned > 1 ? "s" : ""}</span> : null}</p>
          <ul className="mt-2 space-y-0.5 text-xs leading-snug text-muted">
            {tiles0.activity.onBreak > 0 && <li>{tiles0.activity.onBreak} en pause</li>}
            {tiles0.activity.deliveries !== null && (
              <li className={tiles0.activity.lateDeliveries ? "text-warning" : ""} data-activity="livraisons">
                {tiles0.activity.deliveries ? `${tiles0.activity.deliveries} livraison(s) attendue(s)${tiles0.activity.nextSuppliers.length ? ` : ${tiles0.activity.nextSuppliers.join(", ")}` : ""}` : "Aucune livraison attendue"}
                {tiles0.activity.lateDeliveries ? ` · ${tiles0.activity.lateDeliveries} en retard` : ""}
              </li>
            )}
            {tiles0.activity.tasksDone !== null && (
              <li className={tiles0.activity.tasksLate ? "text-danger" : ""} data-activity="taches">
                {tiles0.activity.tasksTotal ? `Tâches : ${tiles0.activity.tasksDone} / ${tiles0.activity.tasksTotal} faites${tiles0.activity.tasksLate ? ` · ${tiles0.activity.tasksLate} en retard` : ""}` : "Aucune tâche prévue aujourd'hui"}
              </li>
            )}
          </ul>
        </Link>
    ),
    budget: budget && (
      <Link href={`/finance/budget${q}`} className={tile} data-tile="budget">
        <TileLabel icon={Target}>Mois en cours (CA HT)</TileLabel>
        <p className={`num mt-3 text-[26px] font-bold leading-none tracking-[-0.035em] ${budgetRevenue?.favourable === true ? "text-success" : budgetRevenue?.favourable === false ? "text-danger" : "text-muted"}`}>
          {budgetRevenue?.attainment ? `${budgetRevenue.attainment.replace(".", ",")} %` : "—"}
        </p>
        <dl className="mt-2 space-y-0.5 text-xs leading-snug text-muted" data-month-cumul>
          <div className="flex justify-between gap-2"><dt>CA cumulé</dt><dd>{budgetRevenue ? <FigureInline figure={budgetRevenue.actual} /> : "Donnée manquante"}</dd></div>
          <div className="flex justify-between gap-2"><dt>Objectif cumulé</dt><dd className="num">{budgetRevenue?.targetToDate ?? budgetRevenue?.target ? formatEUR(Money.of((budgetRevenue.targetToDate ?? budgetRevenue.target)!)) : "Donnée manquante"}</dd></div>
          <div className="flex justify-between gap-2"><dt>Objectif du mois</dt><dd className="num">{budgetRevenue?.target ? formatEUR(Money.of(budgetRevenue.target)) : "Donnée manquante"}</dd></div>
        </dl>
        <p className="mt-2 text-[11px] leading-snug text-muted">{!budget.complete ? "Aucun objectif saisi pour ce mois : fixez-le dans Objectifs." : `Au prorata : ${budget.elapsed} j sur ${budget.daysInMonth}. Estimation, pas un résultat comptable.`}</p>
      </Link>
    ),
    banque: tiles0.bank && (
      <Link href={`/banque${q}`} className={tile} data-tile="banque">
        <TileLabel icon={Landmark}>Solde bancaire</TileLabel>
        <p className={`num mt-3 text-[26px] font-bold leading-none tracking-[-0.035em] ${tiles0.bank.balance?.startsWith("-") ? "text-danger" : ""}`}>{tiles0.bank.balance === null ? "Donnée manquante" : formatEUR(Money.of(tiles0.bank.balance))}</p>
        <p className="mt-2 text-xs leading-snug text-muted">{tiles0.bank.balance === null ? "Importez un relevé bancaire pour suivre la trésorerie." : `Relevés importés${tiles0.bank.lastOperation ? `, dernière opération le ${frDay(tiles0.bank.lastOperation)}` : ""}${tiles0.bank.covered < tiles0.bank.total ? ` · ${tiles0.bank.covered} établissement(s) sur ${tiles0.bank.total}` : ""}. Pennylane reste la comptabilité officielle.`}</p>
      </Link>
    ),
    factures: tiles0.bank && (
      <Link href={`/banque${q}`} className={tile} data-tile="factures">
        <TileLabel icon={Receipt}>Factures fournisseurs à payer (30 j)</TileLabel>
        <p className="num mt-3 text-[26px] font-bold leading-none tracking-[-0.035em]">{tiles0.bank.payables === null ? "Donnée manquante" : formatEUR(Money.of(tiles0.bank.payables))}</p>
        <p className={`mt-2 text-xs leading-snug ${tiles0.bank.overdue ? "text-danger" : "text-muted"}`}>{tiles0.bank.payables === null ? "Calculé dès qu'un compte bancaire est créé." : tiles0.bank.overdue ? `${tiles0.bank.overdue} facture(s) en retard ou payée(s) hors relevé` : "Factures non payées saisies dans Achats"}</p>
      </Link>
    ),
    reservations: tiles0.bookings && (
      <Link href={`/reservations${q}`} className={tile} data-tile="reservations">
        <TileLabel icon={CalendarCheck}>Réservations aujourd&apos;hui</TileLabel>
        <p className="num mt-3 text-[26px] font-bold leading-none tracking-[-0.035em]">{tiles0.bookings.withServices ? `${tiles0.bookings.count} · ${tiles0.bookings.covers} couv.` : "Donnée manquante"}</p>
        <p className="mt-2 text-xs leading-snug text-muted">{!tiles0.bookings.withServices ? "Configurez les horaires de service dans Réservations." : tiles0.bookings.pending ? `${tiles0.bookings.pending} à confirmer` : "Toutes confirmées"}</p>
      </Link>
    ),
    reseaux: social && (
      <Link href={`/reseaux-sociaux${q}`} className={tile} data-tile="reseaux">
        <TileLabel icon={Share2}>Réseaux sociaux (7 prochains jours)</TileLabel>
        <p className="num mt-3 text-[26px] font-bold leading-none tracking-[-0.035em]">{social.upcoming} publication{social.upcoming > 1 ? "s" : ""}</p>
        <p className={`mt-2 text-xs leading-snug ${social.toApprove ? "text-warning" : "text-muted"}`}>{social.toApprove ? `${social.toApprove} à valider` : social.next ? `Prochaine : ${frDay(social.next.day)} à ${social.next.time}${social.next.title ? ` · ${social.next.title}` : ""}` : "Programmez un visuel du Studio ou activez la préparation automatique."}</p>
      </Link>
    ),
    avis: tiles0.reviews && (
      <Link href={`/reputation${q}`} className={tile} data-tile="avis">
        <TileLabel icon={Star}>Avis clients</TileLabel>
        <p className="num mt-3 text-[26px] font-bold leading-none tracking-[-0.035em]">{tiles0.reviews.average === null ? "Donnée manquante" : `${tiles0.reviews.average.replace(".", ",")} / 5`}</p>
        <p className={`mt-2 text-xs leading-snug ${tiles0.reviews.lateNegative ? "text-danger" : "text-muted"}`}>{tiles0.reviews.count === 0 ? "Ajoutez ou importez vos avis dans Réputation." : tiles0.reviews.lateNegative ? `${tiles0.reviews.lateNegative} avis négatif(s) sans réponse depuis plus de 2 jours` : `${tiles0.reviews.count} avis · ${tiles0.reviews.unanswered} sans réponse`}</p>
      </Link>
    ),
    equipe: team && (
      <Link href={`/equipe/recrutement${q}`} className={tile} data-tile="equipe">
        <TileLabel icon={Users}>Équipe</TileLabel>
        <p className="num mt-3 text-[26px] font-bold leading-none tracking-[-0.035em]">{team.candidates} candidat{team.candidates > 1 ? "s" : ""}</p>
        <p className={`mt-2 text-xs leading-snug ${team.trainingsExpired || team.reviewsLate || team.onboardingLate ? "text-warning" : "text-muted"}`}>
          {[team.openings ? `${team.openings} poste(s) ouvert(s)` : null, team.onboardingOpen ? `${team.onboardingOpen} intégration(s) en cours${team.onboardingLate ? ` (${team.onboardingLate} étape(s) en retard)` : ""}` : null,
            team.trainingsExpired ? `${team.trainingsExpired} formation(s) expirée(s)` : null, team.trainingsSoon ? `${team.trainingsSoon} à renouveler` : null,
            team.reviewsLate ? `${team.reviewsLate} entretien(s) en retard` : null].filter(Boolean).join(" · ") || "Rien à signaler"}
        </p>
      </Link>
    ),
    ventes_jour: day?.sales && (
      <Link href={`/rapports/fermeture${q}`} className={tile} data-tile="ventes-jour">
        <TileLabel icon={Euro}>Ventes du jour</TileLabel>
        <div className="@container mt-3">
          <p className="num text-[26px] font-bold leading-none tracking-[-0.035em]" title={day.sales.ttc.formula}>{day.sales.ttc.value === null ? "Donnée manquante" : formatFigure(day.sales.ttc)}<span className="ml-1.5 text-xs font-normal tracking-normal text-muted">TTC</span></p>
          <dl className="mt-3 grid gap-x-6 gap-y-1 text-xs leading-snug text-muted @sm:grid-cols-2">
            <div className="flex justify-between gap-2"><dt>CA HT</dt><dd><FigureInline figure={day.sales.ht} /></dd></div>
            <div className="flex justify-between gap-2"><dt>Objectif du jour (HT)</dt><dd><FigureInline figure={day.sales.targetHt} /></dd></div>
            <div className="flex justify-between gap-2"><dt>Écart à l&apos;objectif</dt><dd className={day.sales.gapHt.value?.startsWith("-") ? "text-danger" : day.sales.gapHt.value ? "text-success" : ""}><FigureInline figure={day.sales.gapHt} prefix={day.sales.gapHt.value && !day.sales.gapHt.value.startsWith("-") ? "+" : ""} /></dd></div>
            <div className="flex justify-between gap-2" title={`Même jour de semaine un an avant (${frDay(day.sales.n1Day)})`}><dt>N-1 TTC ({frDay(day.sales.n1Day)})</dt><dd><FigureInline figure={day.sales.n1Ttc} /></dd></div>
            <div className="flex justify-between gap-2"><dt>Couverts</dt><dd><FigureInline figure={day.sales.covers} /></dd></div>
            <div className="flex justify-between gap-2"><dt>Ticket moyen</dt><dd><FigureInline figure={day.sales.averageTicket} /></dd></div>
            <div className="flex justify-between gap-2"><dt>Couvert moyen</dt><dd><FigureInline figure={day.sales.averageCover} /></dd></div>
          </dl>
          <p className="mt-2 text-[11px] leading-snug text-muted">Journée en cours : chiffres provisoires, issus des ventes importées. Pennylane reste la comptabilité officielle.</p>
        </div>
      </Link>
    ),
    masse_salariale: day?.payroll && (
      <Link href={`/finance/masse-salariale${q}`} className={tile} data-tile="masse-salariale">
        <TileLabel icon={Wallet}>Masse salariale du mois</TileLabel>
        <p className="num mt-3 text-[26px] font-bold leading-none tracking-[-0.035em]" title={day.payroll.actual.formula}>{day.payroll.actual.value === null ? "Donnée manquante" : formatFigure(day.payroll.actual)}<span className="ml-1.5 text-xs font-normal tracking-normal text-muted">réelle</span></p>
        <dl className="mt-2 space-y-0.5 text-xs leading-snug text-muted">
          <div className="flex justify-between gap-2"><dt>Prévue (planning)</dt><dd><FigureInline figure={day.payroll.planned} /></dd></div>
          {day.payroll.ratio && <div className="flex justify-between gap-2"><dt>Masse salariale / CA HT</dt><dd><FigureInline figure={day.payroll.ratio} /></dd></div>}
          {day.payroll.threshold && <div className="flex justify-between gap-2"><dt>Objectif</dt><dd><FigureInline figure={day.payroll.threshold} /></dd></div>}
        </dl>
        <p className="mt-2 text-[11px] leading-snug text-muted">{day.payroll.ratio ? "Estimation chargée (planning, pointages, contrats) : ce n'est pas la paie." : "Ratio et objectif affichés établissement par établissement."}</p>
      </Link>
    ),
    groupes: day?.groups && (
      <Link href={`/commercial${q}`} className={tile} data-tile="groupes">
        <TileLabel icon={Briefcase}>Groupes attendus aujourd&apos;hui</TileLabel>
        <p className="num mt-3 text-[26px] font-bold leading-none tracking-[-0.035em]">{day.groups.count}{day.groups.guests ? <span className="text-sm font-normal tracking-normal text-muted"> · {day.groups.guests} pers.</span> : null}</p>
        <p className="mt-2 text-xs leading-snug text-muted">{day.groups.count ? day.groups.names.join(", ") || "Voir les demandes" : "Aucun groupe prévu aujourd'hui"}</p>
      </Link>
    ),
    commandes: day?.orders && (
      <Link href={`/achats/commandes${q}`} className={tile} data-tile="commandes">
        <TileLabel icon={PackageSearch}>Commandes en attente</TileLabel>
        <p className="num mt-3 text-[26px] font-bold leading-none tracking-[-0.035em]">{day.orders.drafts + day.orders.awaiting}</p>
        <p className={`mt-2 text-xs leading-snug ${day.orders.drafts ? "text-warning" : "text-muted"}`}>{day.orders.drafts + day.orders.awaiting ? `${day.orders.drafts} à envoyer · ${day.orders.awaiting} envoyée(s) sans confirmation` : "Aucune commande en attente"}</p>
      </Link>
    ),
    haccp: day?.haccp && (
      <Link href={`/haccp${q}`} className={tile} data-tile="haccp">
        <TileLabel icon={ShieldCheck}>HACCP du jour</TileLabel>
        <p className={`num mt-3 text-[26px] font-bold leading-none tracking-[-0.035em] ${day.haccp.expected && day.haccp.done < day.haccp.expected ? "text-warning" : ""}`}>{day.haccp.expected ? `${day.haccp.done} / ${day.haccp.expected}` : "—"}</p>
        <p className="mt-2 text-xs leading-snug text-muted">{day.haccp.expected ? (day.haccp.done < day.haccp.expected ? `${day.haccp.expected - day.haccp.done} contrôle(s) encore à faire` : "Tous les contrôles du jour sont faits") : "Aucun contrôle programmé aujourd'hui"}</p>
      </Link>
    ),
    maintenance: day?.maintenance && (
      <Link href={`/maintenance${q}`} className={tile} data-tile="maintenance">
        <TileLabel icon={Wrench}>Maintenance urgente</TileLabel>
        <p className={`num mt-3 text-[26px] font-bold leading-none tracking-[-0.035em] ${day.maintenance.blocking ? "text-danger" : ""}`}>{day.maintenance.blocking}<span className="text-sm font-normal tracking-normal text-muted"> bloquante{day.maintenance.blocking > 1 ? "s" : ""}</span></p>
        <p className="mt-2 text-xs leading-snug text-muted">{day.maintenance.open ? `${day.maintenance.open} panne(s) non résolue(s) au total` : "Aucune panne en cours"}</p>
      </Link>
    ),
    acomptes: day?.deposits && (
      <Link href={`/commercial?f=encaissements${q ? `&${q.slice(1)}` : ""}`} className={tile} data-tile="acomptes">
        <TileLabel icon={HandCoins}>Devis : acomptes non reçus</TileLabel>
        <p className={`num mt-3 text-[26px] font-bold leading-none tracking-[-0.035em] ${day.deposits.count ? "text-warning" : ""}`}>{formatEUR(Money.of(day.deposits.amountTtc ?? "0"))}</p>
        <p className="mt-2 text-xs leading-snug text-muted">{day.deposits.count ? `${day.deposits.count} devis accepté(s) dont l'acompte n'est pas encaissé` : "Aucun acompte en attente"}</p>
      </Link>
    ),
    meteo: day && (
      <div className={tile.replace("lift ", "")} data-tile="meteo">
        <TileLabel icon={CloudSun}>Météo</TileLabel>
        {day.weather ? (
          <>
            <p className="num mt-3 text-[26px] font-bold leading-none tracking-[-0.035em]">{day.weather.tMax ? `${day.weather.tMax.replace(".", ",")} °C` : "Donnée manquante"}</p>
            <p className="mt-2 text-xs leading-snug text-muted">Relevé Météo-France (Paris) du {frDay(day.weather.day)}{day.weather.tMin ? ` · min ${day.weather.tMin.replace(".", ",")} °C` : ""}{day.weather.rainMm ? ` · pluie ${day.weather.rainMm.replace(".", ",")} mm` : ""}. Prévisions par établissement à venir.</p>
          </>
        ) : (
          <>
            <p className="mt-3 text-[26px] font-bold leading-none tracking-[-0.035em] text-muted">Donnée manquante</p>
            <p className="mt-2 text-xs leading-snug text-muted">Aucun relevé Météo-France récent. Prévisions par établissement à venir.</p>
          </>
        )}
      </div>
    ),
  };
  const widgets = visibleBlocks(layout.blocks, (k) => layout.allowed(k) && (blockDef(k).size === "large" ? !!large[k] : !!tiles[k]));
  const layoutHas = shown;

  return (
    <>
      <header className="ink relative mb-8 overflow-hidden rounded-[24px] bg-side px-6 py-7 shadow-float sm:px-9 sm:py-9" data-hero>
        <div aria-hidden className="pointer-events-none absolute inset-0 bg-[radial-gradient(60%_90%_at_88%_0%,var(--ink-glow),transparent_70%),radial-gradient(40%_70%_at_0%_100%,rgb(242_179_76/0.16),transparent_70%)]" />
        <div aria-hidden className="grain-grid pointer-events-none absolute inset-0 opacity-40" />
        <div className="relative flex flex-col gap-7 2xl:flex-row 2xl:items-end 2xl:justify-between">
          <div className="min-w-0">
            <p className="inline-flex items-center gap-2 text-[11px] font-semibold uppercase tracking-[0.16em] text-accent"><span aria-hidden className="h-1.5 w-1.5 rounded-full bg-aube" />{s.org.name} · <span className="normal-case tracking-normal text-muted">{longDay(today)}</span></p>
            <p className="mt-3 font-serif text-[38px] italic leading-[1.05] text-fg sm:text-[46px]">{greeting()}, {s.user.displayName.split(/\s+/)[0]}.</p>
            <h1 className="mt-2 text-lg font-semibold tracking-[-0.01em] text-fg/90">Tableau de bord</h1>
            <p className="mt-2 max-w-2xl text-sm leading-relaxed text-muted">{scopeLabel}. Chaque chiffre indique sa source, sa formule et son statut. Aucune estimation n&apos;est présentée comme un résultat comptable.</p>
          </div>
          <ScopeFilter action="/" establishments={scope.establishments} selected={scope.selection} from={scope.period.from} to={scope.period.to} />
        </div>
      </header>
      {scope.error && <div className="mb-4"><Alert tone="warning" title={scope.error} /></div>}
      {scope.defaulted && !scope.error && <p className="mb-4 text-xs text-muted">Période par défaut : jours clos seulement ({scope.period.from.split("-").reverse().join("/")} au {scope.period.to.split("-").reverse().join("/")}), la journée en cours n&apos;étant pas terminée{scope.period.from.slice(0, 7) !== todayParis().slice(0, 7) ? <> ; en tout début de mois, le mois précédent entier. <Link className="underline" href={`/?e=${scope.selection}&from=${todayParis().slice(0, 8)}01&to=${todayParis()}`}>Voir le mois en cours</Link></> : "."}</p>}
      {startCard}
      {!r && layoutHas("activite", "rentabilite", "courbe") && <div className="mb-6"><Alert tone="info" title="Indicateurs financiers non accessibles avec votre rôle." /></div>}
      {r && r.revenueHt.value === null && layoutHas("activite", "rentabilite", "courbe") && (
        <div className="mb-6"><Alert tone="info" title="Aucune vente sur cette période.">
          Importez un fichier de ventes depuis <Link href="/ventes" className="text-accent hover:underline">Ventes</Link> pour alimenter le tableau de bord.
        </Alert></div>
      )}
      <div className="mb-3 flex justify-end"><Link href="/tableau-de-bord" className={buttonClass("secondary", "sm")} data-customize>Personnaliser les widgets</Link></div>
      <div className="stagger grid grid-flow-row-dense gap-4 sm:grid-cols-2 xl:grid-cols-4" data-dashboard-layout={layout.preset}>
        {widgets.map((b) => (
          <div key={b.key} className={`@container min-w-0 ${SIZE_CLASS[b.size]}`} data-block={b.key} data-size={b.size}>
            {blockDef(b.key).size === "large" ? large[b.key] : tiles[b.key]}
          </div>
        ))}
      </div>
      {!widgets.length && <EmptyState title="Aucun widget affiché" action={<Link href="/tableau-de-bord" className={buttonClass("secondary", "sm")}>Choisir les widgets</Link>}>Votre tableau de bord est vide : choisissez une fonction ou les widgets à afficher.</EmptyState>}
      <p className="mt-6 text-[11px] text-muted" data-layout-hint>
        Affichage : {presetLabel(layout.preset)}{!layout.saved && layout.suggested !== "complet" ? " (proposé pour votre fonction)" : ""} · <Link href="/tableau-de-bord" className="text-accent hover:underline">Personnaliser le tableau de bord</Link>
      </p>
    </>
  );
}
