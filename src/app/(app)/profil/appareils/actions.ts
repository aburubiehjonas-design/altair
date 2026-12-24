"use server";
import { revalidatePath } from "next/cache";
import { readPushDeviceCookie, requirePage, requestMeta } from "@/lib/auth/session";
import { AccountError } from "@/lib/services/account/account";
import { disconnectDevices, forgetDevice } from "@/lib/services/account/connected-devices";
import type { FormState } from "@/components/ui/action-form";
import { pluriel } from "@/lib/format/pluriel";
import { asForm } from "@/lib/web/action-args";

function fail(e: unknown): FormState {
  if (e instanceof AccountError) return { status: "error", message: e.message };
  console.error("[appareils connectés]", e);
  return { status: "error", message: "Erreur technique : rien n'a été modifié. Réessayez dans un instant." };
}

/** Déconnecte un appareil (champ `ref`), ou tous les autres quand le formulaire porte `tous`. */
export async function disconnectDevicesAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage();
  const all = f.get("tous") === "1";
  const ref = String(f.get("ref") ?? "");
  if (!all && !/^[0-9a-f]{64}$/.test(ref)) return { status: "error", message: "Appareil introuvable." };
  try {
    const n = await disconnectDevices(s.user.id, s.sessionId, all ? null : ref, await requestMeta(), undefined, {
      endpoint: String(f.get("endpoint") ?? "") || null,
      id: await readPushDeviceCookie(),
    });
    revalidatePath("/profil", "layout");
    revalidatePath("/mon-planning/compte", "layout");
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
    const ok = await forgetDevice(s.user.id, String(f.get("id") ?? ""), await requestMeta());
    revalidatePath("/profil", "layout");
    revalidatePath("/mon-planning/compte", "layout");
    return ok
      ? { status: "success", message: "Appareil oublié." }
      : { status: "error", message: "Appareil introuvable ou encore connecté." };
  } catch (e) {
    return fail(e);
  }
}
