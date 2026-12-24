"use server";
import { revalidatePath } from "next/cache";
import { ZodError } from "zod";
import { requirePage } from "@/lib/auth/session";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { DomainError } from "@/lib/errors";
import { saveEquipment, type EquipmentInput } from "@/lib/services/haccp/haccp";
import type { FormState } from "@/components/ui/action-form";
import { asForm } from "@/lib/web/action-args";
import { uneSeuleFois } from "@/lib/web/une-seule-fois";

const str = (f: FormData, k: string) => String(f.get(k) ?? "");

/** Équipement sans relevé de température (hotte, four, lave-vaisselle…), le même que dans HACCP › Équipements. */
export async function addEquipmentAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("haccp.manage");
  return uneSeuleFois(f, s.ctx.userId, async () => {
    try {
      await saveEquipment(s.ctx, null, {
        establishmentId: str(f, "establishmentId"),
        name: str(f, "name"),
        kind: str(f, "kind") as EquipmentInput["kind"],
        location: str(f, "location"),
        tempTracked: false,
      });
    } catch (e) {
      if (e instanceof ZodError) return { status: "error", message: e.issues[0]?.message ?? "Saisie invalide." };
      if (e instanceof DomainError || e instanceof PermissionDeniedError)
        return { status: "error", message: e.message };
      console.error("[équipement]", e);
      return { status: "error", message: "Erreur technique : rien n'a été enregistré." };
    }
    revalidatePath("/administratif", "layout");
    return { status: "success", message: "Équipement ajouté." };
  });
}
