"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { ZodError } from "zod";
import { requireAnyPage } from "@/lib/auth/session";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { FinancialInputError } from "@/lib/finance";
import { AutomationError } from "@/lib/automations/errors";
import { OrderError } from "@/lib/services/purchasing/orders";
import { CreditRequestError } from "@/lib/services/finance/credit-requests";
import { MaintenanceError } from "@/lib/services/compliance/maintenance";
import { discardDraft, validateDraft, type ValidateOverrides } from "@/lib/services/steering/automation-drafts";
import type { FormState } from "@/components/ui/action-form";

const DRAFT_PERMS = ["purchases.manage", "maintenance.manage"] as const;
const str = (f: FormData, k: string) => String(f.get(k) ?? "");
function fail(e: unknown): FormState {
  if (e instanceof ZodError)
    return { status: "error", message: [...new Set(e.issues.map((i) => i.message))].slice(0, 3).join(" · ") };
  if (
    e instanceof AutomationError ||
    e instanceof OrderError ||
    e instanceof CreditRequestError ||
    e instanceof MaintenanceError ||
    e instanceof PermissionDeniedError ||
    e instanceof FinancialInputError
  )
    return { status: "error", message: e.message };
  console.error("[brouillons]", e);
  return { status: "error", message: "Erreur technique : rien n'a été enregistré." };
}
// La mise en page est revalidée pour la pastille « brouillons à valider » du menu (K-144).
const refresh = (id: string) => {
  revalidatePath("/automatisations");
  revalidatePath("/automatisations/brouillons");
  revalidatePath(`/automatisations/brouillons/${id}`);
  revalidatePath("/", "layout");
};

/** Lignes du formulaire : line-<n>-item, line-<n>-amount, line-<n>-price (bon de commande) ; credit-<n>-quantity, credit-<n>-price (avoir). */
function overrides(f: FormData): ValidateOverrides {
  const n = Number(str(f, "lineCount")) || 0,
    c = Number(str(f, "creditCount")) || 0;
  const lines = Array.from({ length: Math.min(n, 300) }, (_, i) => ({
    itemId: str(f, `line-${i}-item`),
    amount: str(f, `line-${i}-amount`),
    unitPriceHt: str(f, `line-${i}-price`),
  })).filter((l) => l.itemId);
  const creditLines = Array.from({ length: Math.min(c, 200) }, (_, i) => ({
    index: i,
    quantity: str(f, `credit-${i}-quantity`),
    unitPriceHt: str(f, `credit-${i}-price`),
  }));
  return {
    supplierId: str(f, "supplierId") || null,
    expectedDate: str(f, "expectedDate") || null,
    comment: str(f, "comment") || null,
    lines: n ? lines : undefined,
    creditLines: c ? creditLines : undefined,
    removeFromStock: f.get("removeFromStock") === "on",
  };
}

export async function validateDraftAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requireAnyPage(DRAFT_PERMS);
  const id = str(f, "id");
  let href: string, kind: string;
  try {
    const r = await validateDraft(s.ctx, id, overrides(f));
    href = r.href;
    kind = r.entityType;
  } catch (e) {
    return fail(e);
  }
  refresh(id);
  revalidatePath(href.split("?")[0]!);
  // Bon de commande et demande d'avoir : ouverture de l'entité créée (en brouillon / à envoyer). Maintenance : texte à envoyer soi-même.
  if (kind === "purchase_order" || kind === "credit_request") redirect(href);
  // La page est revalidée (le formulaire disparaît) : la consigne d'envoi est aussi affichée dans l'encart « Validé le … ».
  return {
    status: "success",
    message:
      kind === "maintenance_issue"
        ? "Panne prise en charge : envoyez la demande au prestataire vous-même (texte ci-dessus)."
        : "Demande validée : envoyez-la au prestataire vous-même (texte ci-dessus). Rien n'est modifié dans la maintenance.",
  };
}

export async function discardDraftAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requireAnyPage(DRAFT_PERMS);
  const id = str(f, "id");
  try {
    await discardDraft(s.ctx, id, str(f, "reason"));
  } catch (e) {
    return fail(e);
  }
  refresh(id);
  return { status: "success", message: "Brouillon écarté : il ne sera pas reproposé pour la même situation." };
}
