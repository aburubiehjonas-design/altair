"use server";
import { changedByOther } from "@/lib/services/core/edit-conflict";
import { TagError } from "@/lib/customers/tags";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { ZodError } from "zod";
import { requirePage } from "@/lib/auth/session";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { CustomerError } from "@/lib/services/reservations/customers-commun";
import { anonymizeCustomer } from "@/lib/services/reservations/customers-effacement";
import { mergeCustomers } from "@/lib/services/reservations/customers-doublons";
import { setConsent, updateCustomer, type CustomerInput } from "@/lib/services/reservations/customers";
import type { FormState } from "@/components/ui/action-form";
import {
  LoyaltyError,
  adjustLoyalty,
  getProgram,
  programVisiblyChanged,
  redeemReward,
  saveProgram,
} from "@/lib/services/marketing/loyalty";
import { createCardForCustomer, ensureSignupCode, isCode } from "@/lib/services/marketing/loyalty-cards";
import {
  closeCardsAfterResponse,
  refreshCardsAfterResponse,
  refreshProgramAfterResponse,
} from "@/lib/web/cartes-after";
import { todayParis } from "@/lib/web/scope";
import { pluriel } from "@/lib/format/pluriel";
import { asForm } from "@/lib/web/action-args";

const str = (f: FormData, k: string) => String(f.get(k) ?? "");
function fail(e: unknown): FormState {
  if (e instanceof ZodError)
    return { status: "error", message: [...new Set(e.issues.map((i) => i.message))].slice(0, 3).join(" · ") };
  if (
    e instanceof CustomerError ||
    e instanceof LoyaltyError ||
    e instanceof TagError ||
    e instanceof PermissionDeniedError
  )
    return { status: "error", message: e.message };
  console.error("[clients]", e);
  return { status: "error", message: "Erreur technique : rien n'a été enregistré. Réessayez dans un instant." };
}
const input = (f: FormData): CustomerInput => ({
  firstName: str(f, "firstName"),
  lastName: str(f, "lastName"),
  phone: str(f, "phone"),
  email: str(f, "email"),
  birthday: str(f, "birthday"),
  vip: str(f, "vip") === "1",
  tags: f.has("tags") ? str(f, "tags") : undefined,
  allergies: str(f, "allergies"),
  allergyConsent: str(f, "allergyConsent") === "1",
  preferences: str(f, "preferences"),
  notes: str(f, "notes"),
});

export async function updateCustomerAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("customers.manage");
  try {
    const other = await changedByOther(
      s.ctx,
      { entityType: "customer", entityId: str(f, "id"), action: "customer.update" },
      f,
    );
    if (other) return { status: "error", message: other };
    await updateCustomer(s.ctx, str(f, "id"), input(f));
  } catch (e) {
    return fail(e);
  }
  revalidatePath("/clients", "layout");
  revalidatePath("/reservations", "layout");
  return { status: "success", message: "Fiche enregistrée." };
}

export async function consentAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("customers.manage");
  try {
    // Un accord ou un retrait noté par un collègue entre-temps ne se perd pas sans être vu (C11-138).
    const other = await changedByOther(
      s.ctx,
      {
        entityType: "customer",
        entityId: str(f, "id"),
        action: "customer.consent",
        label: "les consentements de ce client",
      },
      f,
    );
    if (other) return { status: "error", message: other };
    await setConsent(s.ctx, str(f, "id"), {
      email: str(f, "consentEmail") === "1",
      sms: str(f, "consentSms") === "1",
      whatsapp: str(f, "consentWhatsapp") === "1",
      tracking: str(f, "consentEmailTracking") === "1",
      source: str(f, "source"),
    });
  } catch (e) {
    return fail(e);
  }
  revalidatePath("/clients", "layout");
  return { status: "success", message: "Consentements enregistrés." };
}

export async function anonymizeAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("customers.manage");
  if (str(f, "confirm").trim().toUpperCase() !== "ANONYMISER")
    return { status: "error", message: "Tapez ANONYMISER pour confirmer." };
  let r;
  try {
    r = await anonymizeCustomer(s.ctx, str(f, "id"));
  } catch (e) {
    return fail(e);
  }
  revalidatePath("/clients", "layout");
  revalidatePath("/reservations", "layout");
  return {
    status: "success",
    message: `Fiche anonymisée (${pluriel(r.reservations, "réservation effacée")} des coordonnées).${r.walletFailed ? " Sa carte Google Wallet n'a pas pu être désactivée chez Google : signalez-le depuis l'aide pour terminer l'effacement." : ""}`,
  };
}

