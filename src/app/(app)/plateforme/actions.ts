"use server";
import { notFound } from "next/navigation";
import { revalidatePath } from "next/cache";
import { requestMeta, requirePage } from "@/lib/auth/session";
import { PlatformAccessError, PlatformActionError, isPlatformAdmin, reactivateOrganization, setPlatformMailOrganization, setSignupOpen, suspendOrganization } from "@/lib/services/platform";
import type { FormState } from "@/components/ui/action-form";

/** Chaque action relit le droit en base ; un compte qui n'est pas administrateur de la plateforme reçoit « introuvable ». */
async function admin() {
  const s = await requirePage();
  if (!(await isPlatformAdmin(s.user.id))) notFound();
  return { userId: s.user.id, meta: { ip: (await requestMeta()).ip } };
}

function fail(e: unknown): FormState {
  if (e instanceof PlatformAccessError) notFound();
  if (e instanceof PlatformActionError) return { status: "error", message: e.message };
  console.error("[plateforme]", e);
  return { status: "error", message: "Erreur technique : rien n'a été modifié." };
}

export async function setSignupOpenAction(_p: FormState, f: FormData): Promise<FormState> {
  const a = await admin();
  const open = f.get("open") === "1";
  try {
    await setSignupOpen(a.userId, open, a.meta);
  } catch (e) { return fail(e); }
  revalidatePath("/plateforme");
  return { status: "success", message: open ? "Inscriptions ouvertes : de nouveaux restaurants peuvent créer leur compte." : "Inscriptions fermées : la page d'inscription l'indique aux visiteurs." };
}

export async function suspendOrganizationAction(_p: FormState, f: FormData): Promise<FormState> {
  const a = await admin();
  try {
    await suspendOrganization(a.userId, String(f.get("organizationId") ?? ""), a.meta);
  } catch (e) { return fail(e); }
  revalidatePath("/plateforme");
  return { status: "success", message: "Organisation suspendue : ses membres ne peuvent plus se connecter." };
}

export async function reactivateOrganizationAction(_p: FormState, f: FormData): Promise<FormState> {
  const a = await admin();
  try {
    await reactivateOrganization(a.userId, String(f.get("organizationId") ?? ""), a.meta);
  } catch (e) { return fail(e); }
  revalidatePath("/plateforme");
  return { status: "success", message: "Organisation réactivée : ses membres peuvent de nouveau se connecter." };
}

export async function setPlatformMailAction(_p: FormState, f: FormData): Promise<FormState> {
  const a = await admin();
  const id = String(f.get("organizationId") ?? "").trim();
  try {
    await setPlatformMailOrganization(a.userId, id || null, a.meta);
  } catch (e) { return fail(e); }
  revalidatePath("/plateforme");
  return { status: "success", message: id ? "Boîte d'envoi de la plateforme enregistrée." : "Boîte d'envoi retirée : l'inscription en ligne est indisponible tant qu'aucune boîte n'est choisie." };
}
