import Link from "next/link";
import { redirect } from "next/navigation";
import type { Metadata } from "next";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { getOperatingResult, getSalesMetrics } from "@/lib/services/reporting";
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
import { getDashboardLayout } from "@/lib/services/dashboard-layout";
import { teamDevelopmentTile } from "@/lib/services/team-development";
import { blockDef, presetLabel, renderGroups, type BlockKey } from "@/lib/dashboard/layouts";

const tile = "block rounded-[var(--radius-card)] border border-border bg-surface p-5 hover:border-accent";
const frDay = (iso: string) => iso.split("-").reverse().join("/");
export const metadata: Metadata = { title: "Centre de commande" };
const ALERT_KIND_LABELS: [AlertKind, string][] = [["prix", "prix"], ["stock", "stock"], ["commande", "commande(s)"], ["reception", "écart(s) de réception"], ["avoir", "avoir(s)"], ["marge", "marge(s)"], ["fiche", "fiche(s) incomplète(s)"], ["masse_salariale", "masse salariale"], ["surstock", "surstock(s)"], ["peremption", "date(s) limite(s)"], ["ecart_fournisseur", "écart(s) fournisseur"], ["tresorerie", "trésorerie"]];

export default async function Dashboard({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const s0 = await requirePage();
  // Compte « Employé » : son espace remplace le centre de commande.
  if (!hasPermission(s0.ctx, "dashboard.view") && hasPermission(s0.ctx, "self.view")) redirect("/moi");
  if (!hasPermission(s0.ctx, "dashboard.view") && hasPermission(s0.ctx, "haccp.view")) redirect("/haccp");
  const s = await requirePage("dashboard.view");
  const scope = await loadScope(s.ctx, await searchParams, { allowEmpty: true });
  const canFinance = hasPermission(s.ctx, "finance.view");
  const start = hasPermission(s.ctx, "structure.manage") ? await gettingStarted(s.ctx) : null;
  const startCard = start?.show ? <GettingStarted steps={start.steps} done={start.done} total={start.total} /> : null;

  if (!scope.establishments.length) {
    return (
      <>
        <PageHeader eyebrow={s.org.name} title="Centre de commande" />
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
  const layout = await getDashboardLayout(s.ctx);
  const [results, metrics, alerts, tiles0, team, budget] = await Promise.all([
    canFinance ? Promise.all(periods.map((p) => getOperatingResult(s.ctx, scope.establishmentIds, p))) : [null, null, null],
    canFinance && canSales ? Promise.all(periods.map((p) => getSalesMetrics(s.ctx, scope.establishmentIds, p))) : [null, null, null],
    listAlerts(s.ctx, scope.establishmentIds, today), dashboardTiles(s.ctx, scope.establishmentIds, scope.selection, today),
    layout.blocks.some((b) => b.key === "equipe" && b.visible) ? teamDevelopmentTile(s.ctx, scope.establishmentIds, today) : null,
    canFinance ? budgetVsActual(s.ctx, scope.establishmentIds, today.slice(0, 7), today) : null,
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
      <section aria-label="Activité" className="grid items-start gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <FigureCard figure={r.revenueTtc} previous={n1?.revenueTtc} previous2={n2?.revenueTtc} />
        <FigureCard figure={r.revenueHt} previous={n1?.revenueHt} previous2={n2?.revenueHt} />
        <FigureCard figure={r.covers} previous={n1?.covers} previous2={n2?.covers} />
        <FigureCard figure={r.averageTicketTtc} previous={n1?.averageTicketTtc} previous2={n2?.averageTicketTtc} />
        {m && <FigureCard figure={m.tickets} previous={m1?.tickets} previous2={m2?.tickets} />}
        {m && <FigureCard figure={m.averageTicketTtc} previous={m1?.averageTicketTtc} previous2={m2?.averageTicketTtc} />}
      </section>
    ),
    rentabilite: (
      <div className="space-y-2">
        <section aria-label="Rentabilité" className="grid items-start gap-4 sm:grid-cols-2 xl:grid-cols-4">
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
        <p className="text-xs text-muted">Alertes</p>
        <p className={`num mt-1 text-2xl font-semibold ${alertDanger ? "text-danger" : ""}`}>{alerts.length}</p>
        <p className="mt-1 text-[11px] text-muted">{alerts.length ? alertSummary || "À consulter" : "Rien à signaler"}</p>
      </Link>
    ),
    jour: tiles0.activity && (
      <Link href={tiles0.activity.present !== null ? `/pointeuse${q}` : `/achats/commandes${q}`} className={tile} data-tile="activite">
          <p className="text-xs text-muted">Activité aujourd&apos;hui</p>
          <p className="num mt-1 text-2xl font-semibold">{tiles0.activity.present === null ? "—" : `${tiles0.activity.present} présent${tiles0.activity.present > 1 ? "s" : ""}`}{tiles0.activity.planned ? <span className="text-sm font-normal text-muted"> / {tiles0.activity.planned} prévu{tiles0.activity.planned > 1 ? "s" : ""}</span> : null}</p>
          <ul className="mt-1 space-y-0.5 text-[11px] text-muted">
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
        <p className="text-xs text-muted">Budget du mois (CA HT)</p>
        <p className={`num mt-1 text-2xl font-semibold ${budgetRevenue?.favourable === true ? "text-success" : budgetRevenue?.favourable === false ? "text-danger" : "text-muted"}`}>
          {budgetRevenue?.attainment ? `${budgetRevenue.attainment.replace(".", ",")} %` : "—"}
        </p>
        <p className="mt-1 text-[11px] text-muted">{!budget.complete ? "Aucun objectif saisi pour ce mois : fixez-le dans Budget." : budgetRevenue?.attainment ? `de l'objectif à date (${budget.elapsed} j sur ${budget.daysInMonth}). Estimation, pas un résultat comptable.` : "Objectif saisi ; ventes du mois : Donnée manquante."}</p>
      </Link>
    ),
    banque: tiles0.bank && (
      <Link href={`/banque${q}`} className={tile} data-tile="banque">
        <p className="text-xs text-muted">Solde bancaire</p>
        <p className={`num mt-1 text-2xl font-semibold ${tiles0.bank.balance?.startsWith("-") ? "text-danger" : ""}`}>{tiles0.bank.balance === null ? "Donnée manquante" : formatEUR(Money.of(tiles0.bank.balance))}</p>
        <p className="mt-1 text-[11px] text-muted">{tiles0.bank.balance === null ? "Importez un relevé bancaire pour suivre la trésorerie." : `Relevés importés${tiles0.bank.lastOperation ? `, dernière opération le ${frDay(tiles0.bank.lastOperation)}` : ""}${tiles0.bank.covered < tiles0.bank.total ? ` · ${tiles0.bank.covered} établissement(s) sur ${tiles0.bank.total}` : ""}. Pennylane reste la comptabilité officielle.`}</p>
      </Link>
    ),
    factures: tiles0.bank && (
      <Link href={`/banque${q}`} className={tile} data-tile="factures">
        <p className="text-xs text-muted">Factures fournisseurs à payer (30 j)</p>
        <p className="num mt-1 text-2xl font-semibold">{tiles0.bank.payables === null ? "Donnée manquante" : formatEUR(Money.of(tiles0.bank.payables))}</p>
        <p className={`mt-1 text-[11px] ${tiles0.bank.overdue ? "text-danger" : "text-muted"}`}>{tiles0.bank.payables === null ? "Calculé dès qu'un compte bancaire est créé." : tiles0.bank.overdue ? `${tiles0.bank.overdue} facture(s) en retard ou payée(s) hors relevé` : "Factures non payées saisies dans Achats"}</p>
      </Link>
    ),
    reservations: tiles0.bookings && (
      <Link href={`/reservations${q}`} className={tile} data-tile="reservations">
        <p className="text-xs text-muted">Réservations aujourd&apos;hui</p>
        <p className="num mt-1 text-2xl font-semibold">{tiles0.bookings.withServices ? `${tiles0.bookings.count} · ${tiles0.bookings.covers} couv.` : "Donnée manquante"}</p>
        <p className="mt-1 text-[11px] text-muted">{!tiles0.bookings.withServices ? "Configurez les horaires de service dans Réservations." : tiles0.bookings.pending ? `${tiles0.bookings.pending} à confirmer` : "Toutes confirmées"}</p>
      </Link>
    ),
    reseaux: social && (
      <Link href={`/reseaux-sociaux${q}`} className={tile} data-tile="reseaux">
        <p className="text-xs text-muted">Réseaux sociaux (7 prochains jours)</p>
        <p className="num mt-1 text-2xl font-semibold">{social.upcoming} publication{social.upcoming > 1 ? "s" : ""}</p>
        <p className={`mt-1 text-[11px] ${social.toApprove ? "text-warning" : "text-muted"}`}>{social.toApprove ? `${social.toApprove} à valider` : social.next ? `Prochaine : ${frDay(social.next.day)} à ${social.next.time}${social.next.title ? ` · ${social.next.title}` : ""}` : "Programmez un visuel du Studio ou activez la préparation automatique."}</p>
      </Link>
    ),
    avis: tiles0.reviews && (
      <Link href={`/reputation${q}`} className={tile} data-tile="avis">
        <p className="text-xs text-muted">Avis clients</p>
        <p className="num mt-1 text-2xl font-semibold">{tiles0.reviews.average === null ? "Donnée manquante" : `${tiles0.reviews.average.replace(".", ",")} / 5`}</p>
        <p className={`mt-1 text-[11px] ${tiles0.reviews.lateNegative ? "text-danger" : "text-muted"}`}>{tiles0.reviews.count === 0 ? "Ajoutez ou importez vos avis dans Réputation." : tiles0.reviews.lateNegative ? `${tiles0.reviews.lateNegative} avis négatif(s) sans réponse depuis plus de 2 jours` : `${tiles0.reviews.count} avis · ${tiles0.reviews.unanswered} sans réponse`}</p>
      </Link>
    ),
    equipe: team && (
      <Link href={`/equipe/recrutement${q}`} className={tile} data-tile="equipe">
        <p className="text-xs text-muted">Équipe</p>
        <p className="num mt-1 text-2xl font-semibold">{team.candidates} candidat{team.candidates > 1 ? "s" : ""}</p>
        <p className={`mt-1 text-[11px] ${team.trainingsExpired || team.reviewsLate || team.onboardingLate ? "text-warning" : "text-muted"}`}>
          {[team.openings ? `${team.openings} poste(s) ouvert(s)` : null, team.onboardingOpen ? `${team.onboardingOpen} intégration(s) en cours${team.onboardingLate ? ` (${team.onboardingLate} étape(s) en retard)` : ""}` : null,
            team.trainingsExpired ? `${team.trainingsExpired} formation(s) expirée(s)` : null, team.trainingsSoon ? `${team.trainingsSoon} à renouveler` : null,
            team.reviewsLate ? `${team.reviewsLate} entretien(s) en retard` : null].filter(Boolean).join(" · ") || "Rien à signaler"}
        </p>
      </Link>
    ),
  };
  const groups = renderGroups(layout.blocks, (k) => layout.allowed(k) && (blockDef(k).size === "large" ? !!large[k] : !!tiles[k]));
  const layoutHas = (...keys: BlockKey[]) => layout.blocks.some((b) => b.visible && keys.includes(b.key));

  return (
    <>
      <PageHeader
        eyebrow={s.org.name}
        title="Centre de commande"
        description={<>{scopeLabel}. Chaque chiffre indique sa source, sa formule et son statut. Aucune estimation n&apos;est présentée comme un résultat comptable.</>}
        actions={<ScopeFilter action="/" establishments={scope.establishments} selected={scope.selection} from={scope.period.from} to={scope.period.to} />}
      />
      {scope.error && <div className="mb-4"><Alert tone="warning" title={scope.error} /></div>}
      {startCard}
      {!r && layoutHas("activite", "rentabilite", "courbe") && <div className="mb-6"><Alert tone="info" title="Indicateurs financiers non accessibles avec votre rôle." /></div>}
      {r && r.revenueHt.value === null && layoutHas("activite", "rentabilite", "courbe") && (
        <div className="mb-6"><Alert tone="info" title="Aucune vente sur cette période.">
          Importez un fichier de ventes depuis <Link href="/ventes" className="text-accent hover:underline">Ventes</Link> pour alimenter le tableau de bord.
        </Alert></div>
      )}
      <div className="space-y-6" data-dashboard-layout={layout.preset}>
        {groups.map((g) => g.kind === "large" ? <div key={g.key} data-block={g.key}>{large[g.key]}</div> : (
          <section key={g.keys.join("-")} aria-label="Alertes et autres modules" className="grid items-start gap-4 sm:grid-cols-2 xl:grid-cols-4">
            {g.keys.map((k) => tiles[k] ? <div key={k} className="contents">{tiles[k]}</div> : null)}
          </section>
        ))}
        {!groups.length && <EmptyState title="Aucun bloc affiché" action={<Link href="/tableau-de-bord" className={buttonClass("secondary", "sm")}>Choisir les blocs</Link>}>Votre centre de commande est vide : choisissez une fonction ou les blocs à afficher.</EmptyState>}
      </div>
      <p className="mt-6 text-[11px] text-muted" data-layout-hint>
        Affichage : {presetLabel(layout.preset)}{!layout.saved && layout.suggested !== "complet" ? ` · suggestion pour votre fonction : ${presetLabel(layout.suggested)}` : ""} · <Link href="/tableau-de-bord" className="text-accent hover:underline">Personnaliser le centre de commande</Link>
      </p>
    </>
  );
}
