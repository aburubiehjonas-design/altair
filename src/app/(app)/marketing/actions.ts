"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { ZodError } from "zod";
import { requirePage } from "@/lib/auth/session";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import {
  CampaignError,
  createCampaign,
  deleteCampaign,
  duplicateCampaign,
  sendCampaign,
  sendTest,
  suiteCampaign,
  updateCampaign,
  type CampaignInput,
} from "@/lib/services/marketing/marketing";
import { ResendError, resendCampaign, stopCampaign } from "@/lib/services/marketing/newsletter-renvoi";
import { departNewsletter } from "@/lib/marketing/heures-envoi";
import { todayParis } from "@/lib/web/scope";
import { deliverAfterResponse } from "@/lib/web/mail-after";
import type { FormState } from "@/components/ui/action-form";
import { pluriel } from "@/lib/format/pluriel";
import { asForm } from "@/lib/web/action-args";

const str = (f: FormData, k: string) => String(f.get(k) ?? "");
function fail(e: unknown): FormState {
  if (e instanceof ZodError)
    return { status: "error", message: [...new Set(e.issues.map((i) => i.message))].slice(0, 3).join(" · ") };
  if (e instanceof CampaignError || e instanceof ResendError || e instanceof PermissionDeniedError)
    return { status: "error", message: e.message };
  console.error("[marketing]", e);
  return {
    status: "error",
    message: "Erreur technique : rien n'a été envoyé ni enregistré. Réessayez dans un instant.",
  };
}
const input = (f: FormData): CampaignInput => ({
  establishmentId: str(f, "establishmentId"),
  title: str(f, "title"),
  segment: str(f, "segment"),
  subject: str(f, "subject"),
  body: str(f, "body"),
  smsText: str(f, "smsText"),
});

export async function createCampaignAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("marketing.manage");
  let id: string;
  try {
    id = (await createCampaign(s.ctx, input(f))).id;
  } catch (e) {
    return fail(e);
  }
  revalidatePath("/marketing");
  redirect(`/marketing/${id}`);
}

export async function updateCampaignAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("marketing.manage");
  const id = str(f, "id");
  try {
    await updateCampaign(s.ctx, id, input(f), undefined, str(f, "vue"));
  } catch (e) {
    return fail(e);
  }
  revalidatePath("/marketing", "layout");
  redirect(`/marketing/${id}`);
}

export async function duplicateCampaignAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("marketing.manage");
  let id: string;
  try {
    id = (await duplicateCampaign(s.ctx, str(f, "id"))).id;
  } catch (e) {
    return fail(e);
  }
  revalidatePath("/marketing");
  redirect(`/marketing/${id}/modifier`);
}

/** Suite d'une newsletter, pour les clients qui ne l'ont pas reçue (C04-435). */
export async function suiteCampaignAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("marketing.manage");
  let id: string;
  try {
    id = (await suiteCampaign(s.ctx, str(f, "id"), todayParis())).id;
  } catch (e) {
    return fail(e);
  }
  revalidatePath("/marketing");
  redirect(`/marketing/${id}`);
}

export async function deleteCampaignAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("marketing.manage");
  try {
    await deleteCampaign(s.ctx, str(f, "id"));
  } catch (e) {
    return fail(e);
  }
  revalidatePath("/marketing");
  redirect("/marketing");
}

export async function testCampaignAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("marketing.manage");
  const to = str(f, "to");
  try {
    await sendTest(s.ctx, str(f, "id"), to);
  } catch (e) {
    return fail(e);
  }
  deliverAfterResponse(s.ctx.organizationId);
  return { status: "success", message: `Exemplaire de test envoyé à ${to}.` };
}

export async function sendCampaignAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("marketing.manage");
  const id = str(f, "id");
  let r: Awaited<ReturnType<typeof sendCampaign>>;
  try {
    r = await sendCampaign(
      s.ctx,
      id,
      todayParis(),
      undefined,
      str(f, "vue"),
      undefined,
      Number(str(f, "premiers")) || undefined,
    );
  } catch (e) {
    return fail(e);
  }
  deliverAfterResponse(s.ctx.organizationId);
  revalidatePath("/marketing", "layout");
  const reste = r.left
    ? ` ${pluriel(r.left, "client")} à écrire demain : un brouillon est prêt pour ${r.left > 1 ? "eux" : "lui"}.`
    : "";
  return {
    status: "success",
    message: r.heldUntil
      ? `Campagne prête pour ${pluriel(r.recipients, "client")}. Elle part à 9 h, pour ne réveiller personne.${reste}`
      : `Campagne envoyée à ${pluriel(r.recipients, "client")}. Les e-mails partent par lots de 50.${reste}`,
  };
}

/** Arrête une campagne encore en file (C04-428). */
export async function stopCampaignAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("marketing.manage");
  let r: Awaited<ReturnType<typeof stopCampaign>>;
  try {
    r = await stopCampaign(s.ctx, str(f, "id"));
  } catch (e) {
    return fail(e);
  }
  revalidatePath("/marketing", "layout");
  return {
    status: "success",
    message: r.draft
      ? "Envoi arrêté : aucun client n'a reçu cette newsletter. Elle est de nouveau en brouillon."
      : `Envoi arrêté : ${pluriel(r.stopped, "client")} ne ${r.stopped > 1 ? "recevront" : "recevra"} pas cette newsletter.${r.leaving ? ` ${pluriel(r.leaving, "e-mail")} ${r.leaving > 1 ? "partaient" : "partait"} déjà.` : ""}`,
  };
}

/** Remet en file les e-mails d'une campagne qui ne sont pas partis (C04-276). */
export async function resendCampaignAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("marketing.manage");
  let r: Awaited<ReturnType<typeof resendCampaign>>;
  const heldUntil = departNewsletter(new Date());
  try {
    r = await resendCampaign(s.ctx, str(f, "id"));
  } catch (e) {
    return fail(e);
  }
  deliverAfterResponse(s.ctx.organizationId);
  revalidatePath("/marketing", "layout");
  return {
    status: "success",
    message: `${pluriel(r.requeued, "e-mail remis", "e-mails remis")} en file. ${heldUntil ? "Départ à 9 h." : "Départ par lots de 50."}${r.left ? ` Limite de Gmail atteinte pour aujourd'hui : renvoyez ${r.left > 1 ? `les ${r.left} autres` : "le dernier"} demain.` : ""}`,
  };
}
