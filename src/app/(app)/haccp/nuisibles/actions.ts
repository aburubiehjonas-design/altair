"use server";
import { revalidatePath } from "next/cache";
import { headers } from "next/headers";
import { requirePage } from "@/lib/auth/session";
import { cancelVisit, recordVisit, renewSignLink, saveContract, setTrapPlan } from "@/lib/services/pest-control";
import type { FormState } from "@/components/ui/action-form";
import { toHygieneError } from "../hygiene-actions";

const str = (f: FormData, k: string) => String(f.get(k) ?? "");
async function signUrl(token: string) {
  const h = await headers();
  const origin = process.env.APP_URL?.replace(/\/$/, "") ?? `${h.get("x-forwarded-proto") ?? "https"}://${h.get("x-forwarded-host") ?? h.get("host")}`;
  return `${origin}/nuisibles/${token}`;
}
const LINK_LABEL = "Lien à ouvrir par le technicien (valable 7 jours, une seule signature) : envoyez-le par SMS ou ouvrez-le sur la tablette.";

export async function saveContractAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage("haccp.manage");
  try {
    const c = await saveContract(s.ctx, str(f, "id") || null, {
      establishmentId: str(f, "establishmentId"), providerName: str(f, "providerName"), certibiocideNumber: str(f, "certibiocideNumber"), contactPhone: str(f, "contactPhone"),
      contactEmail: str(f, "contactEmail"), startsOn: str(f, "startsOn"), endsOn: str(f, "endsOn"), visitsPerYear: str(f, "visitsPerYear"), notes: str(f, "notes"),
    });
    const file = f.get("trapPlan");
    if (file instanceof File && file.size > 0) await setTrapPlan(s.ctx, c.id, { bytes: new Uint8Array(await file.arrayBuffer()), mime: file.type });
  } catch (e) { return toHygieneError(e); }
  revalidatePath("/haccp/nuisibles");
  return { status: "success", message: "Contrat enregistré." };
}

export async function recordVisitAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage("haccp.record");
  const withSignLink = f.get("signLink") === "1";
  let token: string | null;
  try {
    ({ token } = await recordVisit(s.ctx, {
      establishmentId: str(f, "establishmentId"), visitOn: str(f, "visitOn"), kind: str(f, "kind") === "curatif" ? "curatif" : "contrat", technicianName: str(f, "technicianName"),
      activity: str(f, "activity"), pests: f.getAll("pests").map(String), findings: str(f, "findings"), actions: str(f, "actions"), recommendations: str(f, "recommendations"), products: str(f, "products"),
    }, { withSignLink }));
  } catch (e) { return toHygieneError(e); }
  revalidatePath("/haccp", "layout");
  return token ? { status: "success", message: "Passage enregistré.", link: await signUrl(token), linkLabel: LINK_LABEL } : { status: "success", message: "Passage enregistré." };
}

export async function renewSignLinkAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage("haccp.record");
  let token: string;
  try { token = await renewSignLink(s.ctx, str(f, "id")); } catch (e) { return toHygieneError(e); }
  revalidatePath("/haccp/nuisibles");
  return { status: "success", message: "Nouveau lien créé : l'ancien ne marche plus.", link: await signUrl(token), linkLabel: LINK_LABEL };
}

export async function cancelVisitAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage("haccp.manage");
  try { await cancelVisit(s.ctx, str(f, "id"), str(f, "reason")); } catch (e) { return toHygieneError(e); }
  revalidatePath("/haccp/nuisibles");
  return { status: "success", message: "Passage annulé (conservé au registre avec le motif)." };
}
