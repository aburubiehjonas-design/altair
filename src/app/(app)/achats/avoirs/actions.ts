"use server";
import { uneSeuleFois } from "@/lib/web/une-seule-fois";
import { quietAction } from "@/lib/actions/quiet";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { ZodError } from "zod";
import { requirePage } from "@/lib/auth/session";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { FinancialInputError, formatEUR, type Money } from "@/lib/finance";
import { emailCreditRequest } from "@/lib/services/finance/credit-auto";
import {
  CreditReceiptError,
  cancelCreditReceipt,
  recordCreditReceipt,
  waiveCreditRemainder,
} from "@/lib/services/finance/credit-receipts";
import { CreditRequestError } from "@/lib/services/finance/credit-requests-commun";
import { addCreditPhoto, removeCreditPhoto } from "@/lib/services/finance/credit-requests-photos";
import {
  closeCreditRequest,
  createCreditRequest,
  markCreditRequestSent,
  type CreditRequestInput,
} from "@/lib/services/finance/credit-requests";
import { octetsRecus } from "@/lib/services/core/fichiers-recus";
import { asForm } from "@/lib/web/action-args";

export type CreditState = { status: "idle" | "success" | "error"; message: string | null };

function toError(e: unknown): CreditState {
  if (e instanceof ZodError)
    return { status: "error", message: [...new Set(e.issues.map((i) => i.message))].slice(0, 3).join(" · ") };
  if (
    e instanceof CreditRequestError ||
    e instanceof CreditReceiptError ||
    e instanceof FinancialInputError ||
    e instanceof PermissionDeniedError
  )
    return { status: "error", message: e.message };
  console.error("[demandes d'avoir]", e);
  return { status: "error", message: "Erreur technique : rien n'a été enregistré. Réessayez dans un instant." };
}
const str = (f: FormData, k: string) => String(f.get(k) ?? "");

export async function createCreditRequestAction(_p: CreditState, f: FormData): Promise<CreditState> {
  f = asForm(f);
  const s = await requirePage("purchases.manage");
  return uneSeuleFois(f, s.ctx.userId, async () => {
    let payload: CreditRequestInput;
    try {
      payload = JSON.parse(str(f, "payload")) as CreditRequestInput;
    } catch {
      return { status: "error", message: "Formulaire illisible : rechargez la page." };
    }
    let id: string;
    try {
      id = (await createCreditRequest(s.ctx, payload)).id;
    } catch (e) {
      return toError(e);
    }
    revalidatePath("/achats", "layout");
    redirect(`/achats/avoirs/${id}?ok=creee`);
  });
}

export async function markCreditSentAction(f: FormData): Promise<void> {
  f = asForm(f);
  return quietAction("markCreditSentAction", async () => {
    const s = await requirePage("purchases.manage");
    await markCreditRequestSent(s.ctx, str(f, "id"));
    revalidatePath("/achats", "layout");
  });
}

export async function closeCreditRequestAction(_p: CreditState, f: FormData): Promise<CreditState> {
  f = asForm(f);
  const s = await requirePage("purchases.manage");
  const outcome = str(f, "outcome") === "refused" ? "refused" : "cancelled";
  let countedOn: string | null;
  try {
    ({ countedOn } = await closeCreditRequest(s.ctx, str(f, "id"), outcome, str(f, "reason")));
  } catch (e) {
    return toError(e);
  }
  revalidatePath("/achats", "layout");
  if (outcome === "refused") return { status: "success", message: "Refus enregistré." };
  return {
    status: "success",
    message: countedOn
      ? `Demande annulée. Le stock affiché ne change pas : l'inventaire du ${countedOn.split("-").reverse().join("/")} compte déjà cette journée.`
      : "Demande annulée.",
  };
}

