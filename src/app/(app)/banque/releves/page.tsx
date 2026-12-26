import { InvoiceLink } from "@/components/purchasing/invoice-link";
import { isCentralPurchasing } from "@/lib/purchasing/central";
import type { Metadata } from "next";
import Link from "next/link";
import { AlertTriangle, Check, Upload } from "lucide-react";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { Money, formatEUR } from "@/lib/finance";
import { bankCategoryLabel } from "@/lib/bank/rules";
import { categoryBreakdown, treasury } from "@/lib/services/finance/bank-tresorerie";
import { todayParis } from "@/lib/web/scope";
import { FigureCard } from "@/components/finance/figure";
import { ActionForm } from "@/components/ui/action-form";
import { Alert, Card, EmptyState, PageHeader } from "@/components/ui/primitives";
import { loadScope } from "../../scope-data";
import { EstablishmentPicker } from "@/components/ui/establishment-picker";
import { paidAction } from "../actions";
import { TreasuryChart } from "../chart";
import { pluriel } from "@/lib/format/pluriel";
import { dateFr } from "@/lib/format/premier-du-mois";

export const metadata: Metadata = { title: "Relevés importés" };
const day = (iso: string) =>
  dateFr({ timeZone: "UTC", weekday: "short", day: "numeric", month: "short" }).format(new Date(`${iso}T12:00:00Z`));
const eur = (v: string) => formatEUR(Money.of(v));

