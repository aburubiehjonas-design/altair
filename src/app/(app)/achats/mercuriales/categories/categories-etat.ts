"use client";
/** Catégories de produits : ordre, noms, icônes et suppression, chacun enregistré aussitôt. */
import { useRef, useState, useTransition } from "react";
import { useChanged } from "@/lib/react/use-changed";
import { useRouter } from "next/navigation";
import { cleNom } from "@/lib/format/sans-accent";
import { estMessageCoupure, gesteSansCoupure } from "@/lib/web/coupure-reseau";
import { FAMILY_IMAGE_SIZE, NO_FAMILY, moveFamily } from "@/lib/purchasing/family-settings";
import { decodePhoto } from "@/lib/web/shrink-photo";
import {
  createFamilyAction,
  deleteFamilyAction,
  renameFamilyAction,
  saveFamilyOrderAction,
  setFamilyIconAction,
  setFamilyImageAction,
  type FamilyActionResult,
} from "./actions";

export type Row = { family: string; count: number; visual: string; icon: string; custom: boolean };

/**
 * Ramène une image à la taille d'une icône (128 × 128, carrée, centrée et rognée) dans le navigateur, avant l'envoi.
 * WebP si le navigateur sait l'écrire, sinon PNG.
 */
async function toIconImage(file: File, size = FAMILY_IMAGE_SIZE): Promise<Blob> {
  const bitmap = await decodePhoto(file);
  const side = Math.min(bitmap.width, bitmap.height);
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const g = canvas.getContext("2d");
  if (!g) throw new Error("canvas");
  g.imageSmoothingQuality = "high";
  g.drawImage(bitmap.image, (bitmap.width - side) / 2, (bitmap.height - side) / 2, side, side, 0, 0, size, size);
  bitmap.free();
  const as = (type: string) => new Promise<Blob | null>((ok) => canvas.toBlob(ok, type, 0.9));
  const webp = await as("image/webp");
  const blob = webp?.type === "image/webp" ? webp : await as("image/png");
  if (!blob) throw new Error("image");
  return blob;
}

export type Categories = ReturnType<typeof useCategories>;

export function useCategories(rows: Row[], canDelete: boolean) {
  const router = useRouter();
  const [order, setOrder] = useState(rows);
  const [editing, setEditing] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [msg, setMsg] = useState<{ tone: "success" | "danger"; text: string } | null>(null);
  const [pending, start] = useTransition();
  const [adding, setAdding] = useState("");
  const [removing, setRemoving] = useState<string | null>(null);
  const [target, setTarget] = useState("");
  const fileFor = useRef<string | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  if (useChanged(rows)) setOrder(rows);

  const done = (r: FamilyActionResult) => {
    setMsg(r.ok ? (r.message ? { tone: "success", text: r.message } : null) : { tone: "danger", text: r.message });
    // Coupure ou refus : l'ordre affiché redevient celui qui est enregistré.
    if (!r.ok) setOrder(rows);
    // Sans réseau, actualiser remplaçait la page par l'écran d'erreur du navigateur, travail en cours perdu (C14-194).
    if (!estMessageCoupure(r.message)) router.refresh();
  };
  const move = (i: number, d: -1 | 1) => {
    const next = moveFamily(order, i, d);
    setOrder(next);
    start(async () => done(await gesteSansCoupure(saveFamilyOrderAction(next.map((r) => r.family)))));
  };
  const rename = (from: string) => {
    const to = name.trim();
    setEditing(null);
    if (!to || to === from) return;
    // Nom d'une autre catégorie : les deux seraient regroupées sans retour. Le panneau de suppression le demande d'abord.
    const other = rows.find((r) => r.family !== from && cleNom(r.family) === cleNom(to));
    if (other && canDelete) {
      setRemoving(from);
      setTarget(other.family);
      setMsg({
        tone: "danger",
        text: `« ${other.family} » existe déjà. Pour y regrouper les produits, supprimez « ${from} » ci-dessous.`,
      });
      return;
    }
    start(async () => done(await gesteSansCoupure(renameFamilyAction(from, to))));
  };
  const add = () => {
    const n = adding.trim();
    if (!n) return;
    start(async () => {
      const r = await gesteSansCoupure(createFamilyAction(n));
      if (r.ok) setAdding("");
      done(r);
    });
  };
  // v0.419 : catégories proposées (Vins et champagne, Consommables…) ajoutées en un clic, avec leur icône.
  const addPreset = (n: string) => start(async () => done(await gesteSansCoupure(createFamilyAction(n))));
  const askRemove = (r: Row) => {
    setRemoving(r.family);
    setTarget(r.count ? "" : NO_FAMILY);
  };
  const remove = (family: string) => {
    if (!target) return;
    setRemoving(null);
    start(async () => done(await gesteSansCoupure(deleteFamilyAction(family, target))));
  };
  const pickImage = (family: string) => {
    fileFor.current = family;
    fileInput.current?.click();
  };
  const onFile = async (file: File | undefined) => {
    const family = fileFor.current;
    if (fileInput.current) fileInput.current.value = "";
    if (!file || !family) return;
    let blob: Blob;
    try {
      blob = await toIconImage(file);
    } catch {
      setMsg({ tone: "danger", text: "Image illisible : choisissez un fichier PNG, JPEG ou WebP." });
      return;
    }
    const f = new FormData();
    f.set("family", family);
    f.set("image", new File([blob], `categorie.${blob.type === "image/webp" ? "webp" : "png"}`, { type: blob.type }));
    start(async () => done(await gesteSansCoupure(setFamilyImageAction(f))));
  };
  /** Icône choisie dans la liste ; vide : retour à l'icône automatique. */
  const setIcon = (family: string, icon: string) =>
    start(async () => done(await gesteSansCoupure(setFamilyIconAction(family, icon))));
  return {
    order,
    editing,
    setEditing,
    name,
    setName,
    msg,
    pending,
    adding,
    setAdding,
    removing,
    setRemoving,
    target,
    setTarget,
    fileInput,
    move,
    rename,
    add,
    addPreset,
    askRemove,
    remove,
    pickImage,
    onFile,
    setIcon,
  };
}
