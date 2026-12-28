/** Départ oublié (tour 125) : le salarié dit son heure, son responsable l'ajoute. */
import { ActionForm } from "@/components/ui/action-form";
import { Input, Label } from "@/components/ui/primitives";
import { mySubmit } from "@/components/team/my-space/styles";
import type { MyClockDay } from "@/lib/services/team/my-clock-days";
import { tellMissingOutAction } from "../espace-actions";

export function DireDepart({ d }: { d: MyClockDay }) {
  const id = `depart-${d.day}-${d.establishmentId}`;
  return (
    <>
      {d.toldOut && (
        <p className="text-xs text-muted">
          Vous avez indiqué {d.toldOut.replace(":", "h")}. Votre responsable doit encore l&apos;ajouter.
        </p>
      )}
      <details data-tell-out>
        <summary className="cursor-pointer py-3 text-sm font-semibold text-accent">
          {d.toldOut ? "Changer cette heure" : "Dire mon heure de départ"}
        </summary>
        <ActionForm
          action={tellMissingOutAction}
          hidden={{ day: d.day, establishmentId: d.establishmentId }}
          submit="Envoyer à mon responsable"
          className="space-y-3"
          buttonClass={mySubmit}
        >
          <div>
            <Label htmlFor={id} required>
              Heure de départ
            </Label>
            <Input id={id} name="time" type="time" required defaultValue={d.toldOut ?? ""} />
          </div>
        </ActionForm>
      </details>
    </>
  );
}
