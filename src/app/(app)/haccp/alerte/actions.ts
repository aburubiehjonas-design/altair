"use server";
import { uneSeuleFois } from "@/lib/web/une-seule-fois";
import { revalidatePath } from "next/cache";
import { ZodError } from "zod";
import { refusPrenom, requirePage } from "@/lib/auth/session";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { HaccpError } from "@/lib/haccp/errors";
import { startSupplierRecall, startTiacSuspicion } from "@/lib/services/haccp/haccp-alerts";
import { asForm } from "@/lib/web/action-args";

export type AlertItem = { title: string; detail: string };
export type AlertState = {
  status: "idle" | "success" | "error";
  message: string | null;
  steps: string[];
  items: AlertItem[];
};
const idleState: AlertState = { status: "idle", message: null, steps: [], items: [] };
const str = (f: FormData, k: string) => String(f.get(k) ?? "");
const fr = (iso: string) => iso.split("-").reverse().join("/");
const at = (d: Date) => d.toLocaleString("fr-FR", { timeZone: "Europe/Paris", dateStyle: "short", timeStyle: "short" });
function fail(e: unknown): AlertState {
  if (e instanceof ZodError)
    return { ...idleState, status: "error", message: e.issues[0]?.message ?? "Saisie invalide." };
  if (e instanceof HaccpError || e instanceof PermissionDeniedError)
    return { ...idleState, status: "error", message: e.message };
  console.error("[haccp alerte]", e);
  return {
    ...idleState,
    status: "error",
    message: "Erreur technique : rien n'a été enregistré. Réessayez dans un instant.",
  };
}

/** Rappel ou retrait fournisseur : un écart par site concerné. */
export async function supplierRecallAction(_p: AlertState, f: FormData): Promise<AlertState> {
  f = asForm(f);
  const refus = await refusPrenom("haccp.record");
  if (refus) return { ...idleState, status: "error", message: refus };
  const s = await requirePage("haccp.record");
  try {
    const r = await uneSeuleFois(f, s.ctx.userId, () =>
      startSupplierRecall(s.ctx, {
        establishmentIds: f.getAll("establishmentId").map(String),
        fallbackEstablishmentId: str(f, "fallbackId") || null,
        product: str(f, "product"),
        lot: str(f, "lot"),
        supplier: str(f, "supplier"),
        reason: str(f, "reason"),
      }),
    );
    revalidatePath("/haccp/actions-correctives");
    const items: AlertItem[] = [
      ...r.found.preparations.map((p) => ({
        title: `${p.productLabel} · ${p.lotNumber}`,
        detail: `${p.establishmentName}, faite le ${at(new Date(p.producedAt))}, DLC ${fr(p.dlc)}${p.link === "lot" ? "" : " (à vérifier)"}`,
      })),
      ...r.found.lots
        .filter((l) => !l.closedReason)
        .map((l) => ({ title: `${l.item} · lot ${l.lotNumber ?? "—"}`, detail: `${l.establishmentName}, en stock` })),
    ];
    return {
      status: "success",
      message: `Écart ouvert : ${r.opened.map((o) => o.establishmentName).join(", ")}.`,
      steps: [...r.steps],
      items,
    };
  } catch (e) {
    return fail(e);
  }
}

/** Suspicion de TIAC : un écart sur le site, plats témoins listés. */
export async function tiacAction(_p: AlertState, f: FormData): Promise<AlertState> {
  f = asForm(f);
  const refus = await refusPrenom("haccp.record");
  if (refus) return { ...idleState, status: "error", message: refus };
  const s = await requirePage("haccp.record");
  try {
    const r = await uneSeuleFois(f, s.ctx.userId, () =>
      startTiacSuspicion(s.ctx, {
        establishmentId: str(f, "establishmentId"),
        mealDate: str(f, "mealDate"),
        dishes: str(f, "dishes"),
        sickCount: str(f, "sickCount"),
        symptoms: str(f, "symptoms"),
      }),
    );
    revalidatePath("/haccp/actions-correctives");
    const items: AlertItem[] = [
      ...r.witnesses.map((w) => ({
        title: `Plat témoin : ${w.productLabel} · ${w.lotNumber}`,
        detail: `Prélevé le ${at(new Date(w.producedAt))} : à garder au froid`,
      })),
      ...r.productions.map((p) => ({
        title: `${p.productLabel} · ${p.lotNumber}`,
        detail: `Faite le ${at(new Date(p.producedAt))}, DLC ${fr(p.dlc)}`,
      })),
    ];
    // C01-074 : l'absence de plat témoin se dit à l'écran, pas seulement dans l'écart.
    const sansTemoin = r.witnesses.length ? "" : " Aucun plat témoin étiqueté dans ALTAIR pour ces jours.";
    return {
      status: "success",
      message: `Écart ouvert : ${r.establishmentName}.${sansTemoin}`,
      steps: [...r.steps],
      items,
    };
  } catch (e) {
    return fail(e);
  }
}
