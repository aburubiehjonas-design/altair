import { isCentralPurchasing } from "@/lib/purchasing/central";
import type { Metadata } from "next";
import Link from "next/link";
import { Check, Upload } from "lucide-react";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { categoryBreakdown, treasury } from "@/lib/services/finance/bank-tresorerie";
import { todayParis } from "@/lib/web/scope";
import { FigureCard } from "@/components/finance/figure";
import { Alert, EmptyState, PageHeader } from "@/components/ui/primitives";
import { loadScope } from "../../scope-data";
import { EstablishmentPicker } from "@/components/ui/establishment-picker";
import { FacturesAPayer, FluxPrevus } from "./a-payer";
import { day, eur } from "./commun";
import { Comptes, MoisParCategorie } from "./comptes-et-categories";
import { CourbePrevue } from "./courbe-prevue";

export const metadata: Metadata = { title: "Relevés importés" };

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
          <Link
            key={h}
            href={link({ h: String(h) })}
            aria-current={h === horizon ? "true" : undefined}
            className={pill(h === horizon)}
          >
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
      <CourbePrevue t={t} horizon={horizon} establishmentId={est.id} />

      <div className="grid grid-cols-1 gap-6 xl:grid-cols-2">
        <Comptes accounts={t.accounts} />
        <MoisParCategorie breakdown={breakdown} establishmentId={est.id} today={today} />
        <FacturesAPayer t={t} today={today} central={central} manage={manage} />
        <FluxPrevus t={t} establishmentId={est.id} />
      </div>
    </>
  );
}
