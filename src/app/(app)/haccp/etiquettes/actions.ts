"use server";
import { uneSeuleFois } from "@/lib/web/une-seule-fois";
import { revalidatePath } from "next/cache";
import { headers } from "next/headers";
import { ZodError } from "zod";
import { refusPrenom, requirePage } from "@/lib/auth/session";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { recalledLotNotice } from "@/lib/services/haccp/haccp-alerts";
import { HaccpError } from "@/lib/haccp/errors";
import {
  cancelKitchenLabel,
  labelsForPrint,
  printKitchenLabel,
  saveShelfLife,
} from "@/lib/services/haccp/kitchen-labels";
import type { FormState } from "@/components/ui/action-form";
import { createPrintToken } from "@/lib/haccp/print-link";
import { publicOrigin } from "@/lib/http/public-origin";
import { avisConservationLongue, type LabelFormat } from "@/lib/haccp/kitchen-labels";
import { asForm, asTexts } from "@/lib/web/action-args";
import { str } from "@/app/(app)/haccp/champ";

/** Résultat d'impression : PDF pour AirPrint, et lien signé pour l'impression directe Brother (Smooth Print). */
export type LabelPrintState = FormState & {
  pdf?: string;
  direct?: string;
  format?: LabelFormat;
  lot?: string;
  dlc?: string;
  /** Lot fournisseur rappelé : avertissement en rouge. */
  recalled?: string | null;
};

function toError(e: unknown): FormState {
  if (e instanceof ZodError)
    return { status: "error", message: [...new Set(e.issues.map((i) => i.message))].slice(0, 3).join(" · ") };
  if (e instanceof HaccpError || e instanceof PermissionDeniedError) return { status: "error", message: e.message };
  console.error("[etiquettes]", e);
  return {
    status: "error",
    message: "Erreur technique : aucune étiquette n'a été enregistrée. Réessayez dans un instant.",
  };
}
const frDay = (iso: string) => iso.split("-").reverse().join("/");

/**
 * Enregistre l'étiquette (lot attribué) et renvoie le PDF à imprimer. Sur la tablette HACCP partagée (compte de
 * l'appareil, sans salarié), le préparateur est obligatoire : c'est lui qui est imprimé, pas « Tablette HACCP ».
 */
export async function printLabelAction(_p: LabelPrintState, f: FormData): Promise<LabelPrintState> {
  f = asForm(f);
  const refus = await refusPrenom("haccp.record");
  if (refus) return { status: "error", message: refus };
  const s = await requirePage("haccp.record");
  return uneSeuleFois(f, s.ctx.userId, async () => {
    if (s.tablet && !str(f, "preparedBy").trim())
      return { status: "error", message: "Touchez le prénom du préparateur." };
    try {
      const r = await printKitchenLabel(s.ctx, {
        establishmentId: str(f, "establishmentId"),
        kind: str(f, "kind") as "production",
        recipeId: str(f, "recipeId"),
        itemId: str(f, "itemId"),
        productLabel: str(f, "productLabel"),
        day: str(f, "day"),
        days: str(f, "days"),
        originalDlc: str(f, "originalDlc"),
        originalDateKind: str(f, "originalDateKind"),
        supplierLot: str(f, "supplierLot"),
        quantity: str(f, "quantity"),
        service: str(f, "service"),
        format: str(f, "format"),
        copies: str(f, "copies"),
        remember: f.get("remember") === "on",
        preparedBy: str(f, "preparedBy"),
        allergens: f.getAll("allergens").map(String),
        noAllergen: f.get("noAllergen") === "on",
      });
      revalidatePath("/haccp", "layout");
      const token = createPrintToken({ org: s.ctx.organizationId, ids: [r.id] });
      return {
        status: "success",
        message: `Lot ${r.lotNumber} · ${r.kind === "decongelation" ? "à consommer jusqu'au" : r.kind === "temoin" ? "à garder jusqu'au" : "DLC"} ${frDay(r.dlc)}${r.capped ? " (date d'origine du fabricant, plus courte)" : ""} · ${r.copies} étiquette${r.copies > 1 ? "s" : ""}${r.passed ? " · Date déjà dépassée : s'il en reste, jetez-le." : ""}`,
        link: `/haccp/etiquettes/pdf?ids=${r.id}`,
        linkLabel: r.id,
        pdf: `/haccp/etiquettes/pdf?ids=${r.id}`,
        direct: `${publicOrigin(await headers())}/api/haccp/etiquettes/brother/${token}/etiquette.pdf`,
        format: r.format,
        lot: r.lotNumber,
        dlc: r.dlc,
        recalled: await recalledLotNotice(s.ctx, str(f, "supplierLot")),
      };
    } catch (e) {
      return toError(e);
    }
  });
}

/** Réimpression directe Brother d'étiquettes déjà enregistrées (lien signé de 10 minutes). */
export async function directReprintAction(ids: string[], copies: number | null): Promise<string | null> {
  ids = asTexts(ids);
  const s = await requirePage("haccp.view");
  const clean = ids.filter((x) => /^[0-9a-f-]{36}$/i.test(x)).slice(0, 100);
  if (!clean.length) return null;
  // Mêmes contrôles que le PDF du navigateur (organisation, établissements accessibles, étiquette non annulée).
  try {
    await labelsForPrint(s.ctx, clean);
  } catch {
    return null;
  }
  const token = createPrintToken({ org: s.ctx.organizationId, ids: clean, copies });
  return `${publicOrigin(await headers())}/api/haccp/etiquettes/brother/${token}/etiquette.pdf`;
}

export async function cancelLabelAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("haccp.manage");
  try {
    await cancelKitchenLabel(s.ctx, str(f, "id"), str(f, "reason"));
  } catch (e) {
    return toError(e);
  }
  revalidatePath("/haccp", "layout");
  return { status: "success", message: "Étiquette annulée (elle reste visible avec le motif)." };
}

export async function saveShelfLifeAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("haccp.manage");
  try {
    await saveShelfLife(
      s.ctx,
      {
        target: str(f, "target") as "recipe",
        id: str(f, "id"),
        days: str(f, "days"),
        storageNote: str(f, "storageNote"),
      },
      undefined,
      f.has("vuDays") ? { days: str(f, "vuDays"), storageNote: str(f, "vuNote") } : null,
    );
  } catch (e) {
    // La ligne reprend la valeur de l'autre personne : un second OK garde alors la sienne en connaissance de cause.
    revalidatePath("/haccp/etiquettes", "layout");
    return toError(e);
  }
  revalidatePath("/haccp/etiquettes", "layout");
  const jours = str(f, "days").trim();
  const avis =
    str(f, "target") === "recipe" && jours
      ? avisConservationLongue(Number(jours), Number(str(f, "vuDays") || Number.NaN))
      : null;
  return { status: "success", message: avis ? `Enregistré. ${avis}` : "Enregistré." };
}
