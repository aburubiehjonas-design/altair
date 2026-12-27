/** Charges fixes : ajout d'une charge, en secours de Pennylane. */
import { FIXED_CHARGE_KINDS, FIXED_FREQUENCIES } from "@/lib/finance";
import { Alert, Card, CardTitle, Input, Label, Select } from "@/components/ui/primitives";
import { ActionForm } from "@/components/ui/action-form";
import { createFixedChargeAction } from "./actions";

export function AjoutCharge({
  canCreate,
  establishments,
  e,
  from,
}: {
  canCreate: boolean;
  establishments: { id: string; name: string }[];
  e: string;
  from: string;
}) {
  return (
    <Card>
      <CardTitle hint="Montant hors TVA, comme sur la facture.">Ajouter une charge fixe</CardTitle>
      {!canCreate ? (
        <Alert tone="info" title="Votre rôle ne permet pas d'ajouter des charges." />
      ) : !establishments.length ? (
        <Alert tone="info" title="Aucun établissement accessible." />
      ) : (
        <ActionForm action={createFixedChargeAction} submit="Ajouter" reset>
          {establishments.length > 1 ? (
            <div>
              <Label htmlFor="fc-est" required>
                Établissement
              </Label>
              <Select id="fc-est" name="establishmentId" defaultValue={e === "all" ? establishments[0]!.id : e}>
                {establishments.map((x) => (
                  <option key={x.id} value={x.id}>
                    {x.name}
                  </option>
                ))}
              </Select>
            </div>
          ) : (
            <input type="hidden" name="establishmentId" value={establishments[0]!.id} />
          )}
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <Label htmlFor="fc-kind" required>
                Quoi
              </Label>
              <Select id="fc-kind" name="kind" defaultValue="bail">
                {FIXED_CHARGE_KINDS.map((k) => (
                  <option key={k.code} value={k.code}>
                    {k.label}
                  </option>
                ))}
              </Select>
            </div>
            <div>
              <Label htmlFor="fc-amount" required>
                Montant HT (€)
              </Label>
              <Input id="fc-amount" name="amountHt" inputMode="decimal" required placeholder="Ex. 2500" />
            </div>
            <div>
              <Label htmlFor="fc-freq" required>
                Fréquence
              </Label>
              <Select id="fc-freq" name="frequency" defaultValue="monthly">
                {FIXED_FREQUENCIES.map((f) => (
                  <option key={f.code} value={f.code}>
                    {f.label}
                  </option>
                ))}
              </Select>
            </div>
            <div>
              <Label htmlFor="fc-from" required>
                À partir du
              </Label>
              <Input id="fc-from" name="from" type="date" required defaultValue={from} />
            </div>
          </div>
          <div>
            <Label htmlFor="fc-precision">Précision (facultatif)</Label>
            <Input id="fc-precision" name="precision" maxLength={100} placeholder="Ex. EDF, bail rue de Rivoli" />
          </div>
          <p className="text-xs text-muted">
            Si Pennylane a une facture du même poste sur le mois, c&apos;est elle qui compte : votre saisie sert de
            secours, jamais en double.
          </p>
        </ActionForm>
      )}
    </Card>
  );
}
