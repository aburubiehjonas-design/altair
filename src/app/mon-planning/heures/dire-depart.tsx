/** Départ (tour 125) ou reprise après la pause (tour 135) oubliés : le salarié dit son heure, son responsable l'ajoute. */
import { ActionForm } from "@/components/ui/action-form";
import { Input, Label } from "@/components/ui/primitives";
import { mySubmit } from "@/components/team/my-space/styles";
import type { MyClockDay } from "@/lib/services/team/my-clock-days";
import { tellMissingOutAction } from "../espace-actions";

export function DireHeure({ d, kind, told }: { d: MyClockDay; kind: "out" | "break_end"; told: string | null }) {
  const id = `${kind}-${d.day}-${d.establishmentId}`;
  const what = kind === "out" ? "départ" : "reprise";
  return (
    <>
      {told && (
        <p className="text-xs text-muted">
          Vous avez indiqué {told.replace(":", "h")}. Votre responsable doit encore l&apos;ajouter.
        </p>
      )}
      <details data-tell-out={kind}>
        <summary className="cursor-pointer py-3 text-sm font-semibold text-accent">
          {told ? "Changer cette heure" : kind === "out" ? "Dire mon heure de départ" : "Dire mon heure de reprise"}
        </summary>
        <ActionForm
          action={tellMissingOutAction}
          hidden={{ day: d.day, establishmentId: d.establishmentId, kind }}
          submit="Envoyer à mon responsable"
          className="space-y-3"
          buttonClass={mySubmit}
        >
          <div>
            <Label htmlFor={id} required>
              Heure de {what}
            </Label>
            <Input id={id} name="time" type="time" required defaultValue={told ?? ""} />
          </div>
        </ActionForm>
      </details>
    </>
  );
}
