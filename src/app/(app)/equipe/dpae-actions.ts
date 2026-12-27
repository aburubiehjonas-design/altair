"use server";
import { revalidatePath } from "next/cache";
import { requirePage } from "@/lib/auth/session";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { DpaeError, sendDpae } from "@/lib/services/team/dpae";
import { SpaceError } from "@/lib/services/team/employee-commun";
import { TeamError } from "@/lib/services/team/team-commun";
import type { FormState } from "@/components/ui/action-form";
import { asForm } from "@/lib/web/action-args";

const str = (f: FormData, k: string) => String(f.get(k) ?? "");
function fail(e: unknown): FormState {
  if (e instanceof DpaeError || e instanceof SpaceError || e instanceof TeamError || e instanceof PermissionDeniedError)
    return { status: "error", message: e.message };
  console.error("[dpae]", e);
  return { status: "error", message: "Erreur technique : rien n'a été enregistré. Réessayez dans un instant." };
}
function refresh() {
  revalidatePath("/equipe", "layout");
  revalidatePath("/conformite", "layout");
  revalidatePath("/alertes");
}

/** v0.338 : « Envoyer la DPAE » à l'URSSAF par l'API ; la DPAE et son accusé se rangent seuls dans le dossier du salarié. */
export async function sendDpaeAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("team.manage");
  let r;
  try {
    r = await sendDpae(s.ctx, str(f, "contractId"), { hireTime: str(f, "hireTime") || null });
  } catch (e) {
    return fail(e);
  }
  refresh();
  if (!r.accepted)
    return {
      status: "error",
      message: "L'URSSAF a rejeté le fichier (avis de rejet) : rien n'est enregistré. Vérifiez la fiche et réessayez.",
    };
  if (r.refused)
    return {
      status: "error",
      message: `L'URSSAF a refusé cette DPAE${r.test ? " d'essai" : ""} : l'embauche n'est pas déclarée. Le motif est sur le contrat, corrigez puis renvoyez.`,
    };
  const essai = r.test
    ? "DPAE d'ESSAI reçue par l'URSSAF (aucune embauche enregistrée). "
    : "DPAE envoyée à l'URSSAF et rangée dans le dossier du salarié. ";
  return {
    status: "success",
    message:
      essai +
      (r.test
        ? r.registered
          ? "Contrôle de l'URSSAF : conforme."
          : "Le résultat du contrôle s'affichera sur le contrat dans quelques minutes."
        : r.registered
          ? "Accusé de réception reçu et rangé."
          : "L'accusé de réception se rangera seul dans le dossier dès que l'URSSAF le remet (quelques minutes)."),
  };
}
