"use server";
import { headers } from "next/headers";
import { revalidatePath } from "next/cache";
import { ZodError } from "zod";
import { requirePage } from "@/lib/auth/session";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { MailError, disconnectMail, teamMailState, testMail } from "@/lib/services/core/mail";
import { deliverOutbox, retryFailedMails } from "@/lib/services/core/mail-envoi";
import { connectMailbox } from "@/lib/services/account/connect";
import type { FormState } from "@/components/ui/action-form";
import { pluriel } from "@/lib/format/pluriel";
import { asForm } from "@/lib/web/action-args";

async function origin() {
  const h = await headers();
  return `${h.get("x-forwarded-proto") ?? "https"}://${h.get("x-forwarded-host") ?? h.get("host")}`;
}

function fail(e: unknown, where: string): FormState {
  if (e instanceof ZodError) return { status: "error", message: e.issues.map((i) => i.message).join(" · ") };
  if (e instanceof MailError || e instanceof PermissionDeniedError) return { status: "error", message: e.message };
  console.error(`[e-mails] ${where}`, e);
  return { status: "error", message: "Erreur technique : réessayez dans un instant." };
}

export async function saveMailAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("connect.manage");
  try {
    const r = await connectMailbox(
      s.ctx,
      {
        address: String(f.get("address") ?? ""),
        senderName: String(f.get("senderName") ?? ""),
        appPassword: String(f.get("appPassword") ?? ""),
      },
      await origin(),
    );
    revalidatePath("/equipe/emails");
    return r.ok
      ? { status: "success", message: "Connexion réussie : un e-mail de test vient d'être envoyé à cette adresse." }
      : { status: "error", message: `Enregistré, mais le test a échoué : ${r.error}` };
  } catch (e) {
    return fail(e, "enregistrement");
  }
}

export async function testMailAction(_p: FormState): Promise<FormState> {
  const s = await requirePage("connect.manage");
  try {
    const r = await testMail(s.ctx);
    if (r.ok) await deliverOutbox(s.ctx.organizationId);
    revalidatePath("/equipe/emails");
    return r.ok
      ? { status: "success", message: "E-mail de test envoyé. Les e-mails en attente sont partis." }
      : { status: "error", message: r.error ?? "Échec du test." };
  } catch (e) {
    return fail(e, "test");
  }
}

export async function disconnectMailAction(_p: FormState): Promise<FormState> {
  const s = await requirePage("connect.manage");
  try {
    const lost = await disconnectMail(s.ctx);
    revalidatePath("/equipe/emails");
    // Sans boîte à lui, le restaurant envoie par la boîte ALTAIR : ne pas annoncer que plus rien ne part.
    const relay = await teamMailState(s.ctx.organizationId);
    const unsent = lost
      ? ` ${lost > 1 ? `${lost} e-mails en attente ne partiront pas` : "1 e-mail en attente ne partira pas"} : la liste est dans « Derniers e-mails ».`
      : "";
    return {
      status: "success",
      message: relay
        ? `Boîte déliée, mot de passe effacé. Les e-mails de l'équipe partent maintenant par ALTAIR${relay === "limite" ? ", dès que sa limite d'envoi du moment sera passée" : ""}.${unsent}`
        : `Boîte déliée, mot de passe effacé. Plus aucun e-mail ne part.${unsent}`,
    };
  } catch (e) {
    return fail(e, "désactivation");
  }
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Renvoie un e-mail en échec (champ `id`) ou tous ceux des 7 derniers jours (sans `id`). */
export async function retryMailAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("connect.manage");
  const id = String(f.get("id") ?? "");
  if (id && !UUID.test(id)) return { status: "error", message: "E-mail introuvable." };
  try {
    const r = await retryFailedMails(s.ctx, id || null);
    revalidatePath("/equipe/emails");
    if (r.failed && !r.sent)
      return { status: "error", message: "Nouvel essai en échec : ALTAIR réessaiera automatiquement dans 5 minutes." };
    return {
      status: "success",
      message:
        r.requeued > 1
          ? `${pluriel(r.sent, "e-mail envoyé")} sur ${r.requeued}.`
          : r.sent
            ? "E-mail envoyé."
            : "E-mail remis en file.",
    };
  } catch (e) {
    return fail(e, "renvoi");
  }
}
