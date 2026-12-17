"use server";
import { revalidatePath } from "next/cache";
import { ZodError } from "zod";
import { requirePage } from "@/lib/auth/session";
import { PermissionDeniedError, type Permission } from "@/lib/auth/permissions";
import { RegisterError, addRegisterEntry, cancelRegisterEntry } from "@/lib/services/compliance/registers";
import {
  AssetError,
  createAsset,
  disposeAsset,
  linkAssetDocument,
  unlinkAssetDocument,
} from "@/lib/services/finance/fixed-assets";
import { FinancialInputError } from "@/lib/finance";
import { todayParis } from "@/lib/web/scope";
import type { FormState } from "@/components/ui/action-form";

const str = (f: FormData, k: string) => String(f.get(k) ?? "");
async function run(
  perm: Permission,
  fn: (ctx: Awaited<ReturnType<typeof requirePage>>["ctx"]) => Promise<string>,
): Promise<FormState> {
  const s = await requirePage(perm);
  let message: string;
  try {
    message = await fn(s.ctx);
  } catch (e) {
    if (e instanceof ZodError)
      return { status: "error", message: [...new Set(e.issues.map((i) => i.message))].slice(0, 3).join(" · ") };
    if (
      e instanceof RegisterError ||
      e instanceof AssetError ||
      e instanceof PermissionDeniedError ||
      e instanceof FinancialInputError
    )
      return { status: "error", message: e.message };
    console.error("[registres]", e);
    return { status: "error", message: "Erreur technique : rien n'a été enregistré." };
  }
  revalidatePath("/conformite", "layout");
  return { status: "success", message };
}

const ENTRY_FIELDS = [
  "establishmentId",
  "kind",
  "topic",
  "title",
  "employeeId",
  "supplierId",
  "organism",
  "performedOn",
  "nextDueOn",
  "quantity",
  "size",
  "result",
  "participants",
  "durationMinutes",
  "observations",
  "documentId",
] as const;

export async function addEntryAction(_p: FormState, f: FormData): Promise<FormState> {
  return run("compliance.manage", async (ctx) => {
    const input = Object.fromEntries(ENTRY_FIELDS.map((k) => [k, str(f, k)]));
    const row = await addRegisterEntry(ctx, input as never, todayParis());
    return row.nextDueOn
      ? `Enregistré. Prochaine échéance : ${row.nextDueOn.split("-").reverse().join("/")}.`
      : "Enregistré dans le registre.";
  });
}

export async function cancelEntryAction(_p: FormState, f: FormData): Promise<FormState> {
  return run("compliance.manage", async (ctx) => {
    await cancelRegisterEntry(ctx, str(f, "id"), str(f, "reason"));
    return "Ligne annulée (elle reste visible avec son motif).";
  });
}

const ASSET_FIELDS = [
  "establishmentId",
  "label",
  "category",
  "financing",
  "acquiredOn",
  "amountHt",
  "usefulLifeMonths",
  "supplierId",
  "purchaseInvoiceId",
  "pennylaneRecordId",
  "leaseMonthlyHt",
  "leaseEndOn",
  "leaseResidualHt",
  "notes",
] as const;

export async function addAssetAction(_p: FormState, f: FormData): Promise<FormState> {
  return run("purchases.manage", async (ctx) => {
    const input = Object.fromEntries(ASSET_FIELDS.map((k) => [k, str(f, k)]));
    await createAsset(ctx, input as never);
    return "Inscrit au registre des immobilisations.";
  });
}

export async function disposeAssetAction(_p: FormState, f: FormData): Promise<FormState> {
  return run("purchases.manage", async (ctx) => {
    await disposeAsset(ctx, str(f, "id"), { disposedOn: str(f, "disposedOn"), reason: str(f, "reason") });
    return "Sorti du registre (vente, rebut ou fin de contrat).";
  });
}

export async function linkAssetAction(_p: FormState, f: FormData): Promise<FormState> {
  return run("purchases.manage", async (ctx) => {
    const [kind, docId] = str(f, "doc").split(":");
    await linkAssetDocument(
      ctx,
      str(f, "id"),
      kind === "pennylaneRecordId"
        ? { pennylaneRecordId: docId }
        : kind === "purchaseInvoiceId"
          ? { purchaseInvoiceId: docId }
          : {},
    );
    return kind === "pennylaneRecordId"
      ? "Pièce Pennylane liée : elle n'est plus comptée en charge. Si des factures des achats la reprennent, confirmez « même pièce » dans Finance › Catégories Pennylane (le résultat le signale)."
      : "Facture liée : elle n'est plus comptée en charge, le bien reste amorti.";
  });
}

export async function unlinkAssetAction(_p: FormState, f: FormData): Promise<FormState> {
  return run("purchases.manage", async (ctx) => {
    await unlinkAssetDocument(ctx, str(f, "id"));
    return "Lien retiré : la pièce est de nouveau comptée en charge ; choisissez la bonne pièce.";
  });
}
