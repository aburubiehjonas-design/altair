"use server";
import { revalidatePath } from "next/cache";
import { requirePage } from "@/lib/auth/session";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { submitMyQuiz } from "@/lib/services/administratif/administratif-qcm";
import { DomainError } from "@/lib/errors";
import type { FormState } from "@/components/ui/action-form";
import { asText } from "@/lib/web/action-args";

/** Rend le QCM du salarié connecté (v0.804). */
export async function submitQuizAction(quizId: string, choices: number[]): Promise<FormState> {
  quizId = asText(quizId);
  const s = await requirePage("self.view");
  try {
    const { mark } = await submitMyQuiz(s.ctx, String(quizId), Array.isArray(choices) ? choices : []);
    revalidatePath("/mon-planning", "layout");
    return { status: "success", message: `${mark} / 20` };
  } catch (e) {
    if (e instanceof DomainError || e instanceof PermissionDeniedError) {
      // Réponses déjà reçues (réponse perdue en route), QCM remplacé depuis : la page montre la note ou le nouveau QCM,
      // au lieu de rester sur des questions qu'on ne peut plus rendre (tour 61).
      revalidatePath("/mon-planning", "layout");
      return { status: "error", message: e.message };
    }
    console.error("[mon espace qcm]", e);
    return { status: "error", message: "ALTAIR a eu un problème : vos réponses ne sont pas parties, réessayez." };
  }
}
