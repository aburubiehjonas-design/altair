import type { Metadata } from "next";
import Link from "next/link";
import { requirePage } from "@/lib/auth/session";
import { listAccounts } from "@/lib/services/bank";
import { Card, EmptyState, PageHeader } from "@/components/ui/primitives";
import { loadScope } from "../../scope-data";
import { EstablishmentPicker } from "../../haccp/ui";
import { ImportForm } from "./import-form";

export const metadata: Metadata = { title: "Importer un relevé" };

export default async function ImportPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const s = await requirePage("bank.manage");
  const sp = await searchParams;
  const scope = await loadScope(s.ctx, sp, { allowAll: false });
  const est = scope.establishments.find((e) => e.id === scope.selection) ?? scope.establishments[0];
  if (!est) return <EmptyState title="Aucun établissement accessible" />;
  const accounts = await listAccounts(s.ctx, est.id);
  return (
    <>
      <PageHeader eyebrow="ALTAIR Banque" title="Importer un relevé" actions={<EstablishmentPicker action="/banque/import" establishments={scope.establishments} selected={est.id} />}
        description="Téléchargez le relevé depuis votre banque en ligne (format CSV/Excel ou OFX), puis déposez-le ici. Une opération déjà importée n'est jamais ajoutée deux fois." />
      {!accounts.length ? (
        <EmptyState title="Ajoutez d'abord le compte" action={<Link href={`/banque/comptes?e=${est.id}`} className="text-sm text-accent hover:underline">Comptes et règles</Link>}>Le compte indique le solde de départ à une date.</EmptyState>
      ) : (
        <div className="grid grid-cols-1 gap-6 xl:grid-cols-[1fr_360px]">
          <Card><ImportForm accounts={accounts.map((a) => ({ id: a.account.id, name: a.account.name }))} establishmentId={est.id} /></Card>
          <Card>
            <h2 className="mb-2 font-semibold">Formats acceptés</h2>
            <ul className="list-disc space-y-1 pl-4 text-sm text-muted">
              <li>CSV des banques françaises : colonnes Date, Libellé et Montant (ou Débit et Crédit), Solde facultatif. Les lignes d&apos;en-tête de la banque sont ignorées.</li>
              <li>OFX (Money, Quicken) : proposé par la plupart des banques.</li>
              <li>Les opérations antérieures à la date d&apos;ouverture du compte sont gardées mais ne changent pas le solde.</li>
            </ul>
          </Card>
        </div>
      )}
    </>
  );
}
