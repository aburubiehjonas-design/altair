"use server";
import { DomainError } from "@/lib/errors";
import { revalidatePath } from "next/cache";
import { requirePage } from "@/lib/auth/session";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import {
  PHOTO_LOT_MAX_FILES,
  applyPhotoLot,
  planPhotoLot,
  type LotMatch,
} from "@/lib/services/purchasing/product-photo-lot";
import { octetsRecus } from "@/lib/services/core/fichiers-recus";
import { asBoolean, asForm, asTexts } from "@/lib/web/action-args";

export type PlanResult = { ok: true; matches: LotMatch[] } | { ok: false; message: string };
export type ApplyResult =
  | { ok: true; placed: number; skipped: number; failed: { file: string; reason: string }[] }
  | { ok: false; message: string };

const files = (raw: unknown) =>
  (Array.isArray(raw) ? raw : [])
    .filter((x): x is string => typeof x === "string" && x.length <= 300)
    .slice(0, PHOTO_LOT_MAX_FILES);

const hashMap = (raw: unknown): Record<string, string> =>
  raw && typeof raw === "object"
    ? Object.fromEntries(
        Object.entries(raw)
          .filter(([k, v]) => k.length <= 300 && typeof v === "string" && /^[0-9a-f]{64}$/.test(v))
          .slice(0, PHOTO_LOT_MAX_FILES),
      )
    : {};

/** Aperçu du lot (v0.353) : seuls les noms des images et leurs empreintes (doublons, v0.358) partent vers le serveur. */
export async function planPhotoLotAction(
  names: string[],
  replaceOwn: boolean,
  hashes: Record<string, string> = {},
): Promise<PlanResult> {
  replaceOwn = asBoolean(replaceOwn);
  names = asTexts(names);
  const s = await requirePage();
  try {
    return {
      ok: true,
      matches: await planPhotoLot(s.ctx, files(names), replaceOwn === true, undefined, hashMap(hashes)),
    };
  } catch (e) {
    if (e instanceof PermissionDeniedError)
      return { ok: false, message: "Votre accès ne permet pas de changer les produits. Demandez à la direction." };
    if (e instanceof DomainError) return { ok: false, message: e.message };
    console.error("[photos-en-lot] aperçu", e);
    return { ok: false, message: "Erreur technique : l'aperçu n'a pas pu être préparé. Réessayez dans un instant." };
  }
}

/** Une partie des images du lot (moins de 5 Mo par envoi) ; le rapprochement est refait côté serveur. */
export async function applyPhotoLotAction(f: FormData): Promise<ApplyResult> {
  f = asForm(f);
  const s = await requirePage();
  let all: string[] = [];
  try {
    all = files(JSON.parse(String(f.get("all") ?? "[]")));
  } catch {
    return { ok: false, message: "Ces photos n'ont pas pu être lues : rechargez la page, puis recommencez." };
  }
  let overrides: Record<string, string> = {};
  try {
    const raw = JSON.parse(String(f.get("overrides") ?? "{}")) as unknown;
    if (raw && typeof raw === "object")
      overrides = Object.fromEntries(
        Object.entries(raw)
          .filter(([k, v]) => k.length <= 300 && typeof v === "string")
          .slice(0, PHOTO_LOT_MAX_FILES),
      ) as Record<string, string>;
  } catch {
    return { ok: false, message: "Ces photos n'ont pas pu être lues : rechargez la page, puis recommencez." };
  }
  let hashes: Record<string, string> = {};
  try {
    hashes = hashMap(JSON.parse(String(f.get("hashes") ?? "{}")));
  } catch {
    return { ok: false, message: "Ces photos n'ont pas pu être lues : rechargez la page, puis recommencez." };
  }
  const images: { file: string; bytes: Uint8Array }[] = [];
  for (const [k, v] of f.entries())
    if (k.startsWith("img:") && v instanceof File) images.push({ file: k.slice(4), bytes: await octetsRecus(v) });
  try {
    const r = await applyPhotoLot(s.ctx, {
      allFiles: all,
      images,
      replaceOwn: String(f.get("replaceOwn") ?? "") === "1",
      overrides,
      hashes,
    });
    revalidatePath("/achats/mercuriales");
    revalidatePath("/achats/catalogue");
    return { ok: true, placed: r.placed.length, skipped: r.skipped.length, failed: r.failed };
  } catch (e) {
    if (e instanceof PermissionDeniedError)
      return { ok: false, message: "Votre accès ne permet pas de changer les produits. Demandez à la direction." };
    if (e instanceof DomainError) return { ok: false, message: e.message };
    console.error("[photos-en-lot] pose", e);
    return { ok: false, message: "Erreur technique : les photos n'ont pas été posées. Réessayez dans un instant." };
  }
}
