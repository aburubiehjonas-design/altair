"use server";
import { revalidatePath } from "next/cache";
import { requirePage, requestMeta } from "@/lib/auth/session";
import { disconnectAdminDevices, forgetAdminDevice } from "@/lib/services/platform/admin-devices";
import { PlatformAccessError } from "@/lib/services/platform/platform";
import type { FormState } from "@/components/ui/action-form";
import { pluriel } from "@/lib/format/pluriel";
import { asForm } from "@/lib/web/action-args";

function fail(e: unknown): FormState {
  if (e instanceof PlatformAccessError) return { status: "error", message: "Réservé à l'administrateur ALTAIR." };
  console.error("[appareils connectés]", e);
  return { status: "error", message: "Erreur technique : rien n'a été modifié." };
}

/** Déconnecte un appareil (champ `ref`), ou tous les autres quand le formulaire porte `tous`. */
export async function disconnectDevicesAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage();
  const all = f.get("tous") === "1";
  const ref = String(f.get("ref") ?? "");
  if (!all && !/^[0-9a-f]{64}$/.test(ref)) return { status: "error", message: "Appareil introuvable." };
  try {
    const n = await disconnectAdminDevices(s.user.id, s.sessionId, all ? null : ref, await requestMeta());
    revalidatePath("/profil", "layout");
    return n
      ? { status: "success", message: n > 1 ? `${pluriel(n, "appareil")} déconnectés.` : "Appareil déconnecté." }
      : { status: "success", message: "Cet appareil était déjà déconnecté." };
  } catch (e) {
    return fail(e);
  }
}

export async function forgetDeviceAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage();
  try {
    const ok = await forgetAdminDevice(s.user.id, String(f.get("id") ?? ""), await requestMeta());
    revalidatePath("/profil", "layout");
    return ok
      ? { status: "success", message: "Appareil oublié." }
      : { status: "error", message: "Appareil introuvable ou encore connecté." };
  } catch (e) {
    return fail(e);
  }
}
