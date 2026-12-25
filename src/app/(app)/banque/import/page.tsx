import type { Metadata } from "next";
import Link from "next/link";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { listAccounts } from "@/lib/services/finance/bank";
import { listImports } from "@/lib/services/finance/bank-releves";
import { ActionForm } from "@/components/ui/action-form";
import { deleteImportAction } from "../actions";
import { Alert, Card, EmptyState, PageHeader } from "@/components/ui/primitives";
import { loadScope } from "../../scope-data";
import { EstablishmentPicker } from "@/components/ui/establishment-picker";
import { ImportForm } from "./import-form";
import { pluriel } from "@/lib/format/pluriel";

export const metadata: Metadata = { title: "Importer un relevé" };
const count = (v: unknown) => (typeof v === "string" && /^\d{1,7}$/.test(v) ? Number(v) : null);

export default async function ImportPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("bank.manage");
  const sp = await searchParams;
  const scope = await loadScope(s.ctx, sp, { allowAll: false });
  const est = scope.establishments.find((e) => e.id === scope.selection) ?? scope.establishments[0];
  if (!est) return <EmptyState title="Aucun établissement accessible" />;
  const [accounts, imports] = await Promise.all([listAccounts(s.ctx, est.id), listImports(s.ctx, est.id)]);
  const manage = hasPermission(s.ctx, "bank.manage");
  const removed = count(sp.supprime),
    reopened = count(sp.factures) ?? 0;
  const fr = (d: string | null) => (d ? d.split("-").reverse().join("/") : "?");
  return (
    <>
      <PageHeader
        eyebrow="ALTAIR Finance"
        title="Importer un relevé"
        actions={
          <EstablishmentPicker action="/banque/import" establishments={scope.establishments} selected={est.id} />
        }
        description="Téléchargez le relevé depuis votre banque en ligne (format CSV/Excel ou OFX), puis déposez-le ici. Une opération déjà importée n'est jamais ajoutée deux fois."
      />
      {removed !== null && (
        <div className="mb-4" aria-live="polite">
          <Alert
            tone="success"
            title={`Relevé supprimé : ${pluriel(removed, "opération retirée")}${reopened ? `, ${pluriel(reopened, "facture remise")} à payer` : ""}.`}
          />
        </div>
      )}
      {!accounts.length ? (
        <EmptyState
          title="Ajoutez d'abord le compte"
          action={
            <Link href={`/banque/comptes?e=${est.id}`} className="text-sm text-accent hover:underline">
              Comptes et règles
            </Link>
          }
        >
          Le compte indique le solde de départ à une date.
        </EmptyState>
      ) : (
        <div className="grid grid-cols-1 gap-6 xl:grid-cols-[1fr_360px]">
          <Card>
            <ImportForm
              accounts={accounts.map((a) => ({ id: a.account.id, name: a.account.name }))}
              establishmentId={est.id}
            />
          </Card>
          <Card>
            <h2 className="mb-2 text-lead font-semibold text-fg">Formats acceptés</h2>
            <ul className="list-disc space-y-1 pl-4 text-sm text-muted">
              <li>
                CSV des banques françaises : colonnes Date, Libellé et Montant (ou Débit et Crédit), Solde facultatif.
                Les lignes d&apos;en-tête de la banque sont ignorées.
              </li>
              <li>OFX (Money, Quicken) : proposé par la plupart des banques.</li>
              <li>
                Les opérations antérieures à la date d&apos;ouverture du compte sont gardées mais ne changent pas le
                solde.
              </li>
            </ul>
          </Card>
          <Card className="xl:col-span-2" data-bank-imports>
            <h2 className="mb-1 text-lead font-semibold text-fg">Relevés importés</h2>
            <p className="mb-2 text-xs text-muted">
              Supprimer un relevé retire ses opérations partout (trésorerie, tableau de bord, rapports). Une facture que
              ce relevé avait marquée payée redevient à payer. Vous pouvez le réimporter ensuite.
            </p>
            {imports.length ? (
              <ul className="divide-y divide-border text-sm">
                {imports.map((i) => (
                  <li key={i.id} className="flex flex-wrap items-center gap-2 py-3" data-bank-import={i.fileName}>
                    <span className="min-w-0 flex-1 truncate max-sm:basis-full max-sm:whitespace-normal max-sm:break-words">
                      <span className="font-medium">{i.fileName}</span>
                      <span className="block text-xs text-muted">
                        {i.account} · du {fr(i.periodFrom)} au {fr(i.periodTo)} · {pluriel(i.operations, "opération")} ·
                        importé le {i.createdAt.toLocaleDateString("fr-FR", { timeZone: "Europe/Paris" })}
                      </span>
                    </span>
                    {manage && (
                      <ActionForm
                        action={deleteImportAction}
                        hidden={{ id: i.id, establishmentId: est.id }}
                        submit="Supprimer ce relevé"
                        confirm={`Supprimer le relevé « ${i.fileName} » et ses ${pluriel(i.operations, "opération")} ? Les factures payées par ces opérations redeviennent à payer. Vous pourrez importer le fichier de nouveau.`}
                        className="space-y-0!"
                        buttonClass="inline-flex h-10 items-center rounded-btn border border-danger/25 px-3 text-xs font-semibold text-danger hover:bg-danger/8 disabled:opacity-50"
                      />
                    )}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-sm text-muted">Aucun relevé importé.</p>
            )}
          </Card>
        </div>
      )}
    </>
  );
}
