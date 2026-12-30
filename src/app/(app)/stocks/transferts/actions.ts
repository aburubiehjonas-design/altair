"use server";
import { DomainError } from "@/lib/errors";
import { uneSeuleFois } from "@/lib/web/une-seule-fois";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { ZodError } from "zod";
import { requirePage } from "@/lib/auth/session";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { FinancialInputError } from "@/lib/finance";
import { cancelTransfer, createTransfer } from "@/lib/services/purchasing/stock-transfers";
import { asForm } from "@/lib/web/action-args";

export type TransferState = { status: "idle" | "success" | "error"; message: string | null };

function toError(e: unknown): TransferState {
  if (e instanceof ZodError)
    return { status: "error", message: [...new Set(e.issues.map((i) => i.message))].slice(0, 3).join(" · ") };
  if (e instanceof DomainError || e instanceof FinancialInputError) return { status: "error", message: e.message };
  if (e instanceof PermissionDeniedError)
    return { status: "error", message: "Vous devez avoir accès aux deux établissements pour ce transfert." };
  console.error("[transferts]", e);
  return { status: "error", message: "Erreur technique : rien n'a été enregistré. Réessayez dans un instant." };
}

export async function createTransferAction(_p: TransferState, f: FormData): Promise<TransferState> {
  f = asForm(f);
  const s = await requirePage("stock.manage");
  return uneSeuleFois(f, s.ctx.userId, async () => {
    let id: string;
    try {
      const items = f.getAll("itemId").map(String),
        qty = f.getAll("quantity").map(String),
        units = f.getAll("unit").map(String);
      const lines = items
        .map((itemId, i) => ({ itemId, quantity: qty[i] ?? "", unit: units[i] ?? "" }))
        .filter((l) => l.itemId || l.quantity.trim());
      // Ligne à moitié remplie : la dire, plutôt que d'enregistrer un transfert sans ce produit.
      const half = lines.findIndex((l) => !l.itemId || !l.quantity.trim());
      if (half >= 0)
        return {
          status: "error",
          message: lines[half]!.itemId
            ? "Un produit choisi n'a pas de quantité : complétez-la ou retirez la ligne."
            : "Une quantité est saisie sans produit : choisissez le produit ou videz la ligne.",
        };
      id = (
        await createTransfer(s.ctx, {
          fromEstablishmentId: String(f.get("fromEstablishmentId") ?? ""),
          toEstablishmentId: String(f.get("toEstablishmentId") ?? ""),
          transferDate: String(f.get("transferDate") ?? ""),
          comment: String(f.get("comment") ?? ""),
          allowBeyondStock: f.get("allowBeyondStock") === "on",
          lines,
        })
      ).id;
    } catch (e) {
      return toError(e);
    }
    revalidatePath("/stocks", "layout");
    redirect(`/stocks/transferts/${id}?cree=1`);
  });
}

export async function cancelTransferAction(_p: TransferState, f: FormData): Promise<TransferState> {
  f = asForm(f);
  const s = await requirePage("stock.manage");
  let counted: string[];
  try {
    ({ counted } = await cancelTransfer(s.ctx, String(f.get("id") ?? ""), String(f.get("reason") ?? "")));
  } catch (e) {
    return toError(e);
  }
  revalidatePath("/stocks", "layout");
  return {
    status: "success",
    message: counted.length
      ? `Transfert annulé. Un inventaire validé depuis compte déjà cette journée : le stock affiché ne change pas pour ${counted.join(" et ")}.`
      : "Transfert annulé : les stocks des deux établissements sont rétablis.",
  };
}
