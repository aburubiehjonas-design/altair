import { Check } from "lucide-react";
import { ActionForm } from "@/components/ui/action-form";
import { buttonClass } from "@/components/ui/primitives";
import { EQUIPMENT_KINDS } from "@/lib/haccp/rules";
import { STARTER_EQUIPMENT } from "@/lib/haccp/starter";
import { addStarterEquipmentAction } from "../actions";

const range = (min: string | null, max: string | null) =>
  min !== null && max !== null
    ? `${min} à ${max} °C`
    : max !== null
      ? `≤ ${max} °C`
      : min !== null
        ? `≥ ${min} °C`
        : "";

/**
 * Compte neuf (audit « nouveau membre autonome », 21/12/2026) : les équipements courants d'un restaurant, cochés et ajoutés
 * en un clic au lieu d'un formulaire par frigo. Chacun se renomme ou se règle ensuite dans la liste.
 */
export function StarterEquipment({ establishmentId }: { establishmentId: string }) {
  return (
    <div data-starter-equipment className="rounded-2xl border border-accent/30 bg-accent-soft/40 p-4">
      <p className="text-body font-semibold">En un clic</p>
      <p className="mt-0.5 text-meta text-muted">
        Cochez ce que vous avez&nbsp;: chaque équipement est ajouté avec sa plage de repère et 2 relevés par jour.
      </p>
      <ActionForm
        uneFois
        action={addStarterEquipmentAction}
        submit="Ajouter les équipements cochés"
        buttonClass={buttonClass("primary") + " mt-1"}
        hidden={{ establishmentId }}
      >
        <div className="mt-3 grid gap-2 sm:grid-cols-2">
          {STARTER_EQUIPMENT.map((x) => {
            const k = EQUIPMENT_KINDS.find((e) => e.code === x.kind)!;
            return (
              <label
                key={x.code}
                className="flex min-h-12 cursor-pointer items-center gap-3 rounded-xl border border-border bg-surface px-3 py-2 has-[:checked]:border-accent has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-accent"
              >
                <input
                  type="checkbox"
                  name="preset"
                  value={x.code}
                  defaultChecked={x.checked}
                  className="peer sr-only"
                />
                <span
                  aria-hidden
                  className="grid h-5 w-5 shrink-0 place-items-center rounded border-2 border-border text-white peer-checked:border-accent peer-checked:bg-accent"
                >
                  <Check className="h-3 w-3" strokeWidth={3} />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block text-sm font-semibold">{x.name}</span>
                  <span className="block text-xs text-muted">{range(k.min, k.max)}</span>
                </span>
              </label>
            );
          })}
        </div>
      </ActionForm>
    </div>
  );
}
