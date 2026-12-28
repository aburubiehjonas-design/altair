"use server";
import { aLieu } from "@/lib/format/lieu";
import { revalidatePath } from "next/cache";
import { requirePage } from "@/lib/auth/session";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { TeamError } from "@/lib/services/team/team-commun";
import { transferEmployee, transferTargets } from "@/lib/services/team/employee-transfer";
import type { FormState } from "@/components/ui/action-form";
import { pluriel } from "@/lib/format/pluriel";
import { deliverAfterResponse } from "@/lib/web/mail-after";
import { asForm } from "@/lib/web/action-args";

const str = (f: FormData, k: string) => String(f.get(k) ?? "");

/** Transfert d'un salarié vers un autre établissement du même groupe (v0.343). */
export async function transferEmployeeAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("team.manage");
  const id = str(f, "employeeId");
  try {
    const target = str(f, "targetEstablishmentId");
    const name = (await transferTargets(s.ctx, id)).find((t) => t.id === target);
    const r = await transferEmployee(s.ctx, id, { targetEstablishmentId: target, date: str(f, "date") });
    for (const org of new Set([s.ctx.organizationId, name?.organizationId ?? s.ctx.organizationId]))
      deliverAfterResponse(org);
    revalidatePath("/equipe", "layout");
    revalidatePath("/planning", "layout");
    if (r.mode === "meme_compte")
      return {
        status: "success",
        message: `Salarié transféré ${aLieu(name?.name ?? "l'établissement choisi")}.${r.futureShifts ? ` ${pluriel(r.futureShifts, "shift déjà posé", "shifts déjà posés")} dans l'ancien établissement à partir de cette date : à déplacer ou supprimer au planning.` : ""}${r.access === "a_verifier" ? " Son accès à ALTAIR reste limité à l'ancien établissement : à changer dans Réglages › Équipe et accès." : ""}`,
      };
    return {
      status: "success",
      message: `Fiche et contrat recopiés chez ${name?.organizationName ?? "le nouvel employeur"} (${name?.name ?? ""}) à partir du ${str(f, "date").split("-").reverse().join("/")}. Le contrat ici se termine la veille (mutation dans le groupe). La DPAE est à faire par le nouvel employeur.${r.sensitiveCopied ? "" : " NIR, IBAN et titre de séjour n'ont pas été recopiés (droit « données sensibles » requis des deux côtés)."} Changez de restaurant sous le logo pour ouvrir la nouvelle fiche.`,
    };
  } catch (e) {
    if (e instanceof TeamError || e instanceof PermissionDeniedError) return { status: "error", message: e.message };
    console.error("[équipe, transfert]", e);
    return { status: "error", message: "Erreur technique : rien n'a été modifié. Réessayez dans un instant." };
  }
}
