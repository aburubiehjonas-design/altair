/** Prélèvements laboratoire : noter un passage. */
import { PhoneFileInput } from "@/components/team/phone-file-input";
import { LAB_RESULTS } from "@/lib/services/haccp/lab-sampling";
import { todayParis } from "@/lib/web/scope";
import { ActionForm } from "@/components/ui/action-form";
import { Card, CardTitle, Input, Label, Select } from "@/components/ui/primitives";
import { recordLabVisitAction } from "./actions";
import { area } from "./commun";

/** Le rapport peut être ajouté plus tard. */
export function NoterPassage({ establishmentId }: { establishmentId: string }) {
  return (
    <Card>
      <CardTitle>Noter un passage</CardTitle>
      <ActionForm
        uneFois
        action={recordLabVisitAction}
        hidden={{ establishmentId }}
        submit="Enregistrer le passage"
        reset
      >
        <div className="grid grid-cols-2 gap-2">
          <div>
            <Label htmlFor="lv-day" required>
              Date
            </Label>
            <Input id="lv-day" name="visitOn" type="date" required defaultValue={todayParis()} max={todayParis()} />
          </div>
          <div>
            <Label htmlFor="lv-res">Résultat</Label>
            <Select id="lv-res" name="result" defaultValue="en_attente">
              {LAB_RESULTS.map((r) => (
                <option key={r.code} value={r.code}>
                  {r.label}
                </option>
              ))}
            </Select>
          </div>
        </div>
        <div>
          <Label htmlFor="lv-tech">Technicien</Label>
          <Input id="lv-tech" name="technicianName" maxLength={120} />
        </div>
        <div>
          <Label htmlFor="lv-s">Prélèvements</Label>
          <textarea
            id="lv-s"
            name="samples"
            maxLength={2000}
            rows={2}
            className={area}
            placeholder="Ex. blanquette, surface plan de travail, eau"
          />
        </div>
        <div>
          <Label htmlFor="lv-doc">Rapport ou dossier du passage (photo ou PDF)</Label>
          <PhoneFileInput
            id="lv-doc"
            name="doc"
            accept="image/jpeg,image/png,image/webp,application/pdf"
            multiple
            required={false}
            hint="Facultatif, 5 Mo en tout"
          />
          <p className="mt-1 text-xs text-muted">Vous pourrez l&apos;ajouter quand le rapport arrive.</p>
        </div>
      </ActionForm>
    </Card>
  );
}
