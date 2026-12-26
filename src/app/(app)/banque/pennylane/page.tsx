import { isCentralPurchasing } from "@/lib/purchasing/central";
import type { Metadata } from "next";
import Link from "next/link";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { pennylaneOverview } from "@/lib/services/finance/pennylane-apercu";
import { todayParis } from "@/lib/web/scope";
import { FigureCard } from "@/components/finance/figure";
import { Alert, EmptyState, PageHeader } from "@/components/ui/primitives";
import { loadScope } from "../../scope-data";
import { EstablishmentPicker } from "@/components/ui/establishment-picker";
import { DiagnosticCard } from "./diagnostic-card";
import { pluriel } from "@/lib/format/pluriel";
import { Connexion } from "./connexion";
import { EcartsAltair, FacturesClients, FacturesFournisseurs, FacturesIntrouvables, TransactionsLues } from "./pieces";

export const metadata: Metadata = { title: "Pennylane" };

export default async function PennylanePage({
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
  const today = todayParis();
  const configure = hasPermission(s.ctx, "connect.manage");
  const manage = hasPermission(s.ctx, "bank.manage");
  const o = await pennylaneOverview(s.ctx, est.id, today);
  const connected = o.settings.hasToken && o.settings.status !== "disabled";
  const hidden = { establishmentId: est.id };
  const erased = typeof sp.efface === "string" && /^\d{1,7}$/.test(sp.efface) ? Number(sp.efface) : null;

  return (
    <>
      <PageHeader
        eyebrow="Finance"
        title="Pennylane"
        description="ALTAIR lit votre Pennylane : factures, paiements, banque. Pennylane reste votre comptabilité officielle."
        actions={
          <EstablishmentPicker action="/banque/pennylane" establishments={scope.establishments} selected={est.id} />
        }
      />

      {erased !== null && (
        <div className="mb-4" aria-live="polite">
          <Alert
            tone="success"
            title={`Pennylane déconnecté. Clé effacée et ${pluriel(erased, "pièce lue dans Pennylane effacée", "pièces lues dans Pennylane effacées")} d'ALTAIR. Rien n'a été supprimé dans Pennylane.`}
          />
        </div>
      )}
      <div className="grid gap-6 xl:grid-cols-2">
        <Connexion o={o} connected={connected} configure={configure} manage={manage} hidden={hidden} today={today} />

        <div className="grid min-w-0 content-start gap-4 sm:grid-cols-2">
          <FigureCard figure={o.figures.supplierDue} />
          <FigureCard figure={o.figures.customerDue} />
          {/* Vraies données 18/12 : Pennylane est la source des factures ; une facture absente des achats ALTAIR n'est pas un
              écart. Seuls les vrais désaccords sont montrés. */}
          {o.counts.suppliers > 0 && o.gaps.paid + o.gaps.amount + o.notInPennylane.length > 0 && (
            <EcartsAltair o={o} />
          )}
        </div>
      </div>

      {o.settings.hasToken && (
        <div className="mt-6">
          <DiagnosticCard diagnostic={o.settings.diagnostic} establishmentId={est.id} canRun={configure} />
        </div>
      )}

      {o.supplierRows.length > 0 && <FacturesFournisseurs o={o} central={central} manage={manage} today={today} />}

      {o.notInPennylane.length > 0 && <FacturesIntrouvables o={o} central={central} />}

      {o.customers.length > 0 && <FacturesClients o={o} />}

      {o.transactions.length > 0 && <TransactionsLues o={o} />}

      {!connected && !o.counts.suppliers && manage && (
        <p className="mt-6 text-xs text-muted">
          Sans Pennylane, la banque fonctionne avec vos relevés importés :{" "}
          <Link href={`/banque/import?e=${est.id}`} className="text-accent hover:underline">
            Importer un relevé
          </Link>
          .
        </p>
      )}
    </>
  );
}
