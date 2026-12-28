"use server";
import { redirect } from "next/navigation";
import { readPushDeviceCookie, requestMeta } from "@/lib/auth/session";
import { MotDePasseDejaBon, ResetError, completePasswordReset, resetInfo } from "@/lib/services/account/password-reset";
import { deliverAfterResponse } from "@/lib/web/mail-after";
import { reconnaitreSiReseauBloque } from "@/lib/web/retenir-appareil";
import { asForm, asText } from "@/lib/web/action-args";

export type ResetState = { error: string | null };

export async function resetInfoAction(token: string) {
  token = asText(token);
  if (!token || token.length > 256) return null;
  return resetInfo(token);
}

export async function resetAction(_p: ResetState, f: FormData): Promise<ResetState> {
  f = asForm(f);
  const token = String(f.get("token") ?? ""),
    password = String(f.get("password") ?? ""),
    confirm = String(f.get("confirm") ?? "");
  if (!token || token.length > 256) return { error: "Ce lien ne fonctionne pas : demandez-en un nouveau." };
  if (password !== confirm) return { error: "Les mots de passe ne correspondent pas." };
  try {
    const r = await completePasswordReset(
      token,
      password,
      await requestMeta(),
      undefined,
      await readPushDeviceCookie(),
    );
    if (r.mailOrganizationId) deliverAfterResponse(r.mailOrganizationId);
    await reconnaitreSiReseauBloque(r.userId);
  } catch (e) {
    if (e instanceof MotDePasseDejaBon) await reconnaitreSiReseauBloque(e.userId);
    if (e instanceof ResetError) return { error: e.message };
    console.error("[réinitialisation]", e);
    return { error: "Erreur technique : réessayez dans un instant." };
  }
  redirect("/login?nouveau=1");
}
