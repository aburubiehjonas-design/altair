"use server";
import { ZodError } from "zod";
import { currentSession, requestMeta } from "@/lib/auth/session";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { SignatureError } from "@/lib/services/team/signatures-commun";
import {
  refuseSignature,
  sendSignatureCode,
  signDocument,
  signatureView,
  type Locator,
} from "@/lib/services/team/signatures-signataire";
import { DIT_LE } from "@/lib/notify/prevenu";
import { deliverAfterResponse } from "@/lib/web/mail-after";
import { asForm } from "@/lib/web/action-args";
import { estRefus } from "@/lib/errors";

/** Le signataire est désigné par le jeton reçu par e-mail, ou par l'identifiant de la demande s'il est connecté à son espace. */
export type ClientLocator = { token: string } | { id: string };
export type SignState = { status: "idle" | "success" | "error"; message: string | null };

async function toLocator(l: ClientLocator): Promise<Locator> {
  // Envoi fabriqué (texte, nombre, null) : lien invalide, pas une erreur du serveur (v0.883).
  if (typeof l !== "object" || l === null) throw new SignatureError("Lien invalide.");
  if ("token" in l) {
    if (typeof l.token !== "string" || !l.token || l.token.length > 256) throw new SignatureError("Lien invalide.");
    return { token: l.token };
  }
  const s = await currentSession();
  if (!s?.ctx) throw new SignatureError("Session expirée : reconnectez-vous.");
  return { ctx: s.ctx, id: String(l.id) };
}

const message = (e: unknown, where: string) => {
  if (e instanceof SignatureError || e instanceof PermissionDeniedError) return e.message;
  if (e instanceof ZodError) return e.issues.map((i) => i.message).join(" · ");
  console.error(`[signer] ${where}`, e);
  return "Erreur technique : réessayez dans un instant.";
};

export async function signatureInfoAction(l: ClientLocator) {
  try {
    return await signatureView(await toLocator(l), await requestMeta());
  } catch (e) {
    // Panne : la page propose de réessayer. « Ce lien n'est plus valable » faisait redemander un lien encore bon (C12-089).
    if (!estRefus(e)) throw e;
    return null;
  }
}

export async function sendCodeAction(l: ClientLocator): Promise<SignState> {
  try {
    const r = await sendSignatureCode(await toLocator(l), await requestMeta());
    deliverAfterResponse(r.organizationId);
    return { status: "success", message: `Code envoyé à ${r.email}. Il est valable 15 minutes.` };
  } catch (e) {
    return { status: "error", message: message(e, "code") };
  }
}

export async function signAction(l: ClientLocator, _p: SignState, f: FormData): Promise<SignState> {
  f = asForm(f);
  try {
    const r = await signDocument(
      await toLocator(l),
      {
        code: String(f.get("code") ?? ""),
        typedName: String(f.get("typedName") ?? ""),
        consent: f.get("consent") === "on",
        drawing: String(f.get("drawing") ?? "") || null,
      },
      await requestMeta(),
    );
    deliverAfterResponse(r.organizationId);
    return {
      status: "success",
      message: r.emailed
        ? "Document signé. Votre exemplaire vous est envoyé par e-mail."
        : "Document signé. Téléchargez votre exemplaire ci-dessous.",
    };
  } catch (e) {
    return { status: "error", message: message(e, "signature") };
  }
}

export async function refuseAction(l: ClientLocator, _p: SignState, f: FormData): Promise<SignState> {
  f = asForm(f);
  try {
    const r = await refuseSignature(await toLocator(l), String(f.get("note") ?? ""), await requestMeta());
    deliverAfterResponse(r.organizationId);
    return {
      status: "success",
      message: r.told ? "Refus enregistré : votre responsable est prévenu." : `Refus enregistré. ${DIT_LE}`,
    };
  } catch (e) {
    return { status: "error", message: message(e, "refus") };
  }
}
