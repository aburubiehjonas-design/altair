"use client";
/** Photos par lot : images lues, rapprochement avec les produits, choix faits dans l'aperçu et envoi. */
import { useEffect, useMemo, useState } from "react";
import { PHOTO_LOT_BATCH_BYTES, type LotMatch, type SetAside } from "@/lib/services/purchasing/product-photo-lot-rules";
import { applyPhotoLotAction, planPhotoLotAction } from "./actions";
import { mimeOf, readImages, shortName, type Img as Photo } from "./lot-lecture";

export const STATUS: Record<LotMatch["status"], { label: string; tone: "success" | "warning" | "neutral" | "danger" }> =
  {
    place: { label: "Sera posée", tone: "success" },
    photo_restaurant: { label: "Votre photo est gardée", tone: "neutral" },
    aucun_produit: { label: "Aucun produit à ce nom", tone: "warning" },
    plusieurs: { label: "Plusieurs produits possibles", tone: "warning" },
    doublon: { label: "En double : pas posée", tone: "neutral" },
    deja_en_place: { label: "Déjà en place : pas reposée", tone: "neutral" },
  };

export type Product = { id: string; name: string; photo: "aucune" | "lot" | "restaurant" };
export const SKIP = "skip";

export type Lot = ReturnType<typeof useLot>;

