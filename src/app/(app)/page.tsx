import Link from "next/link";
import { redirect } from "next/navigation";
import type { Metadata } from "next";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { getOperatingResult } from "@/lib/services/reporting";
import { Alert, Card, CardTitle, EmptyState, PageHeader, buttonClass } from "@/components/ui/primitives";
import { FigureCard, MissingFigureCard } from "@/components/finance/figure";
import { RevenueChart } from "@/components/finance/revenue-chart";
import { ScopeFilter } from "@/components/shell/period-filter";
import { listAlerts, type AlertKind } from "@/lib/services/alerts";
import { todayParis } from "@/lib/web/scope";
import { loadScope } from "./scope-data";

export const metadata: Metadata = { title: "Centre de commande" };
const ALERT_KIND_LABELS: [AlertKind, string][] = [["prix", "prix"], ["stock", "stock"], ["commande", "commande(s)"], ["avoir", "avoir(s)"], ["marge", "marge(s)"], ["fiche", "fiche(s) incomplète(s)"]];

export default async function Dashboard({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const s0 = await requirePage();
  // Compte « Employé » : son espace remplace le centre de commande.
  if (!hasPermission(s0.ctx.role, "dashboard.view") && hasPermission(s0.ctx.role, "self.view")) redirect("/moi");
  if (!hasPermission(s0.ctx.role, "dashboard.view") && hasPermission(s0.ctx.role, "haccp.view")) redirect("/haccp");
  const s = await requirePage("dashboard.view");
  const scope = await loadScope(s.ctx, await searchParams);
  const canFinance = hasPermission(s.ctx.role, "finance.view");

  if (!scope.establishments.length) {
    return (
      <>
        <PageHeader eyebrow={s.org.name} title="Centre de commande" />
        <EmptyState title="Aucun établissement configuré" action={hasPermission(s.ctx.role, "structure.manage") ? <Link className={buttonClass()} href="/administration">Créer une société et un établissement</Link> : undefined}>
          Les indicateurs s&apos;afficheront dès qu&apos;un établissement aura été créé et que des ventes auront été importées.
        </EmptyState>
      </>
    );
  }
  const r = canFinance ? await getOperatingResult(s.ctx, scope.establishmentIds, scope.period) : null;
  const alerts = await listAlerts(s.ctx, scope.establishmentIds, todayParis());
  const alertDanger = alerts.some((a) => a.severity === "danger");
  const alertSummary = ALERT_KIND_LABELS.map(([k, l]) => [alerts.filter((a) => a.kind === k).length, l] as const).filter(([n]) => n > 0).map(([n, l]) => `${n} ${l}`).join(" · ");
  const scopeLabel = scope.selection === "all" ? `Groupe — ${scope.establishments.length} établissements` : scope.establishments.find((e) => e.id === scope.selection)?.name;

  return (
    <>
      <PageHeader
        eyebrow={s.org.name}
        title="Centre de commande"
        description={<>{scopeLabel}. Chaque chiffre indique sa source, sa formule et son statut. Aucune estimation n&apos;est présentée comme un résultat comptable.</>}
        actions={<ScopeFilter action="/" establishments={scope.establishments} selected={scope.selection} from={scope.period.from} to={scope.period.to} />}
      />
      {scope.error && <div className="mb-4"><Alert tone="warning" title={scope.error} /></div>}
      {!r ? (
        <Alert tone="info" title="Indicateurs financiers non accessibles avec votre rôle." />
      ) : (
        <div className="space-y-6">
          {r.revenueHt.value === null && (
            <Alert tone="info" title="Aucune vente sur cette période.">
              Importez un fichier de ventes depuis <Link href="/ventes" className="text-accent hover:underline">Ventes</Link> pour alimenter le tableau de bord.
            </Alert>
          )}
          <section aria-label="Activité" className="grid items-start gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <FigureCard figure={r.revenueTtc} />
            <FigureCard figure={r.revenueHt} />
            <FigureCard figure={r.covers} />
            <FigureCard figure={r.averageTicketTtc} />
          </section>
          <section aria-label="Rentabilité" className="grid items-start gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <FigureCard figure={r.operatingResult} emphasis />
            <FigureCard figure={r.operatingMargin} />
            <FigureCard figure={r.chargesHt} />
            <FigureCard figure={r.primeCostRatio} />
            <FigureCard figure={r.foodCostRatio} />
            <FigureCard figure={r.beverageCostRatio} />
            <FigureCard figure={r.laborCostRatio} />
            <MissingFigureCard label="Trésorerie / solde bancaire" reason="Source non connectée (Pennylane — accès API à vérifier)." href="/connect" />
          </section>
          <Card>
            <CardTitle hint={`Ventes présentes sur ${r.salesDaysCovered} jour(s) sur ${r.periodDays}`}>Chiffre d&apos;affaires HT par jour</CardTitle>
            <RevenueChart data={r.dailyRevenueHt} />
          </Card>
          <section aria-label="Alertes et modules à venir" className="grid items-start gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <MissingFigureCard label="Réservations et taux de remplissage" reason="Module Réservations prévu en phase 7." href="/modules/reservations" />
            <Link href="/alertes" className="block rounded-[var(--radius-card)] border border-border bg-surface p-5 hover:border-accent">
              <p className="text-xs text-muted">Alertes</p>
              <p className={`num mt-1 text-2xl font-semibold ${alertDanger ? "text-danger" : ""}`}>{alerts.length}</p>
              <p className="mt-1 text-[11px] text-muted">{alerts.length ? alertSummary : "Rien à signaler"}</p>
            </Link>
            <MissingFigureCard label="Factures à payer / impayées" reason="Dépend de la synchronisation Pennylane (phase 2)." href="/connect" />
            <MissingFigureCard label="Avis clients" reason="Module Réputation prévu en phase 8." href="/modules/reputation" />
          </section>
        </div>
      )}
    </>
  );
}
