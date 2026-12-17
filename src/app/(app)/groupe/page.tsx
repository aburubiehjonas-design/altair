import Link from "next/link";
import type { Metadata } from "next";
import { requirePage } from "@/lib/auth/session";
import { groupDashboard, type GroupLine } from "@/lib/services/steering/group-dashboard";
import { COMPARE_MODES, FINANCE_KPIS, isCompareMode, type Rank } from "@/lib/group/consolidation";
import { DATA_STATUS_LABEL, figureChange, type Figure } from "@/lib/finance";
import {
  Alert,
  Card,
  CardTitle,
  EmptyState,
  Input,
  PageHeader,
  Select,
  buttonClass,
  tableClass,
} from "@/components/ui/primitives";
import { formatFigure } from "@/components/finance/figure";
import { cn } from "@/components/ui/cn";
import { listEstablishments } from "@/lib/services/account/structure";
import { parseScope, todayParis } from "@/lib/web/scope";
import { periodLabel } from "@/lib/reports/period";
import { GroupNav } from "@/components/shell/group-nav";
import { hasPermission } from "@/lib/auth/permissions";
import { intercompanyOverview } from "@/lib/services/team/intercompany";
import { Money, formatEUR } from "@/lib/finance";
import { SubmitOnChange } from "@/components/ui/submit-on-change";

export const metadata: Metadata = { title: "Tableau de bord groupe" };

const one = (sp: Record<string, string | string[] | undefined>, k: string) =>
  (Array.isArray(sp[k]) ? sp[k]![0] : sp[k]) ?? "";

/** Cellule d'une Figure : valeur, évolution face à la période de comparaison, statut et formule au survol. */
function Cell({
  figure,
  previous,
  lowerIsBetter = false,
  rank,
  href,
  suffix = "",
}: {
  figure: Figure | null | undefined;
  previous?: Figure;
  lowerIsBetter?: boolean;
  rank?: Rank;
  href?: string;
  suffix?: string;
}) {
  if (!figure) return <td className="text-xs text-muted">—</td>;
  const title = [DATA_STATUS_LABEL[figure.status], figure.formula, ...figure.warnings].filter(Boolean).join(" · ");
  const c = previous ? figureChange(figure, previous) : null;
  const good = lowerIsBetter ? "down" : "up";
  const value =
    figure.value === null ? (
      <span className="text-xs text-muted">Donnée manquante</span>
    ) : (
      <span className={cn("num", figure.value.startsWith("-") && "text-danger")}>
        {formatFigure(figure)}
        {suffix}
      </span>
    );
  return (
    <td title={title} data-figure={figure.key} data-rank={rank} className="whitespace-nowrap">
      {href ? (
        <Link href={href} className="hover:underline">
          {value}
        </Link>
      ) : (
        value
      )}
      {c && (
        <span className="block text-xs text-muted" data-change>
          {previous!.value === null ? (
            "comparaison : Donnée manquante"
          ) : c.text ? (
            <span
              className={cn(
                c.direction === good ? "text-success" : c.direction && c.direction !== "flat" ? "text-danger" : "",
              )}
            >
              {c.text}
            </span>
          ) : (
            "stable"
          )}
        </span>
      )}
      {rank && (
        <span className={cn("block text-xs font-medium", rank === "best" ? "text-success" : "text-danger")}>
          {rank === "best" ? "▲ le meilleur" : "▼ le moins bon"}
        </span>
      )}
    </td>
  );
}

