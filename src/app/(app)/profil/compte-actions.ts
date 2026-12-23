"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import {
  clearSessionCookie,
  readPushDeviceCookie,
  requestMeta,
  requirePage,
  takePushDeviceCookie,
} from "@/lib/auth/session";
import { AccountError } from "@/lib/services/account/account";
import { deleteMyAccount, disconnectOtherDevices, renameAccount } from "@/lib/services/account/my-account";
import type { FormState } from "@/components/ui/action-form";
import { asForm } from "@/lib/web/action-args";
import { deliverAfterResponse } from "@/lib/web/mail-after";
import { pluriel } from "@/lib/format/pluriel";

/** Actions de Mon compte ouvertes à tous les comptes, salariés compris (audit 360° du 23/12/2026). */
function refused(e: unknown): FormState {
  if (e instanceof AccountError) return { status: "error", message: e.message };
  console.error("[mon-compte]", e);
  return { status: "error", message: "Erreur technique : rien n'a été modifié." };
}

export async function renameAccountAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage();
  try {
    await renameAccount(s.user.id, { name: String(f.get("name") ?? "") }, await requestMeta());
  } catch (e) {
    return refused(e);
  }
  revalidatePath("/", "layout");
  return { status: "success", message: "Votre nom est enregistré." };
}

export async function disconnectOthersAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage();
  let closed: number;
  try {
    closed = await disconnectOtherDevices(
      s.user.id,
      s.sessionId,
      { pushEndpoint: String(f.get("endpoint") ?? "") || null, pushId: await readPushDeviceCookie() },
      await requestMeta(),
    );
  } catch (e) {
    return refused(e);
  }
  revalidatePath("/profil");
  revalidatePath("/mon-planning/compte");
  return {
    status: "success",
    message: closed
      ? `${pluriel(closed, "connexion fermée", "connexions fermées")}. Seul cet appareil reste connecté.`
      : "Seul cet appareil est connecté.",
  };
}

export async function deleteAccountAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage();
  try {
    const r = await deleteMyAccount(
      s.user.id,
      { password: String(f.get("password") ?? "").slice(0, 256), confirm: String(f.get("confirm") ?? "") },
      await requestMeta(),
    );
    for (const org of r.mailOrganizationIds) deliverAfterResponse(org);
  } catch (e) {
    return refused(e);
  }
  await takePushDeviceCookie();
  await clearSessionCookie();
  redirect("/login?compte=supprime");
}
