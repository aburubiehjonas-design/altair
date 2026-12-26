"use server";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { requestMeta, requirePage } from "@/lib/auth/session";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { DomainError } from "@/lib/errors";
import { dayFr } from "@/lib/billing/calendar";
import {
  changeIban,
  changeInvoiceContact,
  declareTransfer,
  setStop,
  subscribe,
} from "@/lib/services/billing/subscription";
import type { FormState } from "@/components/ui/action-form";
import { asForm } from "@/lib/web/action-args";

const PATH = "/administration/abonnement";
const text = (f: FormData, k: string) => {
  const v = f.get(k);
  return typeof v === "string" ? v : "";
};

const fail = (e: unknown): FormState => {
  if (e instanceof PermissionDeniedError)
    return { status: "error", message: "Seul le propriétaire du compte gère l'abonnement." };
  if (e instanceof DomainError) return { status: "error", message: e.message };
  console.error("[abonnement]", e);
  return { status: "error", message: "Erreur technique : rien n'a changé." };
};

export async function subscribeAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("structure.manage", { arret: true });
  let toTransfer: number;
  try {
    const r = await subscribe(
      s.ctx,
      s.user.displayName,
      {
        companyId: text(f, "companyId"),
        iban: text(f, "iban"),
        siren: text(f, "siren"),
        address: text(f, "address"),
        postalCode: text(f, "postalCode"),
        city: text(f, "city"),
        email: text(f, "email"),
        accepted: f.get("accepted") === "1",
        terms: text(f, "terms"),
      },
      await requestMeta(),
    );
    toTransfer = r.toTransfer.length;
  } catch (e) {
    return fail(e);
  }
  revalidatePath("/", "layout");
  redirect(`${PATH}?signe=${toTransfer ? "virement" : "prelevement"}`);
}

export async function changeIbanAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("structure.manage", { arret: true });
  try {
    await changeIban(
      s.ctx,
      s.user.displayName,
      { companyId: text(f, "companyId"), iban: text(f, "iban"), accepted: f.get("accepted") === "1" },
      await requestMeta(),
    );
  } catch (e) {
    return fail(e);
  }
  revalidatePath(PATH);
  return { status: "success", message: "Nouveau compte enregistré pour les prochains prélèvements." };
}

export async function changeInvoiceContactAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("structure.manage", { arret: true });
  try {
    await changeInvoiceContact(
      s.ctx,
      {
        companyId: text(f, "companyId"),
        address: text(f, "address"),
        postalCode: text(f, "postalCode"),
        city: text(f, "city"),
        email: text(f, "email"),
      },
      await requestMeta(),
    );
  } catch (e) {
    return fail(e);
  }
  revalidatePath(PATH);
  return { status: "success", message: "Enregistré pour les prochaines factures." };
}

export async function stopAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("structure.manage", { arret: true });
  let day: string | null;
  try {
    day = await setStop(s.ctx, text(f, "id"), true, await requestMeta());
  } catch (e) {
    return fail(e);
  }
  revalidatePath(PATH);
  return { status: "success", message: day ? `Arrêt enregistré : l'accès continue jusqu'au ${dayFr(day)}.` : "Noté." };
}

export async function resumeAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("structure.manage", { arret: true });
  try {
    await setStop(s.ctx, text(f, "id"), false, await requestMeta());
  } catch (e) {
    return fail(e);
  }
  revalidatePath(PATH);
  return { status: "success", message: "Votre abonnement continue." };
}

export async function declareTransferAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("structure.manage", { arret: true });
  try {
    await declareTransfer(s.ctx, text(f, "id"));
  } catch (e) {
    return fail(e);
  }
  revalidatePath(PATH);
  return { status: "success", message: "Merci. Votre accès est ouvert dès que nous voyons l'argent sur notre compte." };
}
