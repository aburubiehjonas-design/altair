"use server";
import { revalidatePath } from "next/cache";
import { requirePage } from "@/lib/auth/session";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { GroupBookingError, connectClub, disconnectClub, syncClub } from "@/lib/services/marketing/group-bookings";
import { LeadError, setLeadStage } from "@/lib/services/marketing/commercial";
import type { FormState } from "@/components/ui/action-form";
import { pluriel } from "@/lib/format/pluriel";
import { asForm } from "@/lib/web/action-args";

const str = (f: FormData, k: string) => String(f.get(k) ?? "");
// Le compte du Club se relie dans Réglages › Connexions (v0.634.2) ; la liste des groupes reste dans Groupes.
const PATHS = ["/groupes", "/administration/connexions"];
const revalidate = () => PATHS.forEach((p) => revalidatePath(p));
function fail(e: unknown): FormState {
  if (e instanceof GroupBookingError || e instanceof LeadError || e instanceof PermissionDeniedError)
    return { status: "error", message: e.message };
  console.error("[groupes]", e instanceof Error ? e.message : e);
  return { status: "error", message: "Erreur technique : rien n'a été changé. Réessayez dans un instant." };
}
const done = (s: { created: number; updated: number; cancelled: number; skipped: { ref: string; reason: string }[] }) =>
  `Lecture faite : ${pluriel(s.created, "nouveau", "nouveaux")}, ${pluriel(s.updated, "modifié")}, ${pluriel(s.cancelled, "annulé")}.${s.skipped.length ? ` ${pluriel(s.skipped.length, "ligne illisible")} : ${[...new Set(s.skipped.map((x) => x.reason))].slice(0, 2).join(", ")}.` : ""}`;

/** Relie le compte du Club (identifiant chiffré, jamais réaffiché) et lance la première lecture. */
export async function connectClubAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("reservations.settings");
  let r;
  try {
    r = await connectClub(s.ctx, str(f, "establishmentId"), { login: str(f, "login"), password: str(f, "password") });
  } catch (e) {
    // Site du Club en panne : l'identifiant est gardé, la page doit le montrer relié.
    revalidate();
    return fail(e);
  }
  revalidate();
  return { status: "success", message: `Compte relié. ${done(r)}` };
}

export async function syncClubAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("reservations.manage");
  let r;
  try {
    r = await syncClub(s.ctx, str(f, "establishmentId"));
  } catch (e) {
    return fail(e);
  }
  revalidate();
  return { status: "success", message: done(r) };
}

export async function disconnectClubAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("reservations.settings");
  try {
    await disconnectClub(s.ctx, str(f, "establishmentId"));
  } catch (e) {
    return fail(e);
  }
  revalidate();
  return { status: "success", message: "Lecture arrêtée, identifiant effacé. Les groupes déjà reçus restent." };
}

/** Suite donnée à une demande de groupe reçue en ligne. Rien n'est envoyé au client. */
export async function leadStageAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("quotes.manage");
  try {
    await setLeadStage(s.ctx, str(f, "id"), str(f, "stage"));
  } catch (e) {
    return fail(e);
  }
  revalidatePath("/groupes");
  return { status: "success", message: "Demande mise à jour." };
}
