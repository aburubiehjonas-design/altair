"use client";
import { ActionForm } from "@/components/ui/action-form";
import { Card, CardTitle, Label, Select } from "@/components/ui/primitives";
import type { ChangementSociete } from "@/lib/services/account/changement-societe";
import { changerDeSocieteAction } from "../../actions";

/** Restaurant rangé dans la mauvaise société (C07-298). */
export function Societe({
  establishmentId,
  name,
  actuelle,
  choix,
}: {
  establishmentId: string;
  name: string;
  actuelle: string;
  choix: ChangementSociete;
}) {
  return (
    <Card data-changer-societe>
      <CardTitle hint={`« ${name} » est dans ${actuelle}.`}>Changer de société</CardTitle>
      {choix.empeche.length ? (
        <p className="text-sm text-muted">
          Impossible ici : {choix.empeche.join(", ")}. Tout cela dépend de {actuelle}. Vente ou reprise : ajoutez le
          restaurant dans l&apos;autre société, puis transférez les salariés depuis leur fiche.
        </p>
      ) : (
        <ActionForm
          action={changerDeSocieteAction}
          submit="Changer de société"
          large
          confirm={`« ${name} » et tout son historique passent dans la société choisie. À faire seulement s'il était rangé dans la mauvaise société.`}
        >
          <input type="hidden" name="establishmentId" value={establishmentId} />
          <Label htmlFor="nouvelle-societe">Nouvelle société</Label>
          <Select id="nouvelle-societe" name="companyId" defaultValue="" required>
            <option value="" disabled>
              Choisir…
            </option>
            {choix.autres.map((c) => (
              <option key={c.id} value={c.id}>
                {c.legalName}
              </option>
            ))}
          </Select>
        </ActionForm>
      )}
    </Card>
  );
}
