/** Navigo et transports : ajouter un abonnement. */
import { type BoardRow } from "@/lib/services/team/transport";
import { PASS_KINDS } from "@/lib/team/transport";
import "@/components/ui/phone-cards.css";
import { ActionForm } from "@/components/ui/action-form";
import { Input, Label, Select, fileInputClass } from "@/components/ui/primitives";
import { addPassAction } from "./actions";

/** Titre, prix, période, part prise en charge et justificatif. */
export function Ajout({
  sel,
  rows,
  month,
}: {
  /** Salarié du panneau ouvert ; sans lui, il se choisit dans la liste. */ sel: BoardRow | null;
  rows: BoardRow[];
  month: string;
}) {
  return (
    <div id={sel ? undefined : "panneau"} className="mt-4 rounded-tile border border-border p-4" data-transport-add>
      <p className="mb-3 font-semibold">Ajouter un abonnement{sel ? ` pour ${sel.name}` : ""}</p>
      <ActionForm action={addPassAction} uneFois submit="Enregistrer" reset className="grid gap-3 md:grid-cols-3">
        {sel ? (
          <input type="hidden" name="employeeId" value={sel.employeeId} />
        ) : (
          <div>
            <Label htmlFor="t-emp" required>
              Salarié
            </Label>
            <Select id="t-emp" name="employeeId" required>
              {rows.map((r) => (
                <option key={r.employeeId} value={r.employeeId}>
                  {r.name}
                </option>
              ))}
            </Select>
          </div>
        )}
        <div>
          <Label htmlFor="t-kind" required>
            Abonnement
          </Label>
          <Select id="t-kind" name="kind" defaultValue="navigo_mois">
            {PASS_KINDS.map((k) => (
              <option key={k.code} value={k.code}>
                {k.label}
              </option>
            ))}
          </Select>
        </div>
        <div>
          <Label htmlFor="t-amount" required>
            Prix payé (€)
          </Label>
          <Input id="t-amount" name="amount" inputMode="decimal" placeholder="Ex. 90,80" required />
        </div>
        <div>
          <Label htmlFor="t-start" required>
            Valable du
          </Label>
          <Input id="t-start" name="coverStart" type="date" defaultValue={`${month}-01`} required />
        </div>
        <div>
          <Label htmlFor="t-end" required>
            au
          </Label>
          <Input id="t-end" name="coverEnd" type="date" required />
        </div>
        <div>
          <Label
            htmlFor="t-rate"
            aide="La part de l'abonnement de transport en commun que le restaurant rembourse : au moins 50 %, c'est la loi."
          >
            Pris en charge (%)
          </Label>
          <Input id="t-rate" name="rate" defaultValue="50" inputMode="decimal" />
        </div>
        <div className="md:col-span-2">
          <Label htmlFor="t-file">Justificatif (photo ou PDF)</Label>
          <Input id="t-file" name="file" type="file" accept="application/pdf,image/*" className={fileInputClass} />
        </div>
        <label className="flex items-center gap-2 self-end text-sm">
          <input type="checkbox" name="verified" /> J&apos;ai vu le justificatif : compter dans la paie
        </label>
      </ActionForm>
    </div>
  );
}
