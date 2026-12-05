"use server";
import { redirect } from "next/navigation";
import { requestMeta, clearSessionCookie, clearTabletOperatorCookie, currentTablet, readSessionToken, setTabletCookie, setTabletOperatorCookie, TABLET_OPERATOR_COOKIE } from "@/lib/auth/session";
import { logout } from "@/lib/services/auth";
import { TabletError, endOperator, pairTablet, startCodeOperator, startOperator } from "@/lib/services/tablets";
import { cookies } from "next/headers";
import type { FormState } from "@/components/ui/action-form";

/** Appairage : le code tapé sur la tablette. Ferme aussi le compte éventuellement ouvert sur ce navigateur. */
export async function pairAction(_p: FormState, f: FormData): Promise<FormState> {
  let token: string;
  try {
    token = (await pairTablet(String(f.get("code") ?? ""), new Date(), undefined, (await requestMeta()).ip)).token;
  } catch (e) {
    if (e instanceof TabletError) return { status: "error", message: e.message };
    console.error("[tablette:appairage]", e);
    return { status: "error", message: "Erreur technique : réessayez dans un instant." };
  }
  // Aucun compte de gérant ne reste ouvert sur la tablette.
  const session = await readSessionToken();
  if (session) { await logout(session); await clearSessionCookie(); }
  await clearTabletOperatorCookie();
  await setTabletCookie(token);
  redirect("/tablette");
}

export type OperatorResult = { ok: true } | { ok: false; message: string };

/** Tablette HACCP : le salarié s'identifie avec son code PIN. */
export async function operatorStartAction(input: { employeeId: string; pin: string }): Promise<OperatorResult> {
  const t = await currentTablet();
  if (!t) return { ok: false, message: "Cette tablette n'est plus appairée : demandez un nouveau code à votre responsable." };
  try {
    const r = await startOperator(t, String(input.employeeId), String(input.pin));
    await setTabletOperatorCookie(r.token);
    return { ok: true };
  } catch (e) {
    if (e instanceof TabletError) return { ok: false, message: e.message };
    console.error("[tablette:pin]", e);
    return { ok: false, message: "Erreur technique : réessayez dans un instant." };
  }
}

/** Tablette ou téléphone HACCP : ouverture avec le code de l'établissement (aucun salarié à choisir). */
export async function codeStartAction(input: { pin: string }): Promise<OperatorResult> {
  const t = await currentTablet();
  if (!t) return { ok: false, message: "Cet appareil n'est plus appairé : demandez un nouveau code à votre responsable." };
  try {
    const r = await startCodeOperator(t, String(input.pin));
    await setTabletOperatorCookie(r.token);
    return { ok: true };
  } catch (e) {
    if (e instanceof TabletError) return { ok: false, message: e.message };
    console.error("[tablette:code]", e);
    return { ok: false, message: "Erreur technique : réessayez dans un instant." };
  }
}

/** Fin de session du salarié (bouton « Terminer » ou inactivité). */
export async function operatorEndAction() {
  const t = await currentTablet();
  const op = (await cookies()).get(TABLET_OPERATOR_COOKIE)?.value ?? null;
  if (t) await endOperator(t.device.id, op);
  await clearTabletOperatorCookie();
  redirect("/tablette");
}
