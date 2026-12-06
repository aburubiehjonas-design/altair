"use server";
import { notFound } from "next/navigation";
import { revalidatePath } from "next/cache";
import { ZodError } from "zod";
import { requestMeta, requirePage } from "@/lib/auth/session";
import { PlatformAccessError, PlatformActionError } from "@/lib/services/platform";
import { type CatalogItemInput, createCatalogItem, deleteCatalogItem, importCatalog, platformPurchasingRole, setCatalogItemHidden, setCatalogManager, updateCatalogItem } from "@/lib/services/platform-catalog";
import type { FormState } from "@/components/ui/action-form";

/** Chaque action relit le droit en base (super-administrateur ou responsable des achats) ; sinon « introuvable ». */
async function manager() {
  const s = await requirePage();
  if (!(await platformPurchasingRole(s.user.id))) notFound();
  return { userId: s.user.id, meta: { ip: (await requestMeta()).ip } };
}
function fail(e: unknown): FormState {
  if (e instanceof PlatformAccessError) notFound();
  if (e instanceof PlatformActionError) return { status: "error", message: e.message };
  if (e instanceof ZodError) return { status: "error", message: e.issues[0]?.message ?? "Saisie invalide." };
  console.error("[base achats]", e);
  return { status: "error", message: "Erreur technique : rien n'a été modifié." };
}
const done = (message: string): FormState => { revalidatePath("/plateforme/achats"); return { status: "success", message }; };
const values = (f: FormData): CatalogItemInput => ({ name: String(f.get("name") ?? ""), unit: String(f.get("unit") ?? "") as CatalogItemInput["unit"], category: String(f.get("category") ?? "food") as CatalogItemInput["category"], family: String(f.get("family") ?? ""), packLabel: String(f.get("packLabel") ?? ""), packSize: String(f.get("packSize") ?? "") });
const restos = (n: number) => (n ? ` ${n} restaurant${n > 1 ? "s" : ""} mis à jour.` : "");

export async function createCatalogItemAction(_p: FormState, f: FormData): Promise<FormState> {
  const a = await manager();
  try { const r = await createCatalogItem(a.userId, values(f), a.meta); return done(`Produit ajouté à la base.${restos(r.restaurants)}`); } catch (e) { return fail(e); }
}
export async function updateCatalogItemAction(_p: FormState, f: FormData): Promise<FormState> {
  const a = await manager();
  try { const r = await updateCatalogItem(a.userId, String(f.get("id") ?? ""), values(f), a.meta); return done(`Produit modifié.${restos(r.restaurants)}`); } catch (e) { return fail(e); }
}
export async function setCatalogItemHiddenAction(_p: FormState, f: FormData): Promise<FormState> {
  const a = await manager();
  const hidden = f.get("hidden") === "1";
  try { await setCatalogItemHidden(a.userId, String(f.get("id") ?? ""), hidden, a.meta); return done(hidden ? "Masqué : plus proposé aux nouveaux abonnés." : "De nouveau proposé aux nouveaux abonnés."); } catch (e) { return fail(e); }
}
export async function deleteCatalogItemAction(_p: FormState, f: FormData): Promise<FormState> {
  const a = await manager();
  try { const r = await deleteCatalogItem(a.userId, String(f.get("id") ?? ""), a.meta); return done(`Produit supprimé de la base.${r.restaurants ? ` Retiré chez ${r.restaurants} restaurant${r.restaurants > 1 ? "s" : ""} qui ne l'utilisaient pas.` : ""}`); } catch (e) { return fail(e); }
}
export async function importCatalogAction(_p: FormState, f: FormData): Promise<FormState> {
  const a = await manager();
  const list = f.getAll("files").filter((x): x is File => x instanceof File && x.size > 0).slice(0, 5);
  if (!list.length) return { status: "error", message: "Choisissez au moins un fichier (export produits, références ou articles)." };
  if (list.some((x) => x.size > 10 * 1024 * 1024)) return { status: "error", message: "Fichier trop lourd (10 Mo au plus)." };
  try {
    const files = await Promise.all(list.map(async (x) => ({ name: x.name, bytes: new Uint8Array(await x.arrayBuffer()) })));
    const r = await importCatalog(a.userId, files, { replace: f.get("replace") === "1", fileName: list.map((x) => x.name).join(" + ") }, a.meta);
    return done(`${r.created} produit${r.created > 1 ? "s" : ""} ajouté${r.created > 1 ? "s" : ""}, ${r.updated} mis à jour, ${r.removed} supprimé${r.removed > 1 ? "s" : ""}. Restaurants : ${r.restaurantsAdded} ajouts, ${r.restaurantsUpdated} mises à jour, ${r.restaurantsRemoved} retraits.`);
  } catch (e) { return fail(e); }
}
export async function setCatalogManagerAction(_p: FormState, f: FormData): Promise<FormState> {
  const a = await manager();
  const on = f.get("on") === "1";
  try { await setCatalogManager(a.userId, String(f.get("email") ?? ""), on, a.meta); return done(on ? "Responsable des achats ajouté : il gère la base Achats, rien d'autre." : "Accès à la base Achats retiré."); } catch (e) { return fail(e); }
}
