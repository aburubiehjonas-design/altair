"use server";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { requirePage } from "@/lib/auth/session";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { DomainError } from "@/lib/errors";
import { siteUrl } from "@/lib/site/url";
import { isPackCode } from "@/lib/modules/packs";
import {
  cancelSubscription,
  changeSubscription,
  openBillingPortal,
  openUnpaidInvoice,
  resumeSubscription,
  startCheckout,
} from "@/lib/services/billing/subscription";
import type { FormState } from "@/components/ui/action-form";
import { asForm } from "@/lib/web/action-args";

const PATH = "/administration/abonnement";

const fail = (e: unknown): FormState => {
  if (e instanceof PermissionDeniedError)
    return { status: "error", message: "Seul le propriétaire du compte gère l'abonnement." };
  if (e instanceof DomainError) return { status: "error", message: e.message };
  console.error("[abonnement]", e);
  return { status: "error", message: "Erreur technique : rien n'a changé." };
};

const choice = (f: FormData) => {
  const method = f.get("moyen");
  return {
    packs: f
      .getAll("packs")
      .flatMap((v) => String(v).split(","))
      .filter(isPackCode),
    ...(method === "sepa_debit" || method === "card" ? { method: method as "sepa_debit" | "card" } : {}),
  };
};

export async function checkoutAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("structure.manage", { arret: true });
  let url: string | null;
  try {
    url = (await startCheckout(s.ctx, choice(f), siteUrl())).url;
  } catch (e) {
    return fail(e);
  }
  // Moyen de paiement déjà connu : aucun passage par la page de Stripe.
  if (!url) revalidatePath("/", "layout");
  redirect(url ?? `${PATH}?paiement=ok`);
}

export async function changeAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("structure.manage", { arret: true });
  try {
    await changeSubscription(s.ctx, choice(f));
  } catch (e) {
    return fail(e);
  }
  revalidatePath("/", "layout");
  redirect(`${PATH}?formule=ok`);
}

export async function cancelAction(_p: FormState, _f: FormData): Promise<FormState> {
  const s = await requirePage("structure.manage", { arret: true });
  try {
    await cancelSubscription(s.ctx);
  } catch (e) {
    return fail(e);
  }
  revalidatePath(PATH);
  return { status: "success", message: "Résiliation enregistrée. Votre accès reste ouvert jusqu'à la date indiquée." };
}

export async function resumeAction(_p: FormState, _f: FormData): Promise<FormState> {
  const s = await requirePage("structure.manage", { arret: true });
  try {
    await resumeSubscription(s.ctx);
  } catch (e) {
    return fail(e);
  }
  revalidatePath(PATH);
  return { status: "success", message: "Résiliation annulée : votre abonnement continue." };
}

/** Page de paiement de la facture en retard ; déjà réglée, l'accès rouvre. */
export async function payInvoiceAction(_p: FormState, _f: FormData): Promise<FormState> {
  const s = await requirePage("structure.manage", { arret: true });
  let invoice: { url: string } | null;
  try {
    invoice = await openUnpaidInvoice(s.ctx);
  } catch (e) {
    return fail(e);
  }
  if (invoice) redirect(invoice.url);
  revalidatePath("/", "layout");
  return { status: "success", message: "Votre facture est réglée." };
}

export async function portalAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("structure.manage", { arret: true });
  let url: string;
  try {
    url = (await openBillingPortal(s.ctx, String(f.get("payer") ?? ""), siteUrl())).url;
  } catch (e) {
    return fail(e);
  }
  redirect(url);
}
