/** Prix d'un article : saisir une offre. */
import { PURCHASE_UNITS } from "@/lib/services/purchasing/purchases-commun";
import { Input, Label, Select } from "@/components/ui/primitives";
import { ActionForm } from "@/components/ui/action-form";
import { saveOfferAction } from "../../actions";

/** Fournisseur, référence, prix et quantité pour ce prix. */
export function AjoutOffre({
  itemId,
  unit,
  suppliers,
}: {
  itemId: string;
  unit: string;
  suppliers: { id: string; name: string }[];
}) {
  return (
    <details className="rounded-xl border border-border bg-surface-2/60 p-4">
      <summary className="cursor-pointer text-sm font-medium text-accent">
        <span aria-hidden className="mr-1.5">
          +
        </span>
        Ajouter une offre
      </summary>
      <ActionForm action={saveOfferAction} submit="Enregistrer l'offre" reset hidden={{ itemId }} className="mt-3">
        <div className="grid gap-3 sm:grid-cols-3">
          <div>
            <Label htmlFor="of-sup" required>
              Fournisseur
            </Label>
            <Select id="of-sup" name="supplierId" required defaultValue="">
              <option value="" disabled>
                Choisir…
              </option>
              {suppliers.map((x) => (
                <option key={x.id} value={x.id}>
                  {x.name}
                </option>
              ))}
            </Select>
          </div>
          <div>
            <Label htmlFor="of-ref">Référence fournisseur</Label>
            <Input id="of-ref" name="supplierRef" />
          </div>
          <div>
            <Label htmlFor="of-label">Libellé</Label>
            <Input id="of-label" name="label" placeholder="ex. colis de 5 kg" />
          </div>
          <div>
            <Label htmlFor="of-price" required>
              Prix HT de l&apos;offre (€)
            </Label>
            <Input id="of-price" name="priceHt" inputMode="decimal" required />
          </div>
          <div>
            <Label
              htmlFor="of-qty"
              required
              aide="La quantité achetée à ce prix. Pour un sac de 25 kg, écrivez 25 puis choisissez kg."
            >
              Quantité pour ce prix
            </Label>
            <Input id="of-qty" name="contentQuantity" inputMode="decimal" defaultValue="1" required />
          </div>
          <div>
            <Label htmlFor="of-unit" required aide="L'unité de cette quantité : kilo, litre ou pièce.">
              Unité
            </Label>
            <Select id="of-unit" name="contentUnit" defaultValue={unit}>
              {PURCHASE_UNITS.map((u) => (
                <option key={u} value={u}>
                  {u}
                </option>
              ))}
            </Select>
          </div>
        </div>
      </ActionForm>
    </details>
  );
}