export default async function StatementsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("bank.view");
  const central = isCentralPurchasing(s.user);
  const sp = await searchParams;
  const scope = await loadScope(s.ctx, sp, { allowAll: false });
  const est = scope.establishments.find((e) => e.id === scope.selection) ?? scope.establishments[0];
  if (!est) return <EmptyState title="Aucun établissement accessible" />;
  const horizon = [7, 30, 90, 365].includes(Number(sp.h)) ? Number(sp.h) : 30;
  const sales = sp.ventes !== "0";
  const today = todayParis();
  const manage = hasPermission(s.ctx, "bank.manage");
  const t = await treasury(s.ctx, est.id, today, horizon, { includeSales: sales });
  const pill = (on: boolean) =>
    `inline-flex h-11 items-center rounded-btn border px-3 text-sm lg:h-10 ${on ? "border-accent/40 bg-accent-soft font-semibold text-accent" : "border-border bg-surface font-medium text-muted hover:border-border-strong hover:bg-surface-2 hover:text-fg"}`;
  const link = (o: Record<string, string>) =>
    `/banque/releves?${new URLSearchParams({ e: est.id, h: String(horizon), ventes: sales ? "1" : "0", ...o })}`;

  if (!t.hasData) {
    return (
      <>
        <PageHeader
          eyebrow="Finance"
          title="Relevés importés"
          actions={
            <EstablishmentPicker action="/banque/releves" establishments={scope.establishments} selected={est.id} />
          }
        />
        <EmptyState
          title="Ajoutez votre compte bancaire"
          action={
            manage ? (
              <Link href={`/banque/comptes?e=${est.id}`} className="text-sm text-accent hover:underline">
                Comptes et règles
              </Link>
            ) : undefined
          }
        >
          Indiquez le solde de votre compte à une date, puis importez les relevés téléchargés depuis votre banque en
          ligne (CSV ou OFX). ALTAIR calcule le solde, classe les opérations et prévoit votre trésorerie.
        </EmptyState>
      </>
    );
  }
  const month = today.slice(0, 7);
  const breakdown = await categoryBreakdown(s.ctx, est.id, `${month}-01`, today);
  const overdue = t.invoices.filter((i) => i.overdue);
  return (
    <>
      <PageHeader
        eyebrow="Finance"
        title="Relevés importés"
        meta={`${t.establishment} · secours sans Pennylane : relevés importés à la main`}
        actions={
          <div className="flex flex-wrap items-end gap-2">
            <EstablishmentPicker action="/banque/releves" establishments={scope.establishments} selected={est.id} />
            {manage && (
              <Link
                href={`/banque/import?e=${est.id}`}
                className="inline-flex h-11 items-center gap-1.5 rounded-btn bg-accent font-semibold text-white shadow-accent hover:bg-accent-strong px-4 text-sm lg:h-10"
              >
                <Upload className="h-4 w-4" aria-hidden />
                Importer un relevé
              </Link>
            )}
          </div>
        }
      />

      {t.breach && (
        <div className="mb-4">
          <Alert
            tone="danger"
            title={`Trésorerie sous le seuil d'alerte (${eur(t.threshold)}) le ${day(t.breach.date)} : ${eur(t.breach.balance)} prévus.`}
          >
            Avancez un encaissement, décalez un paiement ou prévoyez un financement.
          </Alert>
        </div>
      )}

      <div className="mb-4 flex flex-wrap items-center gap-2">
        {[7, 30, 90, 365].map((h) => (
          <Link key={h} href={link({ h: String(h) })} className={pill(h === horizon)}>
            {h === 365 ? "1 an" : `${h} jours`}
          </Link>
        ))}
        <Link href={link({ ventes: sales ? "0" : "1" })} className={`${pill(sales)} ml-auto`}>
          {sales && <Check aria-hidden className="mr-1.5 inline h-4 w-4 -mt-0.5 shrink-0" />} Encaissements de ventes
          estimés
        </Link>
      </div>

      <div className="mb-6 grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <FigureCard figure={t.figures.balance} emphasis />
        <FigureCard figure={t.figures.end} />
        <FigureCard figure={t.figures.low} />
        <FigureCard figure={t.figures.payables} />
      </div>

      <Card className="mb-6">
        <h2 className="mb-1 text-lead font-semibold text-fg">
          Solde prévu sur {horizon === 365 ? "un an" : `${horizon} jours`}
        </h2>
        <p className="mb-3 text-xs text-muted">
          Prévision : solde des relevés + factures fournisseurs à payer à leur échéance + flux prévus
          {t.salesTotal ? ` + ${eur(t.salesTotal)} d'encaissements de ventes estimés` : ""}.{" "}
          {t.habitualTotal &&
            `Sorties habituelles déduites (salaires, cotisations, loyer, achats à venir…) : ${eur(Money.of(t.habitualTotal).negate().toFixed())}. `}
          {t.salesNote}
        </p>
        {t.missingOutflows.length > 0 && (
          <div className="mb-3" data-missing-outflows>
            <Alert tone="warning" title="Solde prévu trop optimiste">
              Les ventes à venir sont comptées, mais pas ces sorties : {t.missingOutflows.join(", ")}. ALTAIR ne les
              reconnaît ni dans vos relevés ni dans vos prévisions.{" "}
              <Link
                href={`/banque/previsions?e=${est.id}`}
                className="font-medium text-accent underline underline-offset-2"
              >
                Les ajouter dans Flux prévus
              </Link>
            </Alert>
          </div>
        )}
        {t.planNotes.length > 0 && (
          <div className="mb-3" data-plan-notes>
            <Alert tone="info" title="Flux prévus et sorties habituelles">
              <ul className="space-y-1">
                {t.planNotes.map((n) => (
                  <li key={n}>{n}</li>
                ))}
              </ul>
              <Link
                href={`/banque/previsions?e=${est.id}`}
                className="font-medium text-accent underline underline-offset-2"
              >
                Voir les flux prévus
              </Link>
            </Alert>
          </div>
        )}
        <TreasuryChart series={t.series} threshold={t.threshold} />
      </Card>

      <div className="grid grid-cols-1 gap-6 xl:grid-cols-2">
        <Card className="min-w-0">
          <h2 className="mb-2 text-lead font-semibold text-fg">Comptes</h2>
          <ul className="divide-y divide-border">
            {t.accounts.map((a) => (
              <li key={a.account.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-sm">
                <span>
                  <span className="font-medium">{a.account.name}</span>
                  {a.account.ibanLast4 && <span className="text-muted"> · …{a.account.ibanLast4}</span>}
                  <span className="block text-xs text-muted">
                    {a.lastOperation ? `Dernière opération le ${day(a.lastOperation)}` : "Aucun relevé importé"}
                    {a.toClassify ? ` · ${a.toClassify} à classer` : ""}
                  </span>
                  {a.statementGap && (
                    <span className="block text-xs text-warning">
                      <AlertTriangle className="mr-1 inline h-3.5 w-3.5" aria-hidden />
                      Écart de {eur(a.statementGap)} avec le solde du relevé
                    </span>
                  )}
                </span>
                <span className="num text-base font-semibold">{eur(a.balance)}</span>
              </li>
            ))}
          </ul>
        </Card>

        <Card className="min-w-0">
          <h2 className="mb-2 text-lead font-semibold text-fg">Ce mois-ci par catégorie</h2>
          {breakdown.length ? (
            <ul className="divide-y divide-border text-sm">
              {breakdown.map((b) => (
                <li key={b.category ?? "none"} className="flex items-center justify-between gap-2 py-2">
                  <Link
                    href={`/banque/operations?e=${est.id}&c=${b.category ?? "a_classer"}&from=${month}-01&to=${today}`}
                    className={`py-1 hover:text-accent ${b.category ? "" : "text-warning"}`}
                  >
                    {bankCategoryLabel(b.category)} <span className="text-xs text-muted">({b.n})</span>
                  </Link>
                  <span className={`num font-medium ${Money.of(b.total).isNegative() ? "" : "text-success"}`}>
                    {eur(b.total)}
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-muted">Aucune opération ce mois-ci.</p>
          )}
        </Card>

        <Card className="min-w-0">
          <h2 className="mb-2 text-lead font-semibold text-fg">
            Factures fournisseurs à payer{" "}
            <span className="text-sm font-normal text-muted">
              ({t.invoices.length} · {eur(Money.of(t.totals.invoices).negate().toFixed())})
            </span>
          </h2>
          {overdue.length > 0 && (
            <p className="mb-2 text-xs text-warning">
              {pluriel(overdue.length, "facture")} dont l&apos;échéance est passée. Si le paiement a été fait par chèque
              ou en espèces, marquez la facture payée : elle sort alors de la prévision.
            </p>
          )}
          {t.invoices.length ? (
            <ul className="divide-y divide-border text-sm">
              {t.invoices.slice(0, 30).map((i) => (
                <li key={i.id} className="flex flex-wrap items-center gap-2 py-2">
                  <span className={`w-24 shrink-0 text-xs ${i.overdue ? "font-semibold text-warning" : "text-muted"}`}>
                    {i.overdue ? "En retard" : day(i.date)}
                  </span>
                  <InvoiceLink id={i.id} central={central} className="min-w-0 flex-1 basis-20 break-words py-1">
                    {i.label}
                  </InvoiceLink>
                  <span className="num ml-auto font-medium">{eur(i.amount)}</span>
                  {manage && i.overdue && (
                    <ActionForm
                      action={paidAction}
                      hidden={{ invoiceId: i.id, paidAt: today }}
                      submit="Payée"
                      className="space-y-1"
                      buttonClass="h-10 rounded-btn border border-border bg-surface font-semibold shadow-xs hover:border-border-strong hover:bg-surface-2 px-3 text-xs"
                    />
                  )}
                </li>
              ))}
              {t.invoices.length > 30 && (
                <li className="py-2 text-xs text-muted">
                  Les 30 premières sont affichées ; les {t.invoices.length - 30} suivantes sont comptées dans le total.
                </li>
              )}
            </ul>
          ) : (
            <p className="text-sm text-muted">Aucune facture à payer sur la période.</p>
          )}
          {t.credits.length > 0 && (
            <div className="mt-4 border-t border-border pt-3" data-supplier-credits>
              <h3 className="text-sm font-semibold text-fg">Avoirs à déduire</h3>
              <p className="mt-0.5 text-xs text-muted">
                Chaque avoir diminue les factures à payer du même fournisseur. Déjà remboursé ou déjà déduit d&apos;un
                paiement : marquez-le utilisé.
              </p>
              <ul className="divide-y divide-border text-sm">
                {t.credits.map((c) => (
                  <li key={c.id} className="flex flex-wrap items-center gap-2 py-2">
                    <InvoiceLink id={c.id} central={central} className="min-w-0 flex-1 basis-20 break-words py-1">
                      {c.supplier} · avoir {c.number}
                    </InvoiceLink>
                    <span className="num ml-auto font-medium">{eur(c.amount)}</span>
                    {manage && (
                      <ActionForm
                        action={paidAction}
                        hidden={{ invoiceId: c.id, paidAt: today, kind: "avoir" }}
                        submit="Utilisé"
                        className="space-y-1"
                        buttonClass="h-10 rounded-btn border border-border bg-surface font-semibold shadow-xs hover:border-border-strong hover:bg-surface-2 px-3 text-xs"
                      />
                    )}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </Card>

        <Card className="min-w-0">
          <h2 className="mb-2 text-lead font-semibold text-fg">
            Flux prévus{" "}
            <span className="text-sm font-normal text-muted">
              ({eur(t.totals.planOut)} de sorties
              {Money.of(t.totals.planIn).isZero() ? "" : `, ${eur(t.totals.planIn)} d'entrées`})
            </span>
          </h2>
          {t.plans.length ? (
            <ul className="divide-y divide-border text-sm">
              {t.plans.slice(0, 30).map((p, k) => (
                <li key={`${p.ref}-${k}`} className="flex flex-wrap items-center gap-2 py-2">
                  <span className="w-24 shrink-0 text-xs text-muted">{day(p.date)}</span>
                  <span className="min-w-0 flex-1 basis-20 break-words">{p.label}</span>
                  <span className="num ml-auto font-medium">{eur(p.amount)}</span>
                </li>
              ))}
              {t.plans.length > 30 && (
                <li className="py-2 text-xs text-muted">
                  Les 30 premiers sont affichés ; les {t.plans.length - 30} suivants sont comptés dans le total.
                </li>
              )}
            </ul>
          ) : (
            <p className="text-sm text-muted">
              Aucun flux prévu : ajoutez loyer, salaires, URSSAF, TVA, emprunt… dans{" "}
              <Link href={`/banque/previsions?e=${est.id}`} className="text-accent hover:underline">
                Flux prévus
              </Link>
              .
            </p>
          )}
        </Card>
      </div>
    </>
  );
}
