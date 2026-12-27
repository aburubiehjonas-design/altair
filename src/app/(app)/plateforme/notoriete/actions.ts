"use server";
import { notFound } from "next/navigation";
import { revalidatePath } from "next/cache";
import { requestMeta, requirePage } from "@/lib/auth/session";
import { isPlatformAdmin, PlatformAccessError, PlatformActionError } from "@/lib/services/platform/platform";
import { resetPublicSocialsCache, saveSocials, setActionDone } from "@/lib/services/platform/promotion";
import { NETWORKS, type Network } from "@/lib/platform/promotion-kit";
import type { FormState } from "@/components/ui/action-form";
import { asForm } from "@/lib/web/action-args";

/** « Faire connaître ALTAIR » : chaque action relit le droit d'administrateur ALTAIR en base. */
async function admin() {
  const s = await requirePage();
  if (!(await isPlatformAdmin(s.user.id))) notFound();
  return { userId: s.user.id, meta: { ip: (await requestMeta()).ip } };
}

function fail(e: unknown): FormState {
  if (e instanceof PlatformAccessError) notFound();
  if (e instanceof PlatformActionError) return { status: "error", message: e.message };
  console.error("[plateforme notoriété]", e);
  return { status: "error", message: "Erreur technique : rien n'a été modifié." };
}

export async function saveSocialsAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const a = await admin();
  const input: Partial<Record<Network, string>> = {};
  for (const n of NETWORKS) input[n.key] = String(f.get(n.key) ?? "").slice(0, 300);
  let shown = 0;
  try {
    shown = Object.keys((await saveSocials(a.userId, input, a.meta)).socials).length;
  } catch (e) {
    return fail(e);
  }
  resetPublicSocialsCache();
  revalidatePath("/plateforme/notoriete/reseaux");
  revalidatePath("/decouvrir", "layout");
  return {
    status: "success",
    message: shown
      ? "Comptes enregistrés : ils apparaissent en bas du site et sont annoncés à Google."
      : "Enregistré : aucun compte n'est affiché sur le site.",
  };
}

export async function setActionDoneAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const a = await admin();
  const done = f.get("done") === "1";
  try {
    await setActionDone(a.userId, String(f.get("id") ?? ""), done, a.meta);
  } catch (e) {
    return fail(e);
  }
  revalidatePath("/plateforme/notoriete", "layout");
  return { status: "success", message: done ? "Action cochée." : "Action remise à faire." };
}
