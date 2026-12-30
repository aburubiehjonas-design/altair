"use server";
import { DomainError } from "@/lib/errors";
import { revalidatePath } from "next/cache";
import { ZodError } from "zod";
import { requirePage } from "@/lib/auth/session";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { SharedSettingError } from "@/lib/services/core/scope";
import {
  FamilySettingsError,
  createFamily,
  deleteFamily,
  renameFamily,
  saveFamilyOrder,
  setFamilyIcon,
  setFamilyImage,
} from "@/lib/services/purchasing/purchase-families";
import { octetsRecus } from "@/lib/services/core/fichiers-recus";
import { asForm, asText, asTexts } from "@/lib/web/action-args";

export type FamilyActionResult = { ok: true; message?: string } | { ok: false; message: string };

async function run(label: string, task: () => Promise<string | void>): Promise<FamilyActionResult> {
  try {
    const message = await task();
    revalidatePath("/achats/mercuriales", "layout");
    revalidatePath("/achats/catalogue");
    return { ok: true, ...(message ? { message } : {}) };
  } catch (e) {
    if (e instanceof SharedSettingError) return { ok: false, message: e.message };
    if (e instanceof PermissionDeniedError)
      return { ok: false, message: "Votre accès ne permet pas de changer les catégories. Demandez à la direction." };
    if (e instanceof DomainError) return { ok: false, message: e.message };
    if (e instanceof ZodError)
      return { ok: false, message: "Une case n'a pas pu être lue : rechargez la page, puis recommencez." };
    console.error(`[categories] ${label}`, e);
    return { ok: false, message: "Erreur technique : rien n'a été enregistré. Réessayez dans un instant." };
  }
}

const text = (v: unknown, max = 120) => (typeof v === "string" ? v.slice(0, max) : "");

export async function saveFamilyOrderAction(order: string[]): Promise<FamilyActionResult> {
  order = asTexts(order);
  const s = await requirePage();
  return run("ordre", async () => {
    await saveFamilyOrder(
      s.ctx,
      (Array.isArray(order) ? order : []).map((f) => text(f)),
    );
  });
}

export async function renameFamilyAction(from: string, to: string): Promise<FamilyActionResult> {
  to = asText(to);
  from = asText(from);
  const s = await requirePage();
  return run("renommer", async () => {
    const r = await renameFamily(s.ctx, { from: text(from), to: text(to) });
    return `${r.products} produit${r.products > 1 ? "s" : ""} ${r.merged ? "regroupé" : "renommé"}${r.products > 1 ? "s" : ""} dans « ${r.family} ».`;
  });
}

export async function setFamilyIconAction(family: string, icon: string): Promise<FamilyActionResult> {
  icon = asText(icon);
  family = asText(family);
  const s = await requirePage();
  return run("icône", async () => {
    await setFamilyIcon(s.ctx, { family: text(family), icon: text(icon, 60) });
  });
}

export async function setFamilyImageAction(f: FormData): Promise<FamilyActionResult> {
  f = asForm(f);
  const s = await requirePage();
  const file = f.get("image");
  if (!(file instanceof File)) return { ok: false, message: "Choisissez une image." };
  const bytes = await octetsRecus(file);
  return run("image", async () => {
    await setFamilyImage(s.ctx, { family: text(f.get("family")), bytes });
  });
}

export async function createFamilyAction(name: string): Promise<FamilyActionResult> {
  name = asText(name);
  const s = await requirePage();
  return run("ajouter", async () => {
    const r = await createFamily(s.ctx, { name: text(name) });
    return `Catégorie « ${r.family} » ajoutée.`;
  });
}

export async function deleteFamilyAction(family: string, to: string): Promise<FamilyActionResult> {
  to = asText(to);
  family = asText(family);
  const s = await requirePage();
  return run("supprimer", async () => {
    const r = await deleteFamily(s.ctx, { family: text(family), to: text(to) });
    return r.products
      ? `Catégorie « ${r.family} » supprimée : ${r.products} produit${r.products > 1 ? "s" : ""} déplacé${r.products > 1 ? "s" : ""} dans « ${r.to} ».`
      : `Catégorie « ${r.family} » supprimée.`;
  });
}
