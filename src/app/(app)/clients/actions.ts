"use server";
import { TagError } from "@/lib/customers/tags";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { ZodError } from "zod";
import { requirePage } from "@/lib/auth/session";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import {
  CustomerError,
  anonymizeCustomer,
  createCustomer,
  mergeCustomers,
  setConsent,
  updateCustomer,
  type CustomerInput,
} from "@/lib/services/reservations/customers";
import type { FormState } from "@/components/ui/action-form";
import { LoyaltyError, adjustLoyalty, redeemReward, saveProgram } from "@/lib/services/marketing/loyalty";
import { todayParis } from "@/lib/web/scope";
import { pluriel } from "@/lib/format/pluriel";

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
  return { status: "error", message: "Erreur technique : rien n'a été enregistré." };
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

export async function createCustomerAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage("customers.manage");
  let id: string;
  try {
    id = (await createCustomer(s.ctx, input(f))).id;
  } catch (e) {
    return fail(e);
  }
  revalidatePath("/clients", "layout");
  redirect(`/clients/${id}?ok=1`);
}

export async function updateCustomerAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage("customers.manage");
  try {
    await updateCustomer(s.ctx, str(f, "id"), input(f));
  } catch (e) {
    return fail(e);
  }
  revalidatePath("/clients", "layout");
  revalidatePath("/reservations", "layout");
  return { status: "success", message: "Fiche enregistrée." };
}

export async function consentAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage("customers.manage");
  try {
    await setConsent(s.ctx, str(f, "id"), {
      email: str(f, "consentEmail") === "1",
      sms: str(f, "consentSms") === "1",
      whatsapp: str(f, "consentWhatsapp") === "1",
      source: str(f, "source"),
    });
  } catch (e) {
    return fail(e);
  }
  revalidatePath("/clients", "layout");
  return { status: "success", message: "Consentements enregistrés." };
}

export async function anonymizeAction(_p: FormState, f: FormData): Promise<FormState> {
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
    message: `Fiche anonymisée (${pluriel(r.reservations, "réservation effacée")} des coordonnées).`,
  };
}

export async function mergeCustomerAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage("customers.manage");
  let r;
  try {
    r = await mergeCustomers(s.ctx, str(f, "id"), str(f, "other"));
  } catch (e) {
    return fail(e);
  }
  revalidatePath("/clients", "layout");
  revalidatePath("/reservations", "layout");
  return {
    status: "success",
    message: `Fiches fusionnées : ${pluriel(r.reservations, "réservation")}, ${r.quotes} devis et ${pluriel(r.leads, "demande")} rattachés à cette fiche.`,
  };
}

export async function saveLoyaltyProgramAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage("customers.manage");
  try {
    await saveProgram(s.ctx, {
      establishmentId: str(f, "establishmentId"),
      active: str(f, "active") === "1",
      visitsPerReward: str(f, "visitsPerReward"),
      rewardLabel: str(f, "rewardLabel"),
      startsOn: str(f, "startsOn"),
    });
  } catch (e) {
    return fail(e);
  }
  revalidatePath("/clients", "layout");
  revalidatePath("/marketing", "layout");
  return { status: "success", message: "Programme de fidélité enregistré." };
}

export async function redeemRewardAction(_p: FormState, f: FormData): Promise<FormState> {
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
  revalidatePath("/clients", "layout");
  return {
    status: "success",
    message: `Récompense remise : « ${r.event.label} ». ${r.remaining.available > 0 ? `Encore ${pluriel(r.remaining.available, "disponible")}.` : `Prochaine dans ${pluriel(r.remaining.toNext, "visite")}.`}`,
  };
}

export async function adjustLoyaltyAction(_p: FormState, f: FormData): Promise<FormState> {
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
  revalidatePath("/clients", "layout");
  return { status: "success", message: "Ajustement enregistré." };
}
