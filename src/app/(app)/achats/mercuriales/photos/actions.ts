"use server";
import { revalidatePath } from "next/cache";
import { requirePage } from "@/lib/auth/session";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { PHOTO_LOT_MAX_FILES, applyPhotoLot, planPhotoLot, type LotMatch } from "@/lib/services/product-photo-lot";

export type PlanResult = { ok: true; matches: LotMatch[] } | { ok: false; message: string };
export type ApplyResult = { ok: true; placed: number; failed: { file: string; reason: string }[] } | { ok: false; message: string };

const files = (raw: unknown) => (Array.isArray(raw) ? raw : []).filter((x): x is string => typeof x === "string" && x.length <= 300).slice(0, PHOTO_LOT_MAX_FILES);

/** Aperçu du lot (v0.353) : seuls les noms des images partent vers le serveur. */
export async function planPhotoLotAction(names: string[], replaceOwn: boolean): Promise<PlanResult> {
  const s = await requirePage();
  try {
    return { ok: true, matches: await planPhotoLot(s.ctx, files(names), replaceOwn === true) };
  } catch (e) {
    if (e instanceof PermissionDeniedError) return { ok: false, message: "Vous n'avez pas le droit de modifier les produits." };
    console.error("[photos-en-lot] aperçu", e);
    return { ok: false, message: "Erreur technique : l'aperçu n'a pas pu être préparé." };
  }
}

/** Une partie des images du lot (moins de 5 Mo par envoi) ; le rapprochement est refait côté serveur. */
export async function applyPhotoLotAction(f: FormData): Promise<ApplyResult> {
  const s = await requirePage();
  let all: string[] = [];
  try { all = files(JSON.parse(String(f.get("all") ?? "[]"))); } catch { return { ok: false, message: "Lot illisible." }; }
  const images: { file: string; bytes: Uint8Array }[] = [];
  for (const [k, v] of f.entries()) if (k.startsWith("img:") && v instanceof File) images.push({ file: k.slice(4), bytes: new Uint8Array(await v.arrayBuffer()) });
  try {
    const r = await applyPhotoLot(s.ctx, { allFiles: all, images, replaceOwn: String(f.get("replaceOwn") ?? "") === "1" });
    revalidatePath("/achats/mercuriales");
    revalidatePath("/achats/catalogue");
    return { ok: true, placed: r.placed.length, failed: r.failed };
  } catch (e) {
    if (e instanceof PermissionDeniedError) return { ok: false, message: "Vous n'avez pas le droit de modifier les produits." };
    console.error("[photos-en-lot] pose", e);
    return { ok: false, message: "Erreur technique : les photos n'ont pas été posées." };
  }
}
