/** Réglages de paie : nouvelle version des paramètres. */
import { ActionForm } from "@/components/ui/action-form";
import { Card, CardTitle, Input, Label } from "@/components/ui/primitives";
import { savePayrollParametersAction } from "@/app/(app)/finance/masse-salariale/actions";
import { PhoneFold } from "@/components/ui/phone-fold";

export function NouvelleVersion({ est, monthStart }: { est: { id: string }; monthStart: string }) {
  return (
    <PhoneFold label="Changer les paramètres de paie" className="max-sm:mt-6">
      <Card className="mt-6" data-section="payroll-form">
        <CardTitle hint="Taux fourni par votre expert-comptable ou votre cabinet de paie. ALTAIR ne propose aucun taux par défaut. La même date d'effet remplace la version existante.">
          Nouvelle version
        </CardTitle>
        <ActionForm
          action={savePayrollParametersAction}
          hidden={{ establishmentId: est.id }}
          submit="Enregistrer"
          className="space-y-3"
        >
          <div className="grid items-end gap-3 sm:grid-cols-2">
            <div>
              <Label htmlFor="ms-from" required>
                À partir du
              </Label>
              <Input id="ms-from" name="effectiveFrom" type="date" required defaultValue={monthStart} />
            </div>
            <div>
              <Label htmlFor="ms-coef">Charges patronales (% du brut)</Label>
              <Input
                id="ms-coef"
                name="employerChargePct"
                inputMode="decimal"
                placeholder="vide : version précédente"
              />
            </div>
            <div>
              <Label htmlFor="ms-seuil">Seuil d&apos;alerte (% du CA HT)</Label>
              <Input
                id="ms-seuil"
                name="laborAlertPct"
                inputMode="decimal"
                placeholder="vide : version précédente, sinon budget"
              />
            </div>
            <div>
              <Label htmlFor="ms-prod">Productivité minimale (€ HT / heure)</Label>
              <Input
                id="ms-prod"
                name="minProductivityHt"
                inputMode="decimal"
                placeholder="ex. 60 ; vide : version précédente"
              />
            </div>
          </div>
          <div className="grid items-end gap-3 sm:grid-cols-2">
            <div>
              <Label htmlFor="ms-meal">Valeur d&apos;un repas (avantage en nature, €)</Label>
              <Input id="ms-meal" name="mealValue" inputMode="decimal" placeholder="à valider par l'expert-comptable" />
            </div>
          </div>
          <div>
            <Label htmlFor="ms-note">Origine du taux</Label>
            <Input
              id="ms-note"
              name="sourceNote"
              maxLength={300}
              placeholder="ex. taux transmis par le cabinet le 12/11/2026"
            />
          </div>
          <p className="text-xs text-muted">
            Le coefficient est affiché partout avec la mention « à valider par l&apos;expert-comptable ». Un champ
            laissé vide reprend la valeur de la version précédente (même date d&apos;effet : la valeur déjà saisie est
            gardée ; pour l&apos;effacer, supprimez la version). Sans seuil ni objectif coût du personnel au budget du
            mois, aucune alerte n&apos;est émise.
          </p>
        </ActionForm>
      </Card>
    </PhoneFold>
  );
}
