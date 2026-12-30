/** Plan de nettoyage : ajouter un poste ou une zone. */
import { PhoneFold } from "@/components/ui/phone-fold";
import { cleaningPlan } from "@/lib/services/haccp/haccp-nettoyage-plan";
import { CLEANING_FREQUENCIES } from "@/lib/haccp/rules";
import { Card, CardTitle, Input, Label, Select } from "@/components/ui/primitives";
import { ActionForm } from "@/components/ui/action-form";
import { saveCleaningTaskAction, saveZoneAction } from "../../actions";

export function Ajouter({ active, est }: { active: Awaited<ReturnType<typeof cleaningPlan>>; est: { id: string } }) {
  return (
    <PhoneFold label="Ajouter un poste ou une zone">
      <Card>
        <CardTitle>Ajouter un poste</CardTitle>
        {!active.length ? (
          <p className="text-sm text-muted">Créez d&apos;abord une zone.</p>
        ) : (
          <ActionForm action={saveCleaningTaskAction} submit="Ajouter le poste" reset uneFois>
            <div>
              <Label htmlFor="ct-zone" required>
                Zone
              </Label>
              <Select id="ct-zone" name="zoneId">
                {active.map((z) => (
                  <option key={z.zone.id} value={z.zone.id}>
                    {z.zone.name}
                  </option>
                ))}
              </Select>
            </div>
            <div>
              <Label htmlFor="ct-name" required>
                Poste à nettoyer
              </Label>
              <Input
                id="ct-name"
                name="name"
                required
                maxLength={120}
                placeholder="Ex. Trancheuse, Plan de travail froid"
              />
            </div>
            <div>
              <Label htmlFor="ct-freq" required>
                Fréquence
              </Label>
              <Select id="ct-freq" name="frequency" defaultValue="jour">
                {CLEANING_FREQUENCIES.map((f) => (
                  <option key={f.code} value={f.code}>
                    {f.label}
                  </option>
                ))}
              </Select>
            </div>
            <div>
              <Label htmlFor="ct-method">Méthode, produit, dosage</Label>
              <Input id="ct-method" name="method" maxLength={300} placeholder="Ex. Désinfectant X, 2 %, rinçage" />
            </div>
            <div>
              <Label htmlFor="ct-due">À faire avant (facultatif)</Label>
              <Input id="ct-due" name="dueBy" type="time" />
            </div>
          </ActionForm>
        )}
      </Card>
      <Card>
        <CardTitle>Ajouter une zone</CardTitle>
        <ActionForm action={saveZoneAction} hidden={{ establishmentId: est.id }} submit="Ajouter la zone" reset uneFois>
          <div>
            <Label htmlFor="cz-name" required>
              Nom
            </Label>
            <Input id="cz-name" name="name" required maxLength={80} placeholder="Ex. Cuisine, Plonge, Cave" />
          </div>
        </ActionForm>
      </Card>
    </PhoneFold>
  );
}