export function useLot(products: Product[]) {
  const [imgs, setImgs] = useState<Photo[]>([]);
  const [plan, setPlan] = useState<LotMatch[] | null>(null);
  const [replaceOwn, setReplaceOwn] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  /** Images du fichier déposé qui ne peuvent pas être posées, chacune avec sa raison. */
  const [aside, setAside] = useState<SetAside[]>([]);
  /** Choix faits dans l'aperçu (v0.358) : fichier → produit choisi (« Changer », « Déposer quand même ») ou « ne pas poser ». */
  const [overrides, setOverrides] = useState<Record<string, string>>({});
  const [editing, setEditing] = useState<string | null>(null);
  const productById = useMemo(() => new Map(products.map((p) => [p.id, p])), [products]);
  const productByName = useMemo(() => new Map(products.map((p) => [p.name.toLowerCase(), p])), [products]);
  const [taken, setTaken] = useState<string | null>(null);
  /** Produit déjà visé par une autre image de l'aperçu (jamais deux images pour un produit). */
  const targetedBy = (itemId: string, except: string) =>
    plan?.find(
      (m) =>
        m.file !== except &&
        overrides[m.file] !== SKIP &&
        (overrides[m.file] ? overrides[m.file] === itemId : m.status === "place" && m.itemId === itemId),
    )?.file ?? null;
  const setChoice = (file: string, value: string | null) =>
    setOverrides((o) => {
      const n = { ...o };
      if (value === null) delete n[file];
      else n[file] = value;
      return n;
    });
  const [done, setDone] = useState<{
    placed: number;
    skipped: number;
    failed: { file: string; reason: string }[];
  } | null>(null);
  useEffect(() => () => imgs.forEach((i) => URL.revokeObjectURL(i.url)), [imgs]);
  const byPath = useMemo(() => new Map(imgs.map((i) => [i.path, i])), [imgs]);

  const preview = async (list: Photo[], own: boolean) => {
    // Nouvel essai : l'erreur du précédent ne reste pas affichée au-dessus d'un aperçu juste (C12-138).
    setError(null);
    setBusy("Rapprochement avec vos produits…");
    const r = await planPhotoLotAction(
      list.map((i) => i.path),
      own,
      Object.fromEntries(list.map((i) => [i.path, i.sha])),
    ).catch(() => ({ ok: false as const, message: "Serveur injoignable : réessayez." }));
    setBusy(null);
    if (r.ok) setPlan(r.matches);
    else setError(r.message);
  };
  const choose = async (list: FileList | null) => {
    if (!list?.length) return;
    setError(null);
    setDone(null);
    setPlan(null);
    setAside([]);
    setOverrides({});
    setEditing(null);
    setBusy("Lecture du ZIP…");
    let read: Photo[] = [];
    try {
      const r = await readImages(list);
      read = r.images;
      setAside(r.aside);
      if (!read.length && r.aside.length) {
        setBusy(null);
        setImgs([]);
        return;
      }
    } catch {
      setBusy(null);
      setError("Ce fichier ne s'ouvre pas : déposez un ZIP d'images WebP, JPEG ou PNG.");
      return;
    }
    setImgs(read);
    if (!read.length) {
      setBusy(null);
      setError("Aucune image WebP, JPEG ou PNG dans ce fichier.");
      return;
    }
    await preview(read, replaceOwn);
  };
  const chosenOf = (m: LotMatch) => {
    const o = overrides[m.file];
    return o && o !== SKIP ? (productById.get(o) ?? null) : null;
  };
  const willPlace = (m: LotMatch) => (overrides[m.file] === SKIP ? false : chosenOf(m) ? true : m.status === "place");
  const toPlace = plan?.filter(willPlace) ?? [];
  const apply = async () => {
    setError(null);
    const all = imgs.map((i) => i.path);
    const batches: Photo[][] = [[]];
    let size = 0;
    for (const m of toPlace) {
      const img = byPath.get(m.file);
      if (!img) continue;
      if (size + img.bytes.length > PHOTO_LOT_BATCH_BYTES && batches.at(-1)!.length) {
        batches.push([]);
        size = 0;
      }
      batches.at(-1)!.push(img);
      size += img.bytes.length;
    }
    let placed = 0,
      skipped = 0;
    const failed: { file: string; reason: string }[] = [];
    for (const [n, batch] of batches.entries()) {
      setBusy(
        `Pose des photos… ${placed} / ${toPlace.length}${batches.length > 1 ? ` (envoi ${n + 1} sur ${batches.length})` : ""}`,
      );
      const fd = new FormData();
      fd.set("all", JSON.stringify(all));
      fd.set("replaceOwn", replaceOwn ? "1" : "");
      fd.set("overrides", JSON.stringify(overrides));
      fd.set("hashes", JSON.stringify(Object.fromEntries(imgs.map((i) => [i.path, i.sha]))));
      for (const i of batch)
        fd.append(`img:${i.path}`, new File([i.bytes as BlobPart], i.path.split("/").pop()!, { type: mimeOf(i.path) }));
      const r = await applyPhotoLotAction(fd).catch(() => ({
        ok: false as const,
        message: "Serveur injoignable pendant l'envoi : relancez, les photos déjà posées sont gardées.",
      }));
      if (!r.ok) {
        setError(r.message);
        break;
      }
      placed += r.placed;
      skipped += r.skipped;
      failed.push(...r.failed);
    }
    setBusy(null);
    setDone({ placed, skipped, failed });
    setPlan(null);
    setOverrides({});
    setEditing(null);
  };

  const counts = plan
    ? (Object.fromEntries(
        (Object.keys(STATUS) as LotMatch["status"][]).map((k) => [k, plan.filter((m) => m.status === k).length]),
      ) as Record<LotMatch["status"], number>)
    : null;
  /** « Remplacer aussi mes photos » : l'aperçu affiché est refait avec ce choix. */
  const changerRemplacement = (own: boolean) => {
    setReplaceOwn(own);
    if (imgs.length && plan) void preview(imgs, own);
  };
  /** « Changer » ou « Fermer » : le refus affiché pour une autre image ne la suit pas (C12-138). */
  const changer = (file: string) => {
    setTaken(null);
    setEditing(editing === file ? null : file);
  };
  /** Nom tapé pour une image : retenu dès qu'il désigne un produit que rien d'autre ne vise. */
  const viser = (m: LotMatch, saisi: string) => {
    const p = productByName.get(saisi.trim().toLowerCase());
    if (!p) return;
    const other = targetedBy(p.id, m.file);
    if (other) {
      setTaken(`« ${p.name} » reçoit déjà ${shortName(other)} : choisissez « Ne pas poser » sur cette image d'abord.`);
      return;
    }
    setTaken(null);
    setChoice(m.file, p.id);
    setEditing(null);
  };

  return {
    plan,
    replaceOwn,
    changerRemplacement,
    busy,
    error,
    aside,
    overrides,
    editing,
    setEditing,
    taken,
    setTaken,
    setChoice,
    done,
    byPath,
    choose,
    chosenOf,
    willPlace,
    toPlace,
    apply,
    viser,
    changer,
    counts,
  };
}
