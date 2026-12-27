import { adresseEnLigne } from "@/lib/format/adresse";
import { FormPending } from "@/components/ui/form-pending";
import { getSupplier, listSupplierFamilies } from "@/lib/services/purchasing/purchases-fournisseurs";
import { Button, Card, CardTitle } from "@/components/ui/primitives";
import { SupplierForm } from "../supplier-form";
import { archiveSupplierAction } from "../../achats/actions";
import { pluriel } from "@/lib/format/pluriel";
import { PhoneFold } from "@/components/ui/phone-fold";
import { AskForm } from "@/components/ui/ask-form";

/** La fiche à modifier, et l'archivage du fournisseur. */
export function ModifierFournisseur({
  sup,
  families,
  canManage,
  canChangeShared,
  archiveQuestion,
  ouvert,
}: {
  sup: NonNullable<Awaited<ReturnType<typeof getSupplier>>>;
  families: Awaited<ReturnType<typeof listSupplierFamilies>>;
  canManage: boolean;
  canChangeShared: boolean;
  archiveQuestion: string | null;
  ouvert: boolean;
}) {
  return (
    <Card id="modifier" className="scroll-mt-20 xl:col-span-2">
      <CardTitle>Fiche</CardTitle>
      {canManage && !sup.deletedAt ? (
        <PhoneFold label="Modifier la fiche" open={ouvert}>
          <SupplierForm supplier={sup} families={families} />
        </PhoneFold>
      ) : (
        <dl className="grid grid-cols-[140px_1fr] gap-y-2 text-sm">
          <dt className="text-muted">SIRET</dt>
          <dd>{sup.siret ?? "—"}</dd>
          <dt className="text-muted">Adresse</dt>
          <dd>{adresseEnLigne(sup) || "—"}</dd>
          <dt className="text-muted">Délai</dt>
          <dd>{sup.paymentTermsDays != null ? pluriel(sup.paymentTermsDays, "jour") : "—"}</dd>
          <dt className="text-muted">Notes</dt>
          <dd className="whitespace-pre-line">{sup.notes ?? "—"}</dd>
        </dl>
      )}
      {canChangeShared &&
        !sup.deletedAt &&
        (archiveQuestion ? (
          <AskForm
            action={archiveSupplierAction}
            message={archiveQuestion}
            confirmLabel="Oui, archiver"
            className="mt-6 border-t border-border pt-4"
            data-supplier-archive
          >
            <input type="hidden" name="id" value={sup.id} />
            <input type="hidden" name="archived" value="1" />
            <Button type="submit" variant="ghost" size="sm">
              Archiver ce fournisseur
            </Button>
          </AskForm>
        ) : (
          <form action={archiveSupplierAction} className="mt-6 border-t border-border pt-4">
            <FormPending />
            <input type="hidden" name="id" value={sup.id} />
            <input type="hidden" name="archived" value={sup.archivedAt ? "0" : "1"} />
            <Button type="submit" variant="ghost" size="sm">
              {sup.archivedAt ? "Réactiver ce fournisseur" : "Archiver ce fournisseur"}
            </Button>
          </form>
        ))}
    </Card>
  );
}
