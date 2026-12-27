import { getSupplier } from "@/lib/services/purchasing/purchases-fournisseurs";
import { Card, CardTitle, EmptyState, Input, Label } from "@/components/ui/primitives";
import { supplierCustomerRefs } from "@/lib/services/purchasing/supplier-customer-refs";
import { saveCustomerRefsAction } from "../actions";
import { ActionForm } from "@/components/ui/action-form";

/** Le numéro client de chaque restaurant chez ce fournisseur. */
export function NumerosClient({
  sup,
  customerRefs,
  canManage,
}: {
  sup: NonNullable<Awaited<ReturnType<typeof getSupplier>>>;
  customerRefs: Awaited<ReturnType<typeof supplierCustomerRefs>>;
  canManage: boolean;
}) {
  return (
    <Card className="xl:col-span-2" data-supplier-customer-refs>
      <CardTitle hint="Imprimé sur le bon de commande de l'établissement qui commande, jamais celui d'un autre">
        Numéros client
      </CardTitle>
      {!customerRefs.length ? (
        <EmptyState title="Aucun établissement" />
      ) : canManage && !sup.archivedAt ? (
        <ActionForm
          action={saveCustomerRefsAction}
          submit="Enregistrer les numéros"
          hidden={{ supplierId: sup.id }}
          lus={Object.fromEntries(customerRefs.map((e) => [`ref-${e.establishmentId}`, e.customerRef ?? ""]))}
        >
          <div className="grid gap-3 sm:grid-cols-2">
            {customerRefs.map((e) => (
              <div key={e.establishmentId}>
                <input type="hidden" name="establishmentId" value={e.establishmentId} />
                <Label htmlFor={`ref-${e.establishmentId}`}>{e.name}</Label>
                <Input
                  id={`ref-${e.establishmentId}`}
                  name={`ref-${e.establishmentId}`}
                  maxLength={60}
                  defaultValue={e.customerRef ?? ""}
                  placeholder="Numéro client chez ce fournisseur"
                />
              </div>
            ))}
          </div>
        </ActionForm>
      ) : (
        <dl className="grid grid-cols-[1fr_1fr] gap-y-2 text-sm">
          {customerRefs.map((e) => (
            <div key={e.establishmentId} className="contents">
              <dt className="text-muted">{e.name}</dt>
              <dd>{e.customerRef ?? "À communiquer"}</dd>
            </div>
          ))}
        </dl>
      )}
    </Card>
  );
}