export async function addCreditPhotoAction(_p: CreditState, f: FormData): Promise<CreditState> {
  f = asForm(f);
  const s = await requirePage("purchases.manage");
  const r = await uneSeuleFois(f, s.ctx.userId, async (): Promise<CreditState> => {
    const id = str(f, "id");
    const file = f.get("photo");
    if (!(file instanceof File) || file.size === 0) return { status: "error", message: "Choisissez une photo." };
    try {
      await addCreditPhoto(s.ctx, id, await octetsRecus(file));
    } catch (e) {
      return toError(e);
    }
    return { status: "success", message: "Photo ajoutée à la demande." };
  });
  // Aussi pour un renvoi déjà traité : après une coupure, la page n'a pas encore montré le résultat.
  revalidatePath(`/achats/avoirs/${str(f, "id")}`);
  return r;
}

export async function removeCreditPhotoAction(f: FormData): Promise<void> {
  f = asForm(f);
  return quietAction("removeCreditPhotoAction", async () => {
    const s = await requirePage("purchases.manage");
    const { requestId } = await removeCreditPhoto(s.ctx, str(f, "photoId"));
    revalidatePath(`/achats/avoirs/${requestId}`);
  });
}

/** Envoi de la demande au fournisseur depuis la boîte d'envoi du restaurant (v0.250), photo du BL jointe. */
export async function emailCreditAction(f: FormData): Promise<void> {
  f = asForm(f);
  const s = await requirePage("purchases.manage");
  const id = str(f, "id");
  let ok: string;
  try {
    const r = await emailCreditRequest(s.ctx, id, s.org.name);
    ok = r.emailed ? "envoyee" : r.reason;
  } catch (e) {
    if (!(e instanceof CreditRequestError)) console.error("[demandes d'avoir] envoi", e);
    ok = "erreur";
  }
  revalidatePath("/achats", "layout");
  redirect(`/achats/avoirs/${id}?ok=${ok}&n=${Date.now().toString(36)}`);
}

/** Avoir reçu du fournisseur noté sur la demande (audit Achats du 20/12/2026, AV-01) : soldée seulement si tout est couvert. */
export async function recordCreditReceiptAction(_p: CreditState, f: FormData): Promise<CreditState> {
  f = asForm(f);
  const s = await requirePage("purchases.manage");
  return uneSeuleFois(f, s.ctx.userId, async () => {
    const id = str(f, "id");
    let status: string;
    try {
      status = (
        await recordCreditReceipt(s.ctx, id, {
          creditNoteNumber: str(f, "number"),
          creditNoteDate: str(f, "date"),
          amountHt: str(f, "amount"),
          note: str(f, "note"),
        })
      ).status;
    } catch (e) {
      return toError(e);
    }
    revalidatePath("/achats", "layout");
    return {
      status: "success",
      message:
        status === "accepted" ? "Avoir noté : la demande est soldée." : "Avoir noté : il reste un montant à récupérer.",
    };
  });
}

export async function cancelCreditReceiptAction(_p: CreditState, f: FormData): Promise<CreditState> {
  f = asForm(f);
  const s = await requirePage("purchases.manage");
  let remaining: Money;
  try {
    remaining = (await cancelCreditReceipt(s.ctx, str(f, "receiptId"), str(f, "reason"))).remainingHt;
  } catch (e) {
    return toError(e);
  }
  revalidatePath("/achats", "layout");
  return {
    status: "success",
    message: remaining.isZero() ? "Avoir retiré." : `Avoir retiré : il reste ${formatEUR(remaining)} HT à récupérer.`,
  };
}

/** Le responsable accepte l'avoir partiel comme solde (le reste est abandonné, motif obligatoire). */
export async function waiveCreditRemainderAction(_p: CreditState, f: FormData): Promise<CreditState> {
  f = asForm(f);
  const s = await requirePage("purchases.manage");
  try {
    await waiveCreditRemainder(s.ctx, str(f, "id"), str(f, "reason"));
  } catch (e) {
    return toError(e);
  }
  revalidatePath("/achats", "layout");
  return { status: "success", message: "Demande soldée avec l'avoir partiel." };
}
