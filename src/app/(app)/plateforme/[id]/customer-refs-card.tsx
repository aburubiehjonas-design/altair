import { deLieu } from "@/lib/format/lieu";
import { ActionForm } from "@/components/ui/action-form";
import { Badge, Card, CardTitle } from "@/components/ui/primitives";
import { setCustomerRefsAction } from "../actions";

/**
 * Numéros client par établissement (v0.296) : une ligne par fournisseur du compte, une colonne par établissement. Case vide en
 * rouge ; un même numéro pour deux établissements chez un fournisseur est refusé à l'enregistrement.
 */
export function CustomerRefsCard({
  organizationId,
  establishments,
  suppliers,
  refs,
  missing,
}: {
  organizationId: string;
  establishments: { id: string; name: string; city: string | null }[];
  suppliers: { id: string; name: string; family: string | null }[];
  refs: Map<string, string>;
  missing: number;
}) {
  return (
    <Card className="mt-6" data-client-customer-refs>
      <CardTitle
        hint="Seul le numéro de l'établissement qui commande est imprimé sur son bon de commande"
        action={
          missing ? (
            <Badge tone="danger">{missing} à saisir</Badge>
          ) : suppliers.length ? (
            <Badge tone="success">Complet</Badge>
          ) : undefined
        }
      >
        Numéros client par établissement
      </CardTitle>
      {!suppliers.length || !establishments.length ? (
        <p className="text-sm text-muted">
          {!establishments.length ? "Aucun établissement." : "Aucun fournisseur sur ce compte."}
        </p>
      ) : (
        <ActionForm
          action={setCustomerRefsAction}
          hidden={{ organizationId }}
          submit="Enregistrer"
          pending="Enregistrement…"
        >
          <div className="max-h-128 overflow-auto rounded-xl border border-border">
            <table className="w-full min-w-[560px] text-sm">
              <thead className="sticky top-0 z-10">
                <tr className="bg-side text-left text-xs uppercase tracking-wider text-white">
                  <th className="px-3 py-2.5">Fournisseur</th>
                  {establishments.map((e) => (
                    <th key={e.id} className="px-2 py-2.5">
                      {e.name}
                      {e.city ? ` · ${e.city}` : ""}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {suppliers.map((s) => (
                  <tr key={s.id} className="border-t border-border" data-customer-ref-row={s.name}>
                    <td className="px-3 py-2">
                      <span className="font-medium">{s.name}</span>
                      {s.family && <span className="block text-xs text-muted">{s.family}</span>}
                    </td>
                    {establishments.map((e) => {
                      const v = refs.get(`${e.id}|${s.id}`) ?? "";
                      return (
                        <td key={e.id} className="px-2 py-2">
                          <input
                            name={`ref:${e.id}:${s.id}`}
                            defaultValue={v}
                            maxLength={60}
                            placeholder="À saisir"
                            aria-label={`Numéro client ${deLieu(e.name)} chez ${s.name}`}
                            className={
                              v
                                ? "h-9 w-full rounded-lg border border-border bg-field px-2.5 text-sm"
                                : "h-9 w-full rounded-lg border border-danger/50 bg-danger/5 px-2.5 text-sm placeholder:text-danger/70"
                            }
                          />
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="text-xs text-muted">
            Un même numéro ne peut pas servir à deux établissements chez un fournisseur. S&apos;il manque, la commande
            peut partir quand même avec « Code client : À communiquer ».
          </p>
        </ActionForm>
      )}
    </Card>
  );
}