export default async function GroupDashboardPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("dashboard.view");
  const sp = await searchParams;
  const ests = await listEstablishments(s.ctx);
  const parsed = parseScope(
    sp,
    ests.map((r) => r.e.id),
    { closedDays: true },
  );
  const mode = isCompareMode(one(sp, "cmp"))
    ? (one(sp, "cmp") as (typeof COMPARE_MODES)[number]["code"])
    : "precedente";
  const today = todayParis();

  if (!ests.length) {
    return (
      <>
        <PageHeader eyebrow={s.org.name} title="Tableau de bord groupe" />
        <EmptyState
          title="Aucun établissement accessible"
          action={
            <Link className={buttonClass()} href="/administration">
              Administration
            </Link>
          }
        >
          Le tableau de bord groupe compare vos établissements dès qu&apos;au moins un établissement est créé.
        </EmptyState>
      </>
    );
  }

  const g = await groupDashboard(s.ctx, parsed.period, mode, today);
  const q = (id: string, extra: Record<string, string> = {}) =>
    `?${new URLSearchParams({ e: id, from: g.period.from, to: g.period.to, ...extra }).toString()}`;
  const rk = (key: string, id: string | null) => (id ? g.ranks[key]?.get(id) : undefined);

  // Une ligne du tableau (fonction, pas composant : elle lit les données de la page).
  const row = (l: GroupLine, kind: "establishment" | "subtotal" | "total", city?: string | null) => {
    const id = l.establishmentId;
    return (
      <tr
        key={l.key}
        className={cn(kind !== "establishment" && "bg-surface-2/60 font-medium")}
        data-line={kind}
        data-key={l.key}
      >
        <th scope="row" className="!normal-case !tracking-normal !text-meta !font-medium !text-fg">
          {id ? (
            <Link
              href={`/${q(id)}`}
              className="text-accent hover:underline"
              title="Ouvrir le centre de commande de cet établissement"
            >
              {l.name}
            </Link>
          ) : (
            l.name
          )}
          {city && <span className="block text-xs font-normal text-muted">{city}</span>}
        </th>
        {g.access.finance
          ? FINANCE_KPIS.map((k) => (
              <Cell
                key={k.key}
                figure={l.finance?.[k.key].current}
                previous={l.finance?.[k.key].previous}
                lowerIsBetter={k.lowerIsBetter}
                rank={rk(k.key, id)}
                href={
                  id
                    ? k.key === "laborCostRatio"
                      ? `/finance/masse-salariale${q(id)}`
                      : k.key === "revenueHt" || k.key === "covers" || k.key === "averageTicketTtc"
                        ? `/ventes${q(id)}`
                        : `/finance/resultat${q(id)}`
                    : undefined
                }
              />
            ))
          : null}
        {g.access.finance && (
          <Cell figure={l.budget} rank={rk("budget", id)} href={id ? `/finance/budget?e=${id}` : "/finance/budget"} />
        )}
        {g.access.bank && <Cell figure={l.treasury} href={id ? `/banque?e=${id}` : "/banque"} />}
        {g.access.reviews && (
          <Cell
            figure={l.reviews?.average}
            rank={rk("reviews", id)}
            href={id ? `/reputation/analyse${q(id)}` : undefined}
            suffix=" / 5"
          />
        )}
        {g.access.compliance && (
          <Cell figure={l.readiness} rank={rk("readiness", id)} href={id ? `/conformite?e=${id}` : undefined} />
        )}
        <td data-alerts className="whitespace-nowrap">
          {l.alerts && (
            <Link href={id ? `/alertes?e=${id}` : "/alertes"} className="hover:underline">
              <span
                className={cn("num", l.alerts.danger.value !== "0" && "font-semibold text-danger")}
                data-figure={l.alerts.danger.key}
              >
                {l.alerts.danger.value}
              </span>
              <span className="text-muted"> urgente(s)</span>
              <span className="block text-xs text-muted" data-figure={l.alerts.warning.key}>
                {l.alerts.warning.value} à surveiller
              </span>
            </Link>
          )}
        </td>
      </tr>
    );
  };

  // Opérations internes au groupe sur la période (v0.161) : seulement pour qui voit tout le groupe et les chiffres.
  const internal =
    hasPermission(s.ctx, "finance.view") && s.ctx.establishmentIds === null
      ? await intercompanyOverview(s.ctx, g.period).catch((e: unknown) => {
          console.error("[groupe] flux entre sociétés illisibles", e);
          return "missing" as const;
        })
      : null;
  const withAlerts = g.companies.flatMap((c) => c.establishments).filter((e) => e.alerts && e.alerts.top.length);

  return (
    <>
      <PageHeader
        eyebrow={s.org.name}
        title="Tableau de bord groupe"
        description={
          <>
            Tous vos établissements et sociétés côte à côte, {periodLabel(g.period)}, comparés{" "}
            {mode === "n1" ? "à la même période un an avant" : "à la période précédente"} ({periodLabel(g.previous)}).
            Chaque chiffre vient du module qui le calcule ; cliquez pour voir le détail.
          </>
        }
        actions={
          <form
            method="get"
            action="/groupe"
            className="flex flex-wrap items-end gap-2"
            aria-label="Période et comparaison"
          >
            <div>
              <label htmlFor="g-from" className="mb-1 block text-xs text-muted">
                Du
              </label>
              <Input
                id="g-from"
                type="date"
                name="from"
                defaultValue={g.period.from}
                className="h-9 text-meta"
                required
              />
            </div>
            <div>
              <label htmlFor="g-to" className="mb-1 block text-xs text-muted">
                Au
              </label>
              <Input id="g-to" type="date" name="to" defaultValue={g.period.to} className="h-9 text-meta" required />
            </div>
            <div>
              <label htmlFor="g-cmp" className="mb-1 block text-xs text-muted">
                Comparer à
              </label>
              <Select id="g-cmp" name="cmp" defaultValue={mode} className="h-9 text-meta">
                {COMPARE_MODES.map((m) => (
                  <option key={m.code} value={m.code}>
                    {m.label}
                  </option>
                ))}
              </Select>
            </div>
            <SubmitOnChange />
            <button type="submit" className={buttonClass("secondary", "sm") + " h-9"}>
              Appliquer
            </button>
          </form>
        }
      />
      <GroupNav />
      {parsed.error && (
        <div className="mb-4">
          <Alert tone="warning" title={parsed.error} />
        </div>
      )}
      {g.isDemo && (
        <div className="mb-4">
          <Alert tone="demo" title="Données de démonstration fictives." />
        </div>
      )}
      <div className="mb-4">
        <Alert tone="info" title="Chiffres de gestion estimés, jamais un résultat comptable">
          Ventes importées (Cashpad reste la caisse officielle), charges et achats d&apos;ALTAIR (Pennylane reste la
          comptabilité officielle). Une société de plusieurs établissements a sa ligne de total ; le score de conformité
          d&apos;un total est le plus bas de ses établissements, jamais une moyenne.
        </Alert>
      </div>

      <Card className="overflow-hidden">
        <table className={cn(tableClass, "block overflow-x-auto")} aria-label="Indicateurs par établissement">
          <thead>
            <tr>
              <th>Établissement</th>
              {g.access.finance && FINANCE_KPIS.map((k) => <th key={k.key}>{k.short}</th>)}
              {g.access.finance && <th title="Mois en cours, au prorata des jours écoulés">Objectif CA du mois</th>}
              {g.access.bank && <th title="Solde bancaire à aujourd'hui">Trésorerie</th>}
              {g.access.reviews && <th>Note des avis</th>}
              {g.access.compliance && <th>Conformité /100</th>}
              <th>Alertes du jour</th>
            </tr>
          </thead>
          <tbody>
            {g.companies.map((c) => [
              <tr key={`h-${c.id}`} data-company={c.id}>
                <td colSpan={20} className="!pt-4 text-xs font-semibold uppercase tracking-wider text-muted">
                  {c.name}
                </td>
              </tr>,
              ...c.establishments.map((e) => row(e, "establishment", e.city)),
              ...(c.subtotal ? [row(c.subtotal, "subtotal")] : []),
            ])}
            {g.total && row(g.total, "total")}
          </tbody>
        </table>
      </Card>
      {!g.access.finance && (
        <div className="mt-4">
          <Alert tone="info" title="Ventes et marges non accessibles avec votre rôle." />
        </div>
      )}

      <div className="mt-6 grid gap-4 lg:grid-cols-2">
        <Card>
          <CardTitle hint="Les 3 plus importantes par établissement">Alertes à traiter</CardTitle>
          {withAlerts.length ? (
            <ul className="space-y-3 text-sm">
              {withAlerts.map((e) => (
                <li key={e.key}>
                  <p className="font-medium">{e.name}</p>
                  <ul className="mt-1 space-y-1">
                    {e.alerts!.top.map((a, i) => (
                      <li key={i}>
                        <Link
                          href={a.href}
                          className={cn("hover:underline", a.severity === "danger" ? "text-danger" : "text-warning")}
                        >
                          {a.title}
                        </Link>
                      </li>
                    ))}
                  </ul>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-muted">Aucune alerte aujourd&apos;hui dans vos établissements.</p>
          )}
        </Card>
        <Card>
          <CardTitle>Résumé de la semaine par e-mail</CardTitle>
          <p className="text-sm text-muted">
            Le résumé de la période écoulée pour tout le groupe : ventes, marges, coût nourriture, masse salariale,
            avis, conformité et alertes, comparés à la semaine d&apos;avant.
          </p>
          <p className="mt-2 text-sm text-muted">
            Choisissez la fréquence, le jour, l&apos;heure et les destinataires : ALTAIR l&apos;envoie tout seul.
          </p>
          <Link href="/groupe/resume" className={buttonClass("secondary", "sm") + " mt-3"}>
            Programmer et voir le résumé
          </Link>
        </Card>
        {internal === "missing" && (
          <Card data-internal-flows-missing>
            <CardTitle>Opérations internes au groupe</CardTitle>
            <p className="text-sm text-muted">
              Donnée manquante : les flux entre sociétés n&apos;ont pas pu être lus. Rechargez la page.
            </p>
          </Card>
        )}
        {internal && internal !== "missing" && internal.companies.length > 1 && (
          <Card data-internal-flows>
            <CardTitle hint="À valider par l'expert-comptable">Opérations internes au groupe</CardTitle>
            <p className="text-sm">
              {internal.eliminations.count ? (
                <>
                  Sur la période :{" "}
                  <span className="num">{formatEUR(Money.of(internal.eliminations.internalRevenueAndCharges))}</span> de
                  refacturations, loyers et prestations entre vos sociétés (ils s&apos;annulent dans le résultat
                  d&apos;ensemble)
                  {internal.eliminations.internalDividends !== "0.00" ? (
                    <>
                      {" "}
                      et <span className="num">{formatEUR(Money.of(internal.eliminations.internalDividends))}</span> de
                      dividendes internes
                    </>
                  ) : null}
                  .
                </>
              ) : (
                "Aucun flux entre sociétés enregistré sur la période."
              )}
            </p>
            <Link
              href={`/groupe/flux?from=${g.period.from}&to=${g.period.to}`}
              className={buttonClass("secondary", "sm") + " mt-3"}
            >
              Voir les flux entre sociétés
            </Link>
          </Card>
        )}
      </div>
    </>
  );
}
