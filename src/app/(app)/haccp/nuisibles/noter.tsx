/** Nuisibles : formulaire d'un nouveau passage. */
import { PhoneFileInput } from "@/components/team/phone-file-input";
import { PhoneFold } from "@/components/ui/phone-fold";
import { ACTIVITIES, PESTS } from "@/lib/services/haccp/pest-control";
import { todayParis } from "@/lib/web/scope";
import { ActionForm } from "@/components/ui/action-form";
import { Card, CardTitle, Input, Label, Select } from "@/components/ui/primitives";
import { recordVisitAction } from "./actions";
import { area } from "./commun";

/** Date, technicien, bon et lien de signature. */
export function NoterPassage({ establishmentId }: { establishmentId: string }) {
  return (
    <PhoneFold label="Noter le passage du prestataire">
      <Card id="noter" className="scroll-mt-20">
        <CardTitle>Noter un passage</CardTitle>
        <ActionForm
          uneFois
          action={recordVisitAction}
          hidden={{ establishmentId }}
          submit="Enregistrer le passage"
          reset
        >
          <div className="grid grid-cols-2 gap-2">
            <div>
              <Label htmlFor="pv-day" required>
                Date
              </Label>
              <Input id="pv-day" name="visitOn" type="date" required defaultValue={todayParis()} max={todayParis()} />
            </div>
            <div>
              <Label htmlFor="pv-kind">Type</Label>
              <Select id="pv-kind" name="kind">
                <option value="contrat">Passage du contrat</option>
                <option value="curatif">Intervention ponctuelle</option>
              </Select>
            </div>
          </div>
          <div>
            <Label htmlFor="pv-tech">Technicien</Label>
            <Input id="pv-tech" name="technicianName" maxLength={120} />
          </div>
          <div>
            <Label htmlFor="pv-doc">Bon de passage (photo ou PDF)</Label>
            <PhoneFileInput
              id="pv-doc"
              name="doc"
              accept="image/jpeg,image/png,image/webp,application/pdf"
              multiple
              required={false}
              hint="Facultatif, 5 Mo en tout"
            />
            <p className="mt-1 text-xs text-muted">Vous pourrez en ajouter d&apos;autres sur le passage.</p>
          </div>
          <label className="flex items-start gap-2 rounded-xl border border-border bg-surface-2/60 p-3 text-sm text-fg">
            <input type="checkbox" name="signLink" value="1" defaultChecked className="mt-1" />{" "}
            <span>
              Le technicien complète son constat et signe sur un lien (téléphone ou tablette). Sinon, remplissez
              ci-dessous.
            </span>
          </label>
          <details>
            <summary className="cursor-pointer text-meta font-medium text-muted hover:text-fg">
              Constat (si vous le saisissez vous-même)
            </summary>
            <Constat />
          </details>
        </ActionForm>
      </Card>
    </PhoneFold>
  );
}

/** Constat saisi par le restaurant, quand le technicien ne le remplit pas lui-même. */
function Constat() {
  return (
    <div className="mt-2 space-y-2">
      <div>
        <Label htmlFor="pv-act">Activité constatée</Label>
        <Select id="pv-act" name="activity" defaultValue="">
          <option value="">Le technicien la renseignera</option>
          {ACTIVITIES.map((a) => (
            <option key={a.code} value={a.code}>
              {a.label}
            </option>
          ))}
        </Select>
      </div>
      <fieldset>
        <legend className="text-meta font-medium text-fg">Nuisibles</legend>
        <div className="mt-1.5 grid grid-cols-2 gap-x-2 gap-y-1 text-sm text-fg">
          {PESTS.map((p) => (
            <label key={p.code} className="flex min-h-8 items-center gap-2">
              <input type="checkbox" name="pests" value={p.code} /> {p.label}
            </label>
          ))}
        </div>
      </fieldset>
      <div>
        <Label htmlFor="pv-f">Constat</Label>
        <textarea id="pv-f" name="findings" maxLength={2000} rows={2} className={area} />
      </div>
      <div>
        <Label htmlFor="pv-a">Mesures prises</Label>
        <textarea id="pv-a" name="actions" maxLength={2000} rows={2} className={area} />
      </div>
      <div>
        <Label htmlFor="pv-r">Recommandations</Label>
        <textarea id="pv-r" name="recommendations" maxLength={2000} rows={2} className={area} />
      </div>
      <div>
        <Label htmlFor="pv-p">Produits utilisés</Label>
        <Input id="pv-p" name="products" maxLength={1000} />
      </div>
    </div>
  );
}
