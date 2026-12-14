"use server";
import { after } from "next/server";
import { revalidatePath } from "next/cache";
import { requirePage } from "@/lib/auth/session";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { withoutTenant } from "@/lib/db/tenant";
import { WhatsappError, connectCloud, deliverWhatsappPending, disconnectCloud, queueAnnouncement, saveContactPhone, saveMonthlyCap } from "@/lib/services/whatsapp";
import type { FormState } from "@/components/ui/action-form";

const str = (f: FormData, k: string) => String(f.get(k) ?? "");
const PATH = "/whatsapp";
function fail(e: unknown): FormState {
  if (e instanceof WhatsappError || e instanceof PermissionDeniedError) return { status: "error", message: e.message };
  console.error("[whatsapp]", e);
  return { status: "error", message: "Erreur technique : rien n'a été changé." };
}

export async function contactAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage("marketing.manage");
  let phone;
  try { phone = await saveContactPhone(s.ctx, str(f, "establishmentId"), str(f, "phone")); } catch (e) { return fail(e); }
  revalidatePath(PATH);
  return { status: "success", message: phone ? "Numéro enregistré : le bouton apparaît sur votre page de réservation." : "Bouton retiré." };
}

export async function capAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage("marketing.manage");
  try { await saveMonthlyCap(s.ctx, str(f, "establishmentId"), Number(str(f, "cap"))); } catch (e) { return fail(e); }
  revalidatePath(PATH);
  return { status: "success", message: "Plafond enregistré." };
}

export async function connectAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage("marketing.manage");
  let r;
  try { r = await connectCloud(s.ctx, str(f, "establishmentId"), { wabaId: str(f, "wabaId"), phoneNumberId: str(f, "phoneNumberId"), token: str(f, "token") }); } catch (e) { return fail(e); }
  revalidatePath(PATH);
  return { status: "success", message: `Compte relié : ${r.templates} modèle(s) validé(s) par Meta.` };
}

export async function disconnectAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage("marketing.manage");
  try { await disconnectCloud(s.ctx, str(f, "establishmentId")); } catch (e) { return fail(e); }
  revalidatePath(PATH);
  return { status: "success", message: "Compte WhatsApp déconnecté." };
}

export async function announceAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage("marketing.manage");
  let values: string[] = [];
  try { const v = JSON.parse(str(f, "values") || "[]"); values = Array.isArray(v) ? v.map(String) : []; } catch { return { status: "error", message: "Message incomplet." }; }
  let r;
  try { r = await queueAnnouncement(s.ctx, str(f, "establishmentId"), { template: str(f, "template"), language: str(f, "language"), values }); } catch (e) { return fail(e); }
  const org = s.ctx.organizationId;
  // Envoi juste après la réponse (le reste part avec le planificateur) : tâche système hors isolation de la requête (ADR-180).
  after(() => withoutTenant(async () => { await deliverWhatsappPending({ organizationId: org }); }));
  revalidatePath(PATH);
  return { status: "success", message: `${r.queued} message(s) en cours d'envoi.${r.skipped ? ` ${r.skipped} client(s) non servis : plafond du mois atteint.` : ""}` };
}