export async function mergeCustomerAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("customers.manage");
  let r;
  try {
    r = await mergeCustomers(s.ctx, str(f, "id"), str(f, "other"));
  } catch (e) {
    return fail(e);
  }
  closeCardsAfterResponse({ organizationId: s.ctx.organizationId, userId: s.ctx.userId }, r.googleCards);
  // Après la réponse, comme partout : Apple ou Google muets faisaient patienter devant une fusion déjà faite (C04-419).
  refreshCardsAfterResponse(s.ctx.organizationId, str(f, "id"));
  revalidatePath("/clients", "layout");
  revalidatePath("/reservations", "layout");
  return {
    status: "success",
    message: `Fiches fusionnées : ${pluriel(r.reservations, "réservation")}, ${r.quotes} devis et ${pluriel(r.leads, "demande")} rattachés à cette fiche.`,
  };
}

export async function saveLoyaltyProgramAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("customers.manage");
  try {
    const establishmentId = str(f, "establishmentId");
    const before = await getProgram(s.ctx, establishmentId);
    const autre = await changedByOther(
      s.ctx,
      { entityType: "loyalty_program", entityId: before?.id ?? "", action: "loyalty.program.update" },
      f,
    );
    if (autre) return { status: "error", message: autre };
    const saved = await saveProgram(s.ctx, {
      establishmentId,
      active: str(f, "active") === "1",
      visitsPerReward: str(f, "visitsPerReward"),
      rewardLabel: str(f, "rewardLabel"),
      startsOn: str(f, "startsOn"),
    });
    if (programVisiblyChanged(before, saved)) refreshProgramAfterResponse(s.ctx.organizationId, establishmentId);
  } catch (e) {
    return fail(e);
  }
  revalidatePath("/clients", "layout");
  revalidatePath("/marketing", "layout");
  return { status: "success", message: "Programme de fidélité enregistré." };
}

export async function redeemRewardAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("customers.manage");
  let r;
  try {
    r = await redeemReward(
      s.ctx,
      { establishmentId: str(f, "establishmentId"), customerId: str(f, "customerId") },
      todayParis(),
    );
  } catch (e) {
    return fail(e);
  }
  refreshCardsAfterResponse(s.ctx.organizationId, str(f, "customerId"));
  revalidatePath("/clients", "layout");
  return {
    status: "success",
    message: `Récompense remise : « ${r.event.label} ». ${r.remaining.available > 0 ? `Encore ${pluriel(r.remaining.available, "disponible")}.` : `Prochaine dans ${pluriel(r.remaining.toNext, "visite")}.`}`,
  };
}

export async function adjustLoyaltyAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("customers.manage");
  try {
    await adjustLoyalty(
      s.ctx,
      {
        establishmentId: str(f, "establishmentId"),
        customerId: str(f, "customerId"),
        visits: str(f, "visits"),
        reason: str(f, "reason"),
      },
      todayParis(),
    );
  } catch (e) {
    return fail(e);
  }
  refreshCardsAfterResponse(s.ctx.organizationId, str(f, "customerId"));
  revalidatePath("/clients", "layout");
  return { status: "success", message: "Ajustement enregistré." };
}

/** Cartes de fidélité (v0.571) : QR d'inscription affiché au restaurant. */
export async function signupLinkAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("customers.manage");
  try {
    await ensureSignupCode(s.ctx, str(f, "establishmentId"));
  } catch (e) {
    return fail(e);
  }
  revalidatePath("/clients/fidelite");
  return { status: "success", message: "QR d'inscription prêt." };
}

/** Ouvre une carte par son numéro (tampon, récompense). */
export async function openCardAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  await requirePage("customers.manage");
  const code = str(f, "code")
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, "");
  if (!isCode(code)) return { status: "error", message: "Numéro de carte incomplet." };
  redirect(`/carte/${code}`);
}

/** Carte créée depuis la fiche client. */
export async function createCardAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("customers.manage");
  let code: string;
  try {
    code = await createCardForCustomer(s.ctx, {
      customerId: str(f, "customerId"),
      establishmentId: str(f, "establishmentId"),
    });
  } catch (e) {
    return fail(e);
  }
  // Le bouton retour montre la liste gardée par le navigateur : sans ceci, elle ignore ce qui vient d'être créé (C11-165).
  revalidatePath("/clients", "layout");
  redirect(`/carte/${code}`);
}
