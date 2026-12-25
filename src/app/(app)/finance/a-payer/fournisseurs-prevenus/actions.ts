"use server";
import { noteRefusal } from "@/lib/actions/refusal";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requirePage } from "@/lib/auth/session";
import {
  PaymentNoticeError,
  setPaymentNoticesEnabled,
  setSupplierPaymentNotice,
} from "@/lib/services/purchasing/supplier-payment-notices";
import { SharedSettingError } from "@/lib/services/core/scope";
import { asForm } from "@/lib/web/action-args";
import { isMissingResource, refusalText } from "@/lib/actions/quiet";

const PAGE = "/finance/a-payer/fournisseurs-prevenus";

/** Interrupteur général des avis de paiement (envoi réel d'e-mails aux fournisseurs : sur le clic de la direction). */
export async function toggleNoticesAction(f: FormData): Promise<void> {
  f = asForm(f);
  const s = await requirePage("pennylane.write");
  try {
    await setPaymentNoticesEnabled(s.ctx, f.get("enabled") === "1");
  } catch (e) {
    if (!(e instanceof SharedSettingError)) throw e;
    await noteRefusal(refusalText(e));
  }
  revalidatePath(PAGE);
  redirect(PAGE);
}

/** Inclure ou exclure un fournisseur des avis de paiement. */
export async function toggleSupplierAction(f: FormData): Promise<void> {
  f = asForm(f);
  const s = await requirePage("pennylane.write");
  try {
    await setSupplierPaymentNotice(s.ctx, String(f.get("id") ?? ""), f.get("enabled") === "1");
  } catch (e) {
    if (!(e instanceof PaymentNoticeError) && !(e instanceof SharedSettingError) && !isMissingResource(e)) throw e;
    await noteRefusal(refusalText(e));
  }
  revalidatePath(PAGE);
  redirect(`${PAGE}#fournisseurs`);
}
