"use server";
import { pluriel } from "@/lib/format/pluriel";
import { revalidatePath } from "next/cache";
import { requirePage } from "@/lib/auth/session";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import type { FormState } from "@/components/ui/action-form";
import { PriceListInboxError } from "@/lib/services/purchasing/price-list-inbox-commun";
import {
  applyPendingPriceLines,
  assignReceivedPriceList,
  dismissPendingPriceLines,
} from "@/lib/services/purchasing/price-list-inbox-recues";
import {
  createEstablishmentPriceListInbox,
  disableEstablishmentPriceListInbox,
} from "@/lib/services/purchasing/price-list-inbox";
import { PriceImportError } from "@/lib/services/purchasing/price-import";
import { DomainError } from "@/lib/errors";
import { OcrError } from "@/lib/ocr/tesseract";
import { asForm } from "@/lib/web/action-args";

const str = (f: FormData, k: string) => String(f.get(k) ?? "");
function fail(e: unknown): FormState {
  if (e instanceof PermissionDeniedError)
    return { status: "error", message: "Votre accès ne permet pas de le faire. Demandez à la direction." };
  if (
    e instanceof PriceListInboxError ||
    e instanceof PriceImportError ||
    e instanceof DomainError ||
    e instanceof OcrError
  )
    return { status: "error", message: e.message };
  console.error("[mercuriales reçues]", e);
  return { status: "error", message: "Erreur technique : rien n'a été modifié. Réessayez dans un instant." };
}
const refresh = () => {
  revalidatePath("/achats", "layout");
  revalidatePath("/stocks/produits", "layout");
};

export async function createInboxAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("stock.manage");
  try {
    await createEstablishmentPriceListInbox(s.ctx, str(f, "establishmentId"));
  } catch (e) {
    return fail(e);
  }
  refresh();
  return { status: "success", message: "Adresse créée : donnez-la à vos fournisseurs." };
}

export async function disableInboxAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("stock.manage");
  try {
    await disableEstablishmentPriceListInbox(s.ctx, str(f, "establishmentId"));
  } catch (e) {
    return fail(e);
  }
  refresh();
  return { status: "success", message: "Adresse désactivée : les tarifs qui y arrivent ne sont plus lus." };
}

export async function applyPendingAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("stock.manage");
  const lines = f
    .getAll("line")
    .map((v) => Number(v))
    .filter((n) => Number.isInteger(n));
  try {
    const r = await applyPendingPriceLines(s.ctx, str(f, "resultId"), lines);
    refresh();
    return {
      status: "success",
      message: `${r.applied} prix appliqué${r.applied > 1 ? "s" : ""}${r.left ? `, ${pluriel(r.left, "ligne")} encore à vérifier` : ""}.${r.outdated ? ` ${pluriel(r.outdated, "prix", "prix")} plus ancien${r.outdated > 1 ? "s" : ""} que le prix en cours : gardé${r.outdated > 1 ? "s" : ""} dans l'historique, sans le remplacer.` : ""}`,
    };
  } catch (e) {
    return fail(e);
  }
}

export async function dismissPendingAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("stock.manage");
  try {
    await dismissPendingPriceLines(s.ctx, str(f, "resultId"));
  } catch (e) {
    return fail(e);
  }
  refresh();
  return { status: "success", message: "Lignes laissées de côté : aucun prix changé." };
}

export async function assignSupplierAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("stock.manage");
  try {
    const r = await assignReceivedPriceList(s.ctx, str(f, "resultId"), str(f, "supplierId"));
    refresh();
    return {
      status: "success",
      message: r.pending
        ? `Fournisseur enregistré : ${pluriel(r.pending, "ligne")} à vérifier.`
        : "Fournisseur enregistré : aucun prix n'a changé.",
    };
  } catch (e) {
    return fail(e);
  }
}
