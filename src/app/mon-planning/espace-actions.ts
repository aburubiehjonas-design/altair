"use server";
import { revalidatePath } from "next/cache";
import { ZodError } from "zod";
import { requirePage } from "@/lib/auth/session";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { SpaceError, describeRequest } from "@/lib/services/team/employee-commun";
import { cancelAbsenceRequest, requestAbsence, requestProfileCorrection } from "@/lib/services/team/employee-demandes";
import { updateMyContact } from "@/lib/services/team/employee-space";
import { ClockError } from "@/lib/services/team/clock-commun";
import { tellLate } from "@/lib/services/team/annonce-retard";
import { tellMissingBreakEnd, tellMissingOut } from "@/lib/services/team/tell-missing-out";
import { CONTACT_FIELDS, readShownContact } from "@/lib/team/contact-shown";
import { readShownAvailability } from "@/lib/team/availability";
import { deliverAfterResponse } from "@/lib/web/mail-after";
import { SELF_FILL_FIELDS, completeMyFile } from "@/lib/services/account/onboarding";
import { TeamError } from "@/lib/services/team/team-commun";
import { EmployeeFileError, saveMyAvailability } from "@/lib/services/team/employee-file";
import type { FormState } from "@/components/ui/action-form";
import { AddressDirectoryError, searchAddresses, type AddressKind } from "@/lib/structure/address-directory";
import { asForm, asText } from "@/lib/web/action-args";
import { switchOrganizationAction } from "../(app)/actions";
import { uneSeuleFois } from "@/lib/web/une-seule-fois";

/** Actions de « Mon espace » (v0.276) reprises de l'Espace salarié : absences et coordonnées. */
async function run(fn: () => Promise<unknown>, ok: string, path: string): Promise<FormState> {
  try {
    await fn();
    revalidatePath(path);
    return { status: "success", message: ok };
  } catch (e) {
    if (e instanceof ZodError)
      return {
        status: "error",
        message: e.issues
          .map((i) => i.message)
          .slice(0, 3)
          .join(" · "),
      };
    if (
      e instanceof SpaceError ||
      e instanceof ClockError ||
      e instanceof TeamError ||
      e instanceof EmployeeFileError ||
      e instanceof PermissionDeniedError
    )
      return { status: "error", message: e.message };
    console.error("[mon espace]", e);
    return { status: "error", message: "Erreur technique : rien n'a été enregistré. Réessayez dans un instant." };
  }
}
const str = (f: FormData, k: string) => String(f.get(k) ?? "");

export async function requestMyAbsenceAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("self.view");
  deliverAfterResponse(s.ctx.organizationId);
  const asked = {
    kind: str(f, "kind"),
    part: (str(f, "part") || "journee") as "journee",
    startDate: str(f, "startDate"),
    endDate: str(f, "endDate"),
  };
  return uneSeuleFois(f, s.ctx.userId, () =>
    run(
      () => requestAbsence(s.ctx, { ...asked, comment: str(f, "comment") }),
      // Type et dates relus, comme pour l'acompte et le transport : un mois ou un jour de travers se voit, et s'annule (tour 79).
      `Demande envoyée à votre responsable : ${describeRequest({ ...asked, endDate: asked.endDate || asked.startDate })}.`,
      "/mon-planning/absences",
    ),
  );
}
export async function cancelMyRequestAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("self.view");
  const r = await run(() => cancelAbsenceRequest(s.ctx, str(f, "id")), "Demande annulée.", "/mon-planning/absences");
  // Déjà traitée par le responsable : la page montre sa réponse à côté du refus, au lieu de rester « En attente ».
  if (r?.status === "error") revalidatePath("/mon-planning/absences");
  return r;
}
export async function updateMyContactAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("self.view");
  return run(
    () =>
      updateMyContact(
        s.ctx,
        Object.fromEntries(CONTACT_FIELDS.map((k) => [k, str(f, k)])),
        undefined,
        readShownContact(f.get("avant")),
      ),
    "Coordonnées enregistrées.",
    "/mon-planning/moi",
  );
}

/** Départ ou reprise oubliés (tours 125 et 135) : l'heure est dite aux responsables, aucun pointage n'est créé. */
export async function tellMissingOutAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("self.view");
  const time = str(f, "time").slice(0, 5);
  const back = str(f, "kind") === "break_end";
  const tell = back ? tellMissingBreakEnd : tellMissingOut;
  return run(
    () => tell(s.ctx, { establishmentId: str(f, "establishmentId"), day: str(f, "day"), time }),
    `${back ? "Reprise" : "Départ"} à ${time.replace(":", " h ")} : heure envoyée à votre responsable.`,
    "/mon-planning/heures",
  );
}

