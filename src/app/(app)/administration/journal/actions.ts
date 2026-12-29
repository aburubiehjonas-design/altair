"use server";
import { revalidatePath } from "next/cache";
import { ZodError } from "zod";
import { requirePage } from "@/lib/auth/session";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { DomainError } from "@/lib/errors";
import { asText } from "@/lib/web/action-args";
import { remettreAncienneValeur } from "@/lib/services/compliance/journal-retour";

export type RetourState = { status: "success" | "error"; message: string };

/** « Remettre l'ancienne valeur » d'une ligne du journal (C07-277). */
export async function remettreAction(id: string): Promise<RetourState> {
  id = asText(id);
  const { ctx } = await requirePage("audit.view");
  try {
    const message = await remettreAncienneValeur(ctx, id);
    revalidatePath("/", "layout");
    return { status: "success", message };
  } catch (e) {
    if (e instanceof ZodError)
      return { status: "error", message: `Rien n'a été remis : ${e.issues.map((i) => i.message).join(" · ")}` };
    if (e instanceof DomainError || e instanceof PermissionDeniedError) return { status: "error", message: e.message };
    console.error("[journal, retour]", e);
    return { status: "error", message: "Erreur technique : rien n'a été remis. Réessayez dans un instant." };
  }
}
