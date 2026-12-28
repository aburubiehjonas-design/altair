import { suiteIci } from "@/lib/web/suite-ici";
import { PHONE_CARDS } from "@/components/ui/phone-cards";
import { requireCentralPurchasingPage } from "@/lib/purchasing/central-guard";
import { isCentralPurchasing } from "@/lib/purchasing/central";
import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Plus } from "lucide-react";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { listInvoices } from "@/lib/services/purchasing/purchases";
import { purchasesSummary } from "@/lib/services/purchasing/purchases-analyse";
import { EXPENSE_CATEGORIES, Money, formatEUR, type Figure } from "@/lib/finance";
import {
  Alert,
  Badge,
  Card,
  CardTitle,
  EmptyState,
  PageHeader,
  buttonClass,
  tableClass,
} from "@/components/ui/primitives";
import { FigureCard } from "@/components/finance/figure";
import { ScopeFilter } from "@/components/shell/period-filter";
import { loadScope } from "../scope-data";
import { pluriel } from "@/lib/format/pluriel";

export const metadata: Metadata = { title: "Achats" };
const day = (d: string) => d.split("-").reverse().join("/");
const catLabel = (c: string) => EXPENSE_CATEGORIES.find((x) => x.code === c)?.label ?? c;

export default async function PurchasesPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("purchases.view");
  // Réservé à l'administration ALTAIR (v0.235) : les restaurants n'ont que la base du module Achats. Un restaurant arrivé ici
  // (icône Achats installée avant v0.297, ancien lien) est conduit à l'accueil du module au lieu de « Page introuvable ».
  if (!isCentralPurchasing(s.user)) redirect(await suiteIci("/achats/accueil"));
  await requireCentralPurchasingPage();
  const scope = await loadScope(s.ctx, await searchParams);
  const [summary, invoices] = await Promise.all([
    purchasesSummary(s.ctx, scope.establishmentIds, scope.period),
    listInvoices(s.ctx, scope.establishmentIds, scope.period),
  ]);
  const canManage = hasPermission(s.ctx, "purchases.manage");
  const qs = new URLSearchParams({ e: scope.selection, from: scope.period.from, to: scope.period.to }).toString();
  const base = {
    period: scope.period,
    lastSyncAt: null,
    computedAt: new Date().toISOString(),
    isDemo: s.org.isDemo,
    validation: "not_validated" as const,
    sources: ["Factures et avoirs d'achat saisis — module ALTAIR Achats"],
    evidence: invoices.map((i) => `achat:${i.inv.id}`),
  };
  const has = summary.invoiceCount > 0;
  const fig = (key: string, label: string, v: Money | null, formula: string): Figure => ({
    ...base,
    key,
    label,
    value: has && v ? v.toFixed() : null,
    unit: "EUR",
    status: has ? "real_unvalidated" : "missing",
    reliability: has ? "medium" : "none",
    formula,
    warnings: has
      ? ["Saisie manuelle non rapprochée de la comptabilité (Pennylane)."]
      : ["Aucune facture d'achat saisie sur la période."],
  });
  const dueSoon = invoices.filter((i) => i.inv.kind === "invoice" && i.inv.dueDate);
  return (
    <>
      <PageHeader
        eyebrow="ALTAIR Achats"
        title="Factures et avoirs"
        description="Factures et avoirs fournisseurs saisis dans ALTAIR. Ils alimentent le coût nourriture et le coût boissons du résultat estimé. Pennylane reste la comptabilité officielle."
        actions={
          <div className="flex flex-wrap items-end gap-2">
            {isCentralPurchasing(s.user) && (
              <Link href="/achats/prix" className={buttonClass("secondary", "sm") + " h-9"}>
                Historique des prix
              </Link>
            )}
            {canManage && (
              <Link href={`/achats/factures/nouvelle?${qs}`} className={buttonClass("primary", "sm") + " h-9"}>
                <Plus className="h-4 w-4" /> Saisir une facture
              </Link>
            )}
          </div>
        }
      />
      <div className="mb-4">
        <ScopeFilter
          action="/achats"
          establishments={scope.establishments}
          selected={scope.selection}
          from={scope.period.from}
          to={scope.period.to}
        />
      </div>
      {scope.error && (
        <div className="mb-4">
          <Alert tone="warning" title={scope.error} />
        </div>
      )}
      <div className="mb-6 grid grid-cols-2 gap-3 sm:gap-4 xl:grid-cols-4">
        <FigureCard
          compact
          emphasis
          figure={fig(
            "purchases_ht",
            "Achats HT de la période",
            summary.totalHt,
            "Σ HT des lignes de factures − Σ HT des lignes d'avoirs, hors pièces annulées",
          )}
        />
        <FigureCard
          compact
          figure={fig(
            "purchases_food",
            "Achats alimentaires HT",
            summary.byCategory.get("food") ?? Money.zero(),
            "Σ HT des lignes de catégorie « Achats alimentaires »",
          )}
        />
        <FigureCard
          compact
          figure={fig(
            "purchases_beverage",
            "Achats boissons HT",
            summary.byCategory.get("beverage") ?? Money.zero(),
            "Σ HT des lignes de catégorie « Achats boissons »",
          )}
        />
        <FigureCard
          compact
          figure={{
            ...fig("purchases_count", "Pièces saisies", null, "Nombre de factures et avoirs non annulés"),
            value: has ? String(summary.invoiceCount) : null,
            unit: "count",
          }}
        />
      </div>
      <div className="grid gap-6 xl:grid-cols-[1fr_2fr]">
        <Card>
          <CardTitle hint="HT, factures moins avoirs">Par fournisseur</CardTitle>
          {!summary.bySupplier.length ? (
            <EmptyState title="Aucun achat sur la période">
              Les factures datées de ces jours s&apos;ajoutent ici. Essayez une période plus longue.
            </EmptyState>
          ) : (
            <table
              className={`${tableClass} max-sm:table! max-sm:[&_td]:min-w-0! max-sm:[&_td]:px-1.5! max-sm:[&_th]:px-1.5!`}
            >
              <thead>
                <tr>
                  <th>Fournisseur</th>
                  <th className="text-right">Pièces</th>
                  <th className="text-right">HT</th>
                </tr>
              </thead>
              <tbody>
                {summary.bySupplier.map((r) => (
                  <tr key={r.name}>
                    <td>{r.name}</td>
                    <td className="num text-right">{r.count}</td>
                    <td className="num text-right">{formatEUR(r.ht)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          {summary.byCategory.size > 0 && (
            <>
              <h3 className="mb-2 mt-6 text-meta font-semibold text-fg">Par catégorie</h3>
              <ul className="space-y-1 text-sm">
                {[...summary.byCategory.entries()]
                  .sort((a, b) => b[1].compare(a[1]))
                  .map(([c, v]) => (
                    <li key={c} className="flex justify-between gap-4">
                      <span>{catLabel(c)}</span>
                      <span className="num">{formatEUR(v)}</span>
                    </li>
                  ))}
              </ul>
            </>
          )}
        </Card>
        <Card>
          <CardTitle
            hint={`${pluriel(invoices.length, "pièce")} sur la période${dueSoon.length ? ` · ${dueSoon.length} avec échéance` : ""}`}
          >
            Factures et avoirs
          </CardTitle>
          {!invoices.length ? (
            <EmptyState
              title="Aucune facture saisie sur cette période"
              action={
                canManage ? (
                  <Link href={`/achats/factures/nouvelle?${qs}`} className={buttonClass("primary", "sm")}>
                    Saisir la première
                  </Link>
                ) : undefined
              }
            >
              Les factures fournisseurs saisies ici calculent votre coût matière réel.
            </EmptyState>
          ) : (
            <div className="overflow-x-auto">
              <table className={`${tableClass} ${PHONE_CARDS}`}>
                <thead>
                  <tr>
                    <th>Date</th>
                    <th>Fournisseur / n°</th>
                    <th>Échéance</th>
                    <th className="text-right">HT</th>
                    <th className="text-right">TTC</th>
                  </tr>
                </thead>
                <tbody>
                  {invoices.map(({ inv, supplierName, establishmentName }) => {
                    const sign = inv.kind === "credit_note" ? -1 : 1;
                    return (
                      <tr key={inv.id}>
                        <td data-label="Date" className="num whitespace-nowrap">
                          {day(inv.invoiceDate)}
                        </td>
                        <td>
                          <Link href={`/achats/factures/${inv.id}`} className="font-medium hover:text-accent">
                            {supplierName}
                          </Link>
                          <p className="text-xs text-muted">
                            {inv.kind === "credit_note" ? (
                              <Badge tone="warning" className="mr-1">
                                Avoir
                              </Badge>
                            ) : null}
                            n° {inv.invoiceNumber}
                            {scope.selection === "all" ? ` · ${establishmentName}` : ""}
                          </p>
                        </td>
                        <td data-label="Échéance" className="num whitespace-nowrap text-xs">
                          {inv.dueDate ? day(inv.dueDate) : "—"}
                        </td>
                        <td data-label="HT" className="num text-right">
                          {formatEUR(sign < 0 ? Money.of(inv.totalHt).negate() : Money.of(inv.totalHt))}
                        </td>
                        <td data-label="TTC" className="num text-right text-muted">
                          {formatEUR(sign < 0 ? Money.of(inv.totalTtc).negate() : Money.of(inv.totalTtc))}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      </div>
    </>
  );
}
