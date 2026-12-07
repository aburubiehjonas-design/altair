"use server";
import { redirect } from "next/navigation";
import { requestMeta, clearSessionCookie, clearTabletOperatorCookie, readSessionToken, setTabletCookie } from "@/lib/auth/session";
import { logout } from "@/lib/services/auth";
import { TABLET_HOME, TabletError, pairTablet, type TabletMode } from "@/lib/services/tablets";
import type { FormState } from "@/components/ui/action-form";

/** Appairage : le code tapé sur la tablette. Ferme aussi le compte éventuellement ouvert sur ce navigateur. */
export async function pairAction(_p: FormState, f: FormData): Promise<FormState> {
  let paired: { token: string; mode: TabletMode };
  try {
    paired = await pairTablet(String(f.get("code") ?? ""), new Date(), undefined, (await requestMeta()).ip);
  } catch (e) {
    if (e instanceof TabletError) return { status: "error", message: e.message };
    console.error("[tablette:appairage]", e);
    return { status: "error", message: "Erreur technique : réessayez dans un instant." };
  }
  // Aucun compte de gérant ne reste ouvert sur la tablette.
  const session = await readSessionToken();
  if (session) { await logout(session); await clearSessionCookie(); }
  await clearTabletOperatorCookie();
  // Un témoin par module : un appairage HACCP ne remplace plus celui d'Achats ou de la borne sur le même téléphone (v0.253).
  await setTabletCookie(paired.token, paired.mode);
  redirect(TABLET_HOME[paired.mode]);
}
