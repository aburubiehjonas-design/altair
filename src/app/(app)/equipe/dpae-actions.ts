"use server";
import { revalidatePath } from "next/cache";
import { requirePage } from "@/lib/auth/session";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { DpaeError, attachDpaeReceipt, declareDpae, dpaeTestReturns, sendDpaeTest } from "@/lib/services/dpae";
import { SpaceError } from "@/lib/services/employee-space";
import { TeamError } from "@/lib/services/team";
import type { FormState } from "@/components/ui/action-form";

const str = (f: FormData, k: string) => String(f.get(k) ?? "");
function fail(e: unknown): FormState {
  if (e instanceof DpaeError || e instanceof SpaceError || e instanceof TeamError || e instanceof PermissionDeniedError) return { status: "error", message: e.message };
  console.error("[dpae]", e);
  return { status: "error", message: "Erreur technique : rien n'a été enregistré." };
}
function refresh() {
  revalidatePath("/equipe", "layout");
  revalidatePath("/conformite", "layout");
  revalidatePath("/alertes");
}

/** « Déclarer la DPAE » : préparée depuis la fiche et le contrat, rangée dans le dossier. Rien n'est envoyé à l'URSSAF. */
export async function declareDpaeAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage("team.manage");
  let r;
  try { r = await declareDpae(s.ctx, str(f, "contractId"), { hireTime: str(f, "hireTime") || null }); } catch (e) { return fail(e); }
  refresh();
  return { status: "success", message: r.fileId ? "DPAE prête et rangée dans le dossier du salarié. Déposez-la en ligne, puis rangez l'accusé de réception ici." : "DPAE préparée." };
}

/** Accusé de réception déposé : classé dans le dossier du salarié, DPAE enregistrée sur le contrat. */
export async function attachDpaeReceiptAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage("team.manage");
  const file = f.get("file");
  if (!(file instanceof File) || !file.size) return { status: "error", message: "Choisissez l'accusé de réception (PDF ou photo)." };
  try {
    await attachDpaeReceipt(s.ctx, str(f, "contractId"), { fileName: file.name, bytes: new Uint8Array(await file.arrayBuffer()), declaredOn: str(f, "declaredOn") || null, reference: str(f, "reference") || null });
  } catch (e) { return fail(e); }
  refresh();
  return { status: "success", message: "Accusé rangé dans le dossier du salarié : DPAE enregistrée." };
}

/** v0.300 : DPAE de TEST déposée par l'API de l'URSSAF (indicateur 1) : contrôlée, jamais enregistrée comme embauche. */
export async function sendDpaeTestAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage("team.manage");
  let r;
  try { r = await sendDpaeTest(s.ctx, str(f, "contractId")); } catch (e) { return fail(e); }
  refresh();
  return r.accepted
    ? { status: "success", message: `DPAE de test reçue par l'URSSAF${r.fluxId ? ` (flux ${r.fluxId})` : ""}. Aucune embauche n'est enregistrée. Les retours arrivent dans quelques minutes.` }
    : { status: "error", message: "DPAE de test rejetée par l'URSSAF (avis de rejet) : le détail est dans les retours." };
}

/** Retours de l'URSSAF pour le dernier envoi de test (lecture seule). */
export async function dpaeTestReturnsAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage("team.view");
  let list;
  try { list = await dpaeTestReturns(s.ctx, str(f, "contractId")); } catch (e) { return fail(e); }
  if (!list.length) return { status: "success", message: "Pas encore de retour de l'URSSAF : réessayez dans quelques minutes." };
  return { status: "success", message: list.map((r) => `${r.label} : ${r.statut === "OK" ? "conforme" : r.statut === "KO" ? "anomalie" : r.statut || "en attente"}`).join(" · ") };
}
