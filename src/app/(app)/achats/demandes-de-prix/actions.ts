"use server";
import { headers } from "next/headers";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { ZodError } from "zod";
import { requirePage } from "@/lib/auth/session";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { todayParis } from "@/lib/web/scope";
import { deliverAfterResponse } from "@/lib/web/mail-after";
import {
  PriceRequestError, addPriceRequestSupplier, awardPriceRequest, cancelPriceRequest, createPriceRequest, recordPriceAnswer, sendPriceRequest, supplierLink,
} from "@/lib/services/price-requests";
import type { FormState } from "@/components/ui/action-form";

export type LinkState = FormState & { mailto?: string | null };
const str = (f: FormData, k: string) => String(f.get(k) ?? "");
async function origin() {
  const h = await headers();
  return `${h.get("x-forwarded-proto") ?? "https"}://${h.get("x-forwarded-host") ?? h.get("host")}`;
}
function fail(e: unknown): FormState {
  if (e instanceof ZodError) return { status: "error", message: [...new Set(e.issues.map((i) => i.message))].slice(0, 3).join(" · ") };
  if (e instanceof PriceRequestError || e instanceof PermissionDeniedError) return { status: "error", message: e.message };
  console.error("[demandes de prix]", e);
  return { status: "error", message: "Erreur technique : rien n'a été enregistré." };
}
const refresh = () => revalidatePath("/achats/demandes-de-prix", "layout");

/** Création : produits cochés (item:<id> = quantité) et fournisseurs cochés (supplier = id, plusieurs). */
export async function createPriceRequestAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage("purchases.manage");
  const lines = [...f.keys()].filter((k) => k.startsWith("pick:")).map((k) => k.slice(5)).map((itemId) => ({ itemId, amount: str(f, `qty:${itemId}`) || "0" }));
  let id: string;
  try {
    id = await createPriceRequest(s.ctx, { establishmentId: str(f, "establishmentId"), title: str(f, "title"), replyBy: str(f, "replyBy"), neededBy: str(f, "neededBy"), note: str(f, "note"),
      lines, supplierIds: f.getAll("supplier").map(String) }, todayParis());
  } catch (e) { return fail(e); }
  refresh();
  redirect(`/achats/demandes-de-prix/${id}`);
}

export async function sendPriceRequestAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage("purchases.manage");
  let links: Awaited<ReturnType<typeof sendPriceRequest>>;
  try { links = await sendPriceRequest(s.ctx, str(f, "id"), await origin(), { email: str(f, "email") === "1" }); } catch (e) { return fail(e); }
  deliverAfterResponse(s.ctx.organizationId);
  refresh();
  const mailed = links.filter((l) => l.emailed).length;
  return { status: "success", message: mailed === links.length
    ? `Envoyée : ${mailed} e-mail(s) partis par votre boîte d'envoi, avec le lien de réponse de chaque fournisseur.`
    : `Demande prête. ${mailed ? `${mailed} e-mail(s) partis par votre boîte d'envoi. ` : ""}Pour ${links.length - mailed} fournisseur(s), utilisez « Lien de réponse » ci-dessous : e-mail prérempli ou lien à copier.` };
}

export async function supplierLinkAction(_p: LinkState, f: FormData): Promise<LinkState> {
  const s = await requirePage("purchases.manage");
  let l: Awaited<ReturnType<typeof supplierLink>>;
  try { l = await supplierLink(s.ctx, str(f, "id"), str(f, "supplierId"), await origin(), { email: str(f, "email") === "1" }); } catch (e) { return fail(e); }
  if (l.emailed) deliverAfterResponse(s.ctx.organizationId);
  return { status: "success", message: l.emailed ? `E-mail parti à ${l.email} avec un nouveau lien.` : "Nouveau lien prêt (le précédent ne fonctionne plus).", link: l.link, linkLabel: `Lien de réponse de ${l.name} :`, mailto: l.mailto };
}

export async function addSupplierAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage("purchases.manage");
  try { await addPriceRequestSupplier(s.ctx, str(f, "id"), str(f, "supplierId")); } catch (e) { return fail(e); }
  refresh();
  return { status: "success", message: "Fournisseur ajouté : envoyez-lui son lien de réponse." };
}

/** Réponse reçue par téléphone : price:<lineId> = prix HT par unité de stock (vide = ne fournit pas). */
export async function recordAnswerAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage("purchases.manage");
  const prices = Object.fromEntries([...f.keys()].filter((k) => k.startsWith("price:")).map((k) => [k.slice(6), str(f, k)]));
  try { await recordPriceAnswer(s.ctx, str(f, "id"), str(f, "supplierId"), prices); } catch (e) { return fail(e); }
  refresh();
  return { status: "success", message: "Réponse enregistrée : le comparatif est à jour." };
}

export async function awardAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage("purchases.manage");
  let n: number;
  try { n = (await awardPriceRequest(s.ctx, str(f, "id"), { plan: str(f, "plan") as "par_ligne", expectedDate: str(f, "expectedDate") }, todayParis())).orders.length; } catch (e) { return fail(e); }
  refresh();
  revalidatePath("/achats/commandes");
  return { status: "success", message: `${n} bon(s) de commande créé(s) en brouillon : vérifiez-les puis envoyez-les.` };
}

export async function cancelAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage("purchases.manage");
  try { await cancelPriceRequest(s.ctx, str(f, "id")); } catch (e) { return fail(e); }
  refresh();
  return { status: "success", message: "Demande annulée : les liens des fournisseurs ne fonctionnent plus." };
}
