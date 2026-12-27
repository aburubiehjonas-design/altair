/** Plan de nettoyage : modifier un poste, renommer une zone. */
import { OpenedSince } from "@/components/ui/opened-since";
import Link from "next/link";
import { cleaningPlan } from "@/lib/services/haccp/haccp-nettoyage-plan";
import { CLEANING_FREQUENCIES } from "@/lib/haccp/rules";
import { Card, CardTitle, Input, Label, Select } from "@/components/ui/primitives";
import { ActionForm } from "@/components/ui/action-form";
import { editCleaningAction } from "../../actions";

type Plan = Awaited<ReturnType<typeof cleaningPlan>>;

export function ModifierPoste({
  editTask,
  active,
  base,
  est,
}: {
  editTask: Plan[number]["tasks"][number];
  active: Plan;
  base: string;
  est: { id: string };
}) {
  return (
    <Card>
      <CardTitle
        action={
          <Link href={base} className="text-xs text-muted hover:text-fg">
            Annuler
          </Link>
        }
      >
        Modifier « {editTask.name} »
      </CardTitle>
      <ActionForm
        key={editTask.id}
        action={editCleaningAction}
        hidden={{ kind: "task", id: editTask.id, establishmentId: est.id }}
        submit="Enregistrer"
      >
        <OpenedSince />
        <div>
          <Label htmlFor="et-zone" required>
            Zone
          </Label>
          <Select id="et-zone" name="zoneId" defaultValue={editTask.zoneId}>
            {active.map((z) => (
              <option key={z.zone.id} value={z.zone.id}>
                {z.zone.name}
              </option>
            ))}
          </Select>
        </div>
        <div>
          <Label htmlFor="et-name" required>
            Poste à nettoyer
          </Label>
          <Input id="et-name" name="name" required maxLength={120} defaultValue={editTask.name} />
        </div>
        <div>
          <Label htmlFor="et-freq" required>
            Fréquence
          </Label>
          <Select id="et-freq" name="frequency" defaultValue={editTask.frequency}>
            {CLEANING_FREQUENCIES.map((f) => (
              <option key={f.code} value={f.code}>
                {f.label}
              </option>
            ))}
          </Select>
        </div>
        <div>
          <Label htmlFor="et-method">Méthode, produit, dosage</Label>
          <Input id="et-method" name="method" maxLength={300} defaultValue={editTask.method ?? ""} />
        </div>
        <div>
          <Label htmlFor="et-due">À faire avant (facultatif)</Label>
          <Input id="et-due" name="dueBy" type="time" defaultValue={editTask.dueBy ?? ""} />
        </div>
      </ActionForm>
    </Card>
  );
}

export function RenommerZone({
  editZone,
  base,
  est,
}: {
  editZone: Plan[number]["zone"];
  base: string;
  est: { id: string };
}) {
  return (
    <Card>
      <CardTitle
        action={
          <Link href={base} className="text-xs text-muted hover:text-fg">
            Annuler
          </Link>
        }
      >
        Renommer la zone
      </CardTitle>
      <ActionForm
        key={editZone.id}
        action={editCleaningAction}
        hidden={{ kind: "zone", id: editZone.id, establishmentId: est.id }}
        submit="Enregistrer"
      >
        <OpenedSince />
        <div>
          <Label htmlFor="ez-name" required>
            Nom
          </Label>
          <Input id="ez-name" name="name" required maxLength={80} defaultValue={editZone.name} />
        </div>
      </ActionForm>
    </Card>
  );
}
