"use server";
import { quietAction } from "@/lib/actions/quiet";
import { revalidatePath } from "next/cache";
import { ZodError } from "zod";
import { requirePage } from "@/lib/auth/session";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { ReservationError } from "@/lib/services/reservations/reservations";
import { SetupGuideError, quickSetupEstablishment, setStepSkipped } from "@/lib/services/account/setup-guide";
import type { FormState } from "@/components/ui/action-form";

const str = (f: FormData, k: string) => String(f.get(k) ?? "");
function fail(e: unknown): FormState {
  if (e instanceof ZodError)
    return { status: "error", message: [...new Set(e.issues.map((i) => i.message))].slice(0, 3).join(" · ") };
  if (e instanceof SetupGuideError || e instanceof ReservationError || e instanceof PermissionDeniedError)
    return { status: "error", message: e.message };
  console.error("[configuration]", e);
  return { status: "error", message: "Erreur technique : rien n'a été enregistré." };
}

/** Type d'établissement et horaires du midi et du soir (réglage express). */
export async function quickSetupAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage("structure.manage");
  try {
    const r = await quickSetupEstablishment(s.ctx, {
      establishmentId: str(f, "establishmentId"),
      kind: str(f, "kind") as never,
      weekdays: f.getAll("weekdays").map(String) as never,
      lunch: f.get("lunch") === "on",
      lunchFrom: str(f, "lunchFrom") || undefined,
      lunchTo: str(f, "lunchTo") || undefined,
      dinner: f.get("dinner") === "on",
      dinnerFrom: str(f, "dinnerFrom") || undefined,
      dinnerTo: str(f, "dinnerTo") || undefined,
    });
    revalidatePath("/configuration");
    revalidatePath("/reservations", "layout");
    return {
      status: "success",
      message: r.created.length
        ? `Enregistré : service${r.created.length > 1 ? "s" : ""} ${r.created.join(" et ")} créé${r.created.length > 1 ? "s" : ""}.`
        : "Type d'établissement enregistré.",
    };
  } catch (e) {
    return fail(e);
  }
}

/** « Pas concerné » sur une étape, ou retour en arrière. */
export async function skipStepAction(f: FormData) {
  return quietAction("skipStepAction", async () => {
    const s = await requirePage("structure.manage");
    await setStepSkipped(s.ctx, str(f, "key"), str(f, "skip") === "1");
    revalidatePath("/configuration");
    revalidatePath("/");
  });
}
