"use server";
import { notFound } from "next/navigation";
import { revalidatePath } from "next/cache";
import { requestMeta, requirePage } from "@/lib/auth/session";
import { PlatformAccessError, PlatformActionError } from "@/lib/services/platform/platform";
import { answerRequest, closeWithoutAnswer } from "@/lib/services/platform/platform-feedback";
import { deliverAfterResponse } from "@/lib/web/mail-after";
import type { FormState } from "@/components/ui/action-form";
import { asForm } from "@/lib/web/action-args";
import { uneSeuleFois } from "@/lib/web/une-seule-fois";

/** Répond à un restaurant et/ou change le statut de sa demande (droit relu en base par le service). */
export async function answerRequestAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage();
  return uneSeuleFois(f, s.user.id, async () => {
    const id = String(f.get("id") ?? "");
    try {
      const r = await answerRequest(
        s.user.id,
        id,
        {
          status: String(f.get("status") ?? "") as "recue",
          seenStatus: String(f.get("seenStatus") ?? "") as "recue",
          message: String(f.get("message") ?? ""),
          seenMessage: String(f.get("seenMessage") ?? ""),
        },
        { ip: (await requestMeta()).ip },
      );
      if (r.email) deliverAfterResponse(r.organizationId);
      revalidatePath("/plateforme", "layout");
      return {
        status: "success",
        message: r.suspended
          ? "Enregistré. Le client est suspendu : il lira la réponse à sa réactivation."
          : r.notified
            ? r.relais
              ? "Enregistré : l'auteur n'a plus accès, le propriétaire du restaurant est prévenu."
              : "Enregistré : l'auteur est prévenu."
            : r.relais
              ? "Enregistré. Personne n'a pu être prévenu : l'auteur est parti, et le propriétaire a coupé ces notifications."
              : "Enregistré. L'auteur n'a pas pu être prévenu : il a coupé ces notifications.",
      };
    } catch (e) {
      if (e instanceof PlatformAccessError) notFound();
      if (e instanceof PlatformActionError) {
        // Message du restaurant arrivé entre-temps : il apparaît dans les échanges, sans perdre la réponse écrite.
        if (e.code === "conflit") revalidatePath("/plateforme/demandes", "layout");
        return { status: "error", message: e.message };
      }
      console.error("[plateforme/demandes]", e);
      return { status: "error", message: "Erreur technique : rien n'a été enregistré." };
    }
  });
}

/** Message du restaurant qui n'attend rien : retiré d'« À traiter », sans rien lui envoyer. */
export async function closeWithoutAnswerAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage();
  return uneSeuleFois(f, s.user.id, async () => {
    try {
      await closeWithoutAnswer(s.user.id, String(f.get("id") ?? ""), String(f.get("seenMessage") ?? ""), {
        ip: (await requestMeta()).ip,
      });
      revalidatePath("/plateforme", "layout");
      return { status: "success", message: "Classé : la demande n'est plus à traiter." };
    } catch (e) {
      if (e instanceof PlatformAccessError) notFound();
      if (e instanceof PlatformActionError) {
        if (e.code === "conflit") revalidatePath("/plateforme/demandes", "layout");
        return { status: "error", message: e.message };
      }
      console.error("[plateforme/demandes]", e);
      return { status: "error", message: "Erreur technique : rien n'a été enregistré." };
    }
  });
}