/** Retard annoncé (tour 219) : l'heure d'arrivée est dite aux responsables, le planning ne change pas. */
export async function tellLateAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("self.view");
  const time = str(f, "time").slice(0, 5);
  const r = await run(
    () => tellLate(s.ctx, { shiftId: str(f, "shiftId"), time }),
    `Votre responsable est prévenu : arrivée vers ${time.replace(":", " h ")}.`,
    "/mon-planning",
  );
  if (r?.status === "error") revalidatePath("/mon-planning");
  return r;
}

/** Audit ChatGPT PEO-14 : demande de correction d'une information de la fiche, envoyée aux responsables. */
export async function requestCorrectionAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("self.view");
  return uneSeuleFois(f, s.ctx.userId, () =>
    run(
      () => requestProfileCorrection(s.ctx, { field: str(f, "field"), message: str(f, "message") }),
      "Demande envoyée à votre responsable.",
      "/mon-planning/moi",
    ),
  );
}

/** Audit RH R-13 : le salarié complète ce qui manque sur sa fiche (jamais d'écrasement). */
export async function completeMyFileAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("self.view");
  // Code postal et ville déjà connus, affichés pour accompagner la rue : les renvoyer tels quels n'est pas un ajout.
  const sent = SELF_FILL_FIELDS.filter((k) => str(f, k).trim() && str(f, k) !== str(f, `connu-${k}`));
  let kept = 0;
  const r = await run(
    async () => {
      const filled = await completeMyFile(
        s.ctx,
        Object.fromEntries(SELF_FILL_FIELDS.filter((k) => f.has(k)).map((k) => [k, str(f, k)])),
      );
      kept = sent.filter((k) => !filled.includes(k)).length;
    },
    "Merci, c'est enregistré. Votre responsable va vérifier.",
    "/mon-planning/moi",
  );
  // Page ouverte depuis longtemps : le responsable a rempli une case entre-temps, sa valeur reste. On le dit.
  return r.status === "success" && kept
    ? {
        ...r,
        message: `${r.message} ${kept > 1 ? `${kept} informations déjà remplies par votre responsable n'ont pas changé.` : "Une information déjà remplie par votre responsable n'a pas changé."}`,
      }
    : r;
}

/** A-15 (v0.559) : « Mes disponibilités », déclarées par le salarié lui-même. */
export async function saveMyAvailabilityAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("self.view");
  const days = [1, 2, 3, 4, 5, 6, 7].map((w) => ({
    weekday: w,
    status: str(f, `s${w}`) as "disponible",
    fromTime: str(f, `from${w}`),
    toTime: str(f, `to${w}`),
    note: str(f, `note${w}`),
  }));
  return run(
    () => saveMyAvailability(s.ctx, days, undefined, readShownAvailability(f.get("avant"))),
    "Disponibilités enregistrées : votre responsable les voit au planning.",
    "/mon-planning/disponibilites",
  );
}

/** 19/12 : suggestions de commune et d'adresse quand le salarié complète sa fiche (même source que la fiche, droit self.view). */
export async function lookupMyAddressAction(
  q: string,
  kind: AddressKind = "address",
): Promise<{ ok: true; results: Awaited<ReturnType<typeof searchAddresses>> } | { ok: false; error: string }> {
  q = asText(q);
  await requirePage("self.view");
  try {
    return {
      ok: true,
      results: await searchAddresses(String(q ?? ""), kind === "municipality" ? "municipality" : "address"),
    };
  } catch (e) {
    if (e instanceof AddressDirectoryError) return { ok: false, error: e.message };
    return { ok: false, error: "Suggestions indisponibles pour le moment : saisissez à la main." };
  }
}

/** Salarié de plusieurs sociétés : ouvre l'autre (appartenance vérifiée par l'action commune), sur son planning. */
export async function switchMyCompanyAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  f.set("back", "/mon-planning");
  // Le cadre (nom de la société, onglets, cloche) est commun à toutes les pages : sans cela, il gardait l'ancienne société.
  revalidatePath("/mon-planning", "layout");
  await switchOrganizationAction(f);
  return { status: "error", message: "Société introuvable. Rechargez la page." };
}
