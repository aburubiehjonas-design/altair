"use server";
import { quietAction } from "@/lib/actions/quiet";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { ZodError } from "zod";
import { requirePage, requestMeta } from "@/lib/auth/session";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { FeedbackError, addComment, deleteFeedback, findSimilar, mergeFeedback, pulseDue, recordPulse, setFeedbackStatus, setTester, submitFeedback, toggleVote } from "@/lib/services/feedback";
import { deliverAfterResponse } from "@/lib/web/mail-after";
import type { FormState } from "@/components/ui/action-form";

const str = (f: FormData, k: string) => String(f.get(k) ?? "");
function toError(e: unknown): FormState {
  if (e instanceof ZodError) return { status: "error", message: [...new Set(e.issues.map((i) => i.message))].slice(0, 3).join(" · ") };
  if (e instanceof FeedbackError || e instanceof PermissionDeniedError) return { status: "error", message: e.message };
  console.error("[idees]", e);
  return { status: "error", message: "Erreur technique : rien n'a été enregistré." };
}

export async function submitFeedbackAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage("feedback.use");
  const file = f.get("screenshot");
  let id: string;
  try {
    const shot = file instanceof File && file.size > 0 ? new Uint8Array(await file.arrayBuffer()) : null;
    const meta = await requestMeta();
    id = (await submitFeedback(s.ctx, { kind: str(f, "kind") as "idee", title: str(f, "title"), body: str(f, "body"), module: str(f, "module"), pagePath: str(f, "pagePath") }, shot, { userAgent: meta.userAgent })).id;
  } catch (e) { return toError(e); }
  revalidatePath("/idees", "layout");
  redirect(`/idees/${id}?merci=1`);
}

/** Recherche des idées proches pendant la saisie (doublons possibles). */
export async function similarAction(text: string) {
  const s = await requirePage("feedback.use");
  try { return await findSimilar(s.ctx, text); } catch { return []; }
}

export async function voteAction(f: FormData) {
  return quietAction("voteAction", async () => {
    const s = await requirePage("feedback.use");
    const id = str(f, "id");
    try { await toggleVote(s.ctx, id); } catch (e) { if (!(e instanceof FeedbackError)) throw e; }
    revalidatePath("/idees", "layout");
  });
}

export async function commentAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage("feedback.use");
  try { await addComment(s.ctx, str(f, "id"), { body: str(f, "body") }); } catch (e) { return toError(e); }
  revalidatePath("/idees", "layout");
  return { status: "success", message: "Commentaire publié." };
}

export async function statusAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage("feedback.manage");
  try {
    const r = await setFeedbackStatus(s.ctx, str(f, "id"), { status: str(f, "status") as "recue", note: str(f, "note"), releaseVersion: str(f, "releaseVersion") });
    deliverAfterResponse(s.ctx.organizationId);
    revalidatePath("/", "layout");
    return { status: "success", message: r.status === "livree" ? "Marquée livrée : l'auteur et les votants sont prévenus, elle apparaît dans les Nouveautés." : "Statut mis à jour : l'auteur et les votants sont prévenus." };
  } catch (e) { return toError(e); }
}

export async function mergeAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage("feedback.manage");
  let keepId: string;
  try { keepId = (await mergeFeedback(s.ctx, str(f, "id"), Number(str(f, "keepNumber").replace(/\D/g, "")))).keepId; } catch (e) { return toError(e); }
  revalidatePath("/idees", "layout");
  redirect(`/idees/${keepId}`);
}

/** Rejoindre ou quitter les Testeurs ALTAIR. */
export async function testerAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage("feedback.use");
  const on = str(f, "on") === "1";
  try { await setTester(s.ctx, on); } catch (e) { return toError(e); }
  revalidatePath("/idees", "layout");
  return { status: "success", message: on ? "Bienvenue parmi les Testeurs ALTAIR : vous serez prévenu dès qu'une idée passe en cours." : "Vous avez quitté les Testeurs ALTAIR." };
}

/** La micro-question est-elle à poser sur cette page ? (appelée par le petit encart, jamais bloquante) */
export async function pulseDueAction(pagePath: string) {
  try {
    const s = await requirePage("feedback.use");
    return await pulseDue(s.ctx, pagePath);
  } catch { return null; }
}

export async function pulseAction(input: { pagePath: string; answer: "oui" | "non"; comment?: string | null }): Promise<FormState> {
  const s = await requirePage("feedback.use");
  try { await recordPulse(s.ctx, input); } catch (e) { return toError(e); }
  return { status: "success", message: "Merci, c'est noté." };
}

/** Suppression définitive d'une idée : la direction, l'auteur ou le super-administrateur (organisation de test) (règles dans deleteFeedback). */
export async function deleteFeedbackAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage("feedback.use");
  try { await deleteFeedback(s.ctx, str(f, "id")); } catch (e) { return toError(e); }
  // Une idée livrée apparaît aussi dans les Nouveautés.
  revalidatePath("/", "layout");
  redirect(str(f, "back") === "/idees/gestion" ? "/idees/gestion?supprimee=1" : "/idees?supprimee=1");
}
