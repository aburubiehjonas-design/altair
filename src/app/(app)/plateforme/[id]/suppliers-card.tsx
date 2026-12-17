import { ActionForm } from "@/components/ui/action-form";
import { Card, CardTitle } from "@/components/ui/primitives";
import { setOrganizationSuppliersAction } from "../actions";

const NO_FAMILY = "Sans famille";

/** Fournisseurs de la base Achats attribués à ce client (v0.230) : tous, ou seulement ceux cochés. */
export function SuppliersCard({
  organizationId,
  restricted,
  assigned,
  suppliers,
}: {
  organizationId: string;
  restricted: boolean;
  assigned: Set<string>;
  suppliers: { id: string; name: string; family: string | null; hiddenAt: Date | null }[];
}) {
  const families = [...new Set(suppliers.map((s) => s.family ?? NO_FAMILY))];
  return (
    <Card className="mt-6" data-client-suppliers>
      <CardTitle hint="Base Achats ALTAIR">Fournisseurs du compte</CardTitle>
      {!suppliers.length ? (
        <p className="text-sm text-muted">La base Achats n&apos;a pas encore de fournisseurs.</p>
      ) : (
        <ActionForm
          action={setOrganizationSuppliersAction}
          hidden={{ organizationId }}
          submit="Enregistrer"
          pending="Mise à jour…"
          confirm="Les fournisseurs décochés seront retirés de ce compte (sauf ce qu'il a déjà utilisé ou modifié). Continuer ?"
        >
          <div className="flex flex-wrap gap-4 text-sm">
            <label className="flex items-center gap-2">
              <input
                type="radio"
                name="mode"
                value="all"
                defaultChecked={!restricted}
                className="h-4 w-4 accent-[var(--accent)]"
              />
              Tous les fournisseurs
            </label>
            <label className="flex items-center gap-2">
              <input
                type="radio"
                name="mode"
                value="selection"
                defaultChecked={restricted}
                className="h-4 w-4 accent-[var(--accent)]"
              />
              Seulement ceux cochés
            </label>
          </div>
          <div className="max-h-96 space-y-3 overflow-y-auto rounded-xl border border-border p-3">
            {families.map((f) => (
              <fieldset key={f}>
                <legend className="mb-1 text-xs font-semibold uppercase tracking-wider text-muted">{f}</legend>
                <div className="grid gap-1 sm:grid-cols-2">
                  {suppliers
                    .filter((s) => (s.family ?? NO_FAMILY) === f)
                    .map((s) => (
                      <label key={s.id} className="flex items-center gap-2 text-sm">
                        <input
                          type="checkbox"
                          name="supplierIds"
                          value={s.id}
                          defaultChecked={assigned.has(s.id)}
                          className="h-4 w-4 accent-[var(--accent)]"
                        />
                        {s.name}
                        {s.hiddenAt && <span className="text-xs text-muted">(masqué)</span>}
                      </label>
                    ))}
                </div>
              </fieldset>
            ))}
          </div>
        </ActionForm>
      )}
    </Card>
  );
}
