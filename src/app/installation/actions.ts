"use server";
import { redirect } from "next/navigation";
import { z } from "zod";
import { checkSetupToken, createFirstOwner } from "@/lib/services/account/setup";
import { login } from "@/lib/services/core/auth";
import { requestMeta, setSessionCookie } from "@/lib/auth/session";
import { retenirAppareil } from "@/lib/web/retenir-appareil";
import { asForm } from "@/lib/web/action-args";

export type SetupState = { error: string | null; values: { orgName: string; email: string; displayName: string } };

const schema = z.object({
  token: z.string().min(1).max(256),
  orgName: z.string().trim().min(2, "Nom de l'organisation trop court").max(120),
  email: z.string().trim().email("Adresse e-mail incomplète ou mal écrite (ex. nom@exemple.fr).").max(200),
  displayName: z.string().trim().min(2, "Nom affiché trop court").max(120),
  password: z.string().max(256),
  confirm: z.string().max(256),
});

export async function setupAction(_prev: SetupState, form: FormData): Promise<SetupState> {
  form = asForm(form);
  const raw = Object.fromEntries(
    ["token", "orgName", "email", "displayName", "password", "confirm"].map((k) => [k, String(form.get(k) ?? "")]),
  );
  const values = { orgName: raw.orgName ?? "", email: raw.email ?? "", displayName: raw.displayName ?? "" };
  const parsed = schema.safeParse(raw);
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Saisie invalide", values };
  const d = parsed.data;
  if (!checkSetupToken(d.token)) return { error: "Lien d'installation invalide ou expiré.", values };
  if (d.password !== d.confirm) return { error: "Les mots de passe ne correspondent pas.", values };
  const meta = await requestMeta();
  const created = await createFirstOwner(
    { orgName: d.orgName, email: d.email, displayName: d.displayName, password: d.password },
    undefined,
    { ip: meta.ip },
  );
  if (!created.ok) return { error: created.message, values };
  const session = await login(d.email, d.password, meta);
  if (session.ok === true) {
    await setSessionCookie(session.token, session.expiresAt);
    await retenirAppareil(session.userId, session.token);
  }
  redirect(session.ok === true ? "/administration" : "/login");
}
