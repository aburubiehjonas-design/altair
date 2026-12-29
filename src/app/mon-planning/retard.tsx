/** Mon planning : prévenir d'un retard en touchant son heure d'arrivée (tour 219). */
import { ActionForm } from "@/components/ui/action-form";
import { mySubmit } from "@/components/team/my-space/styles";
import type { AccessContext } from "@/lib/auth/permissions";
import { logged } from "@/lib/fallback";
import { myLateOffer } from "@/lib/services/team/annonce-retard";
import { tellLateAction } from "./espace-actions";

const hm = (t: string) => t.replace(":", "\u00a0h\u00a0");

export async function EnRetard({ ctx }: { ctx: AccessContext }) {
  const late = await myLateOffer(ctx).catch(logged("mon-planning", null));
  if (!late) return null;
  return (
    <div className="mb-3 rounded-2xl border border-border bg-surface px-4 text-sm shadow-xs" data-retard>
      {late.told && (
        <p className="pt-2.5 font-semibold text-fg" data-retard-dit>
          Vous avez annoncé votre arrivée vers {hm(late.told)}
        </p>
      )}
      <details>
        <summary className="cursor-pointer py-3 font-semibold text-accent">
          {late.told ? "Changer cette heure" : "En retard ? Prévenir mon responsable"}
        </summary>
        <ActionForm
          action={tellLateAction}
          hidden={{ shiftId: late.shiftId }}
          submit="Prévenir mon responsable"
          className="space-y-3 pb-3"
          buttonClass={mySubmit}
        >
          <fieldset>
            <legend className="mb-2 text-xs text-muted">
              Votre service commence à {hm(late.start)}. Vous arriverez vers :
            </legend>
            <div className="flex flex-wrap gap-2">
              {late.options.map((t, i) => (
                <label key={t} className="relative cursor-pointer">
                  <input
                    type="radio"
                    name="time"
                    value={t}
                    required
                    defaultChecked={late.told && late.options.includes(late.told) ? t === late.told : i === 0}
                    className="peer sr-only"
                  />
                  <span className="grid min-h-11 place-items-center rounded-xl border border-border px-3 font-semibold text-fg peer-checked:border-accent peer-checked:bg-accent-soft peer-checked:text-accent peer-focus-visible:ring-2 peer-focus-visible:ring-accent">
                    {hm(t)}
                  </span>
                </label>
              ))}
            </div>
          </fieldset>
        </ActionForm>
      </details>
    </div>
  );
}
