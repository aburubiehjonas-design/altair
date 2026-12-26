"use server";
import QRCode from "qrcode";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { readPushDeviceCookie, requirePage, requestMeta } from "@/lib/auth/session";
import {
  AccountError,
  beginTotpEnrollment,
  cancelTotpEnrollment,
  changeLogin,
  changePassword,
  confirmTotpEnrollment,
  disableTotp,
  regenerateRecoveryCodes,
} from "@/lib/services/account/account";
import { asForm } from "@/lib/web/action-args";
import { champsInchanges } from "@/lib/web/saisie-fusion";
import { deliverAfterResponse } from "@/lib/web/mail-after";

export type FormState = { status: "idle" | "success" | "error"; message: string | null };
export type EnrollState = FormState & {
  step: "start" | "scan" | "codes";
  secret?: string;
  qrSvg?: string;
  codes?: string[];
};

async function guard<T extends FormState>(fn: () => Promise<T>, fallback: T): Promise<T> {
  try {
    return await fn();
  } catch (e) {
    if (e instanceof AccountError) return { ...fallback, status: "error", message: e.message };
    console.error("[profil]", e);
    return {
      ...fallback,
      status: "error",
      message: "Erreur technique : rien n'a été modifié. Réessayez dans un instant.",
    };
  }
}

const pw = z.string().min(1, "Mot de passe actuel obligatoire").max(256);

export async function changePasswordAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage(undefined, { arret: true });
  const next = String(f.get("next") ?? "");
  if (next !== String(f.get("confirm") ?? ""))
    return { status: "error", message: "La confirmation ne correspond pas au nouveau mot de passe." };
  const cur = pw.safeParse(f.get("current"));
  if (!cur.success) return { status: "error", message: cur.error.issues[0]!.message };
  return guard(
    async () => {
      const r = await changePassword(
        s.user.id,
        { current: cur.data, next, keepSessionId: s.sessionId, keepPushId: await readPushDeviceCookie() },
        await requestMeta(),
      );
      if (r.mailOrganizationId) deliverAfterResponse(r.mailOrganizationId);
      revalidatePath("/profil");
      return {
        status: "success",
        message: "Mot de passe modifié. Vos autres appareils ont été déconnectés.",
      } as FormState;
    },
    { status: "idle", message: null },
  );
}

export async function changeLoginAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage(undefined, { arret: true });
  const cur = pw.safeParse(f.get("current"));
  if (!cur.success) return { status: "error", message: cur.error.issues[0]!.message };
  return guard(
    async () => {
      const r = await changeLogin(
        s.user.id,
        { current: cur.data, email: String(f.get("email") ?? ""), username: String(f.get("username") ?? "") },
        await requestMeta(),
        undefined,
        champsInchanges(f),
      );
      revalidatePath("/profil");
      if (r.mailOrganizationId) deliverAfterResponse(r.mailOrganizationId);
      revalidatePath("/administration");
      const what = [r.emailChanged && "e-mail", r.usernameChanged && "nom d'utilisateur"].filter(Boolean).join(" et ");
      return {
        status: "success",
        message: `Identifiant enregistré (${what}). Utilisez-le à votre prochaine connexion.${r.ficheAutreAdresse ? " Vos documents à signer partent encore à l'adresse de votre fiche salarié : demandez à votre responsable de la changer aussi." : ""}`,
      } as FormState;
    },
    { status: "idle", message: null },
  );
}

async function qr(uri: string) {
  return QRCode.toString(uri, {
    type: "svg",
    margin: 1,
    errorCorrectionLevel: "M",
    color: { dark: "#000000", light: "#ffffff" },
  });
}

export async function enrollAction(prev: EnrollState, f: FormData): Promise<EnrollState> {
  f = asForm(f);
  const s = await requirePage(undefined, { arret: true });
  const intent = String(f.get("intent") ?? "");
  const meta = await requestMeta();
  return guard(async (): Promise<EnrollState> => {
    if (intent === "begin") {
      const p = pw.safeParse(f.get("password"));
      if (!p.success) return { step: "start", status: "error", message: p.error.issues[0]!.message };
      const { secret, uri } = await beginTotpEnrollment(s.user.id, p.data);
      return { step: "scan", status: "idle", message: null, secret, qrSvg: await qr(uri) };
    }
    if (intent === "confirm") {
      // Pas de revalidation ici : la page serait redessinée et les codes de secours, affichés une seule fois, disparaîtraient.
      // L'affichage est actualisé quand l'utilisateur confirme les avoir notés (router.refresh côté client).
      const { codes, mailOrganizationId } = await confirmTotpEnrollment(s.user.id, String(f.get("code") ?? ""), meta);
      if (mailOrganizationId) deliverAfterResponse(mailOrganizationId);
      return { step: "codes", status: "success", message: "Double authentification activée.", codes };
    }
    if (intent === "cancel") {
      await cancelTotpEnrollment(s.user.id);
      return { step: "start", status: "idle", message: null };
    }
    return { ...prev, status: "error", message: "Action non reconnue : rechargez la page." };
  }, prev);
}

export type CodesState = FormState & { codes?: string[] };

export async function regenerateCodesAction(_p: CodesState, f: FormData): Promise<CodesState> {
  f = asForm(f);
  const s = await requirePage(undefined, { arret: true });
  const p = pw.safeParse(f.get("password"));
  if (!p.success) return { status: "error", message: p.error.issues[0]!.message };
  return guard(
    async () => {
      const { codes, mailOrganizationId } = await regenerateRecoveryCodes(s.user.id, p.data, await requestMeta());
      if (mailOrganizationId) deliverAfterResponse(mailOrganizationId);
      return {
        status: "success",
        message: "Nouveaux codes générés. Les anciens ne fonctionnent plus.",
        codes,
      } as CodesState;
    },
    { status: "idle", message: null },
  );
}

export async function disableMfaAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage(undefined, { arret: true });
  const p = pw.safeParse(f.get("password"));
  if (!p.success) return { status: "error", message: p.error.issues[0]!.message };
  return guard(
    async () => {
      const { mailOrganizationId } = await disableTotp(s.user.id, p.data, await requestMeta());
      if (mailOrganizationId) deliverAfterResponse(mailOrganizationId);
      revalidatePath("/", "layout");
      return { status: "success", message: "Double authentification désactivée." } as FormState;
    },
    { status: "idle", message: null },
  );
}
