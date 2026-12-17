import Link from "next/link";
import type { Metadata } from "next";
import { requirePage } from "@/lib/auth/session";
import { supplierCandidates } from "@/lib/services/account/setup-autofill";
import { SUPPLIER_FIELDS } from "@/lib/imports/setup-files";
import { ActionForm } from "@/components/ui/action-form";
import { Card, CardTitle, PageHeader, buttonClass, tableClass } from "@/components/ui/primitives";
import { importSuppliersAction, suppliersFromPennylaneAction } from "../import-actions";
import { SetupImportForm } from "../import-form";

export const metadata: Metadata = { title: "Fournisseurs : reprise automatique" };
const frDay = (iso: string | null) => (iso ? iso.split("-").reverse().join("/") : "—");

export default async function SuppliersSetupPage() {
  const s = await requirePage("purchases.manage");
  const fromPennylane = await supplierCandidates(s.ctx);
  return (
    <>
      <PageHeader
        eyebrow="Configuration guidée"
        title="Vos fournisseurs, sans saisie"
        description="ALTAIR reprend les fournisseurs des factures déjà synchronisées depuis Pennylane, ou d'un fichier exporté de votre comptabilité ou de votre ancien logiciel. Les doublons (même nom) sont écartés."
        actions={
          <Link href="/configuration" className={buttonClass("secondary", "sm")}>
            Retour à la configuration
          </Link>
        }
      />
      <div className="grid gap-6 xl:grid-cols-2">
        <Card data-pennylane-suppliers>
          <CardTitle hint="Tiers des factures fournisseurs lues dans Pennylane (lecture seule).">
            Depuis Pennylane
          </CardTitle>
          {!fromPennylane.length ? (
            <p className="text-sm text-muted">
              Aucun nouveau fournisseur trouvé. Reliez Pennylane (
              <Link className="underline" href="/banque/pennylane">
                Banque › Pennylane
              </Link>
              ) et lancez une synchronisation : les fournisseurs de vos factures apparaîtront ici.
            </p>
          ) : (
            <ActionForm
              action={suppliersFromPennylaneAction}
              submit="Créer les fournisseurs cochés"
              pending="Création…"
            >
              <div className="max-h-96 overflow-auto">
                <table className={tableClass}>
                  <thead>
                    <tr>
                      <th>Créer</th>
                      <th>Fournisseur</th>
                      <th className="text-right">Factures</th>
                      <th>Dernière</th>
                    </tr>
                  </thead>
                  <tbody>
                    {fromPennylane.map((c) => (
                      <tr key={c.key}>
                        <td>
                          <input
                            type="checkbox"
                            name="key"
                            value={c.key}
                            defaultChecked
                            aria-label={`Créer ${c.name}`}
                          />
                        </td>
                        <td>{c.name}</td>
                        <td className="num text-right">{c.invoices}</td>
                        <td className="num">{frDay(c.lastInvoice)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </ActionForm>
          )}
        </Card>
        <Card>
          <CardTitle hint="Aperçu avant tout enregistrement ; import tout ou rien.">Depuis un fichier</CardTitle>
          <SetupImportForm
            action={importSuppliersAction}
            hint={
              <>
                Colonnes reconnues : {SUPPLIER_FIELDS.map((f) => f.label).join(", ")}. Seule la colonne « Nom » est
                obligatoire.
              </>
            }
          />
        </Card>
      </div>
      <p className="mt-4 text-xs text-muted">
        Un fournisseur isolé se saisit aussi à la main dans{" "}
        <Link className="underline" href="/fournisseurs">
          Fournisseurs
        </Link>
        .
      </p>
    </>
  );
}
