"use client";
import { useEffect, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Check, ChevronLeft, ChevronRight, ImagePlus, Pencil, RotateCcw, X } from "lucide-react";
import { ProductThumb } from "@/components/purchasing/module-header";
import { IconPicker } from "@/components/ui/icon-picker";
import { Alert } from "@/components/ui/primitives";
import { FAMILY_IMAGE_SIZE, moveFamily } from "@/lib/purchasing/family-settings";
import { renameFamilyAction, saveFamilyOrderAction, setFamilyIconAction, setFamilyImageAction, type FamilyActionResult } from "./actions";

type Row = { family: string; count: number; visual: string; icon: string; custom: boolean };

/**
 * Ramène une image à la taille d'une icône (128 × 128, carrée, centrée et rognée) dans le navigateur, avant l'envoi.
 * WebP si le navigateur sait l'écrire, sinon PNG.
 */
export async function toIconImage(file: File, size = FAMILY_IMAGE_SIZE): Promise<Blob> {
  const bitmap = await createImageBitmap(file);
  const side = Math.min(bitmap.width, bitmap.height);
  const canvas = document.createElement("canvas");
  canvas.width = size; canvas.height = size;
  const g = canvas.getContext("2d");
  if (!g) throw new Error("canvas");
  g.imageSmoothingQuality = "high";
  g.drawImage(bitmap, (bitmap.width - side) / 2, (bitmap.height - side) / 2, side, side, 0, 0, size, size);
  bitmap.close();
  const as = (type: string) => new Promise<Blob | null>((ok) => canvas.toBlob(ok, type, 0.9));
  const webp = await as("image/webp");
  const blob = webp?.type === "image/webp" ? webp : await as("image/png");
  if (!blob) throw new Error("image");
  return blob;
}

export function CategoriesEditor({ rows, icons }: { rows: Row[]; icons: readonly string[] }) {
  const router = useRouter();
  const [order, setOrder] = useState(rows);
  const [editing, setEditing] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [msg, setMsg] = useState<{ tone: "success" | "danger"; text: string } | null>(null);
  const [pending, start] = useTransition();
  const fileFor = useRef<string | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  useEffect(() => { setOrder(rows); }, [rows]);

  const done = (r: FamilyActionResult) => {
    setMsg(r.ok ? (r.message ? { tone: "success", text: r.message } : null) : { tone: "danger", text: r.message });
    router.refresh();
  };
  const move = (i: number, d: -1 | 1) => {
    const next = moveFamily(order, i, d);
    setOrder(next);
    start(async () => done(await saveFamilyOrderAction(next.map((r) => r.family))));
  };
  const rename = (from: string) => {
    const to = name.trim();
    setEditing(null);
    if (!to || to === from) return;
    start(async () => done(await renameFamilyAction(from, to)));
  };
  const pickImage = (family: string) => { fileFor.current = family; fileInput.current?.click(); };
  const onFile = async (file: File | undefined) => {
    const family = fileFor.current;
    if (fileInput.current) fileInput.current.value = "";
    if (!file || !family) return;
    let blob: Blob;
    try { blob = await toIconImage(file); } catch { setMsg({ tone: "danger", text: "Image illisible : choisissez un fichier PNG, JPEG ou WebP." }); return; }
    const f = new FormData();
    f.set("family", family);
    f.set("image", new File([blob], `categorie.${blob.type === "image/webp" ? "webp" : "png"}`, { type: blob.type }));
    start(async () => done(await setFamilyImageAction(f)));
  };

  return (
    <div aria-busy={pending} data-categories-editor>
      {msg && <div className="mb-4"><Alert tone={msg.tone} title={msg.text} /></div>}
      <input ref={fileInput} type="file" accept="image/png,image/jpeg,image/webp" className="sr-only" tabIndex={-1} aria-hidden onChange={(e) => onFile(e.target.files?.[0])} />
      <ol className="grid grid-cols-[repeat(auto-fill,minmax(11.5rem,1fr))] gap-3" aria-label="Catégories, de gauche à droite">
        {order.map((r, i) => (
          <li key={r.family} className="flex flex-col items-center gap-2 rounded-2xl border border-border bg-surface p-3 shadow-xs" data-category={r.family}>
            <div className="flex w-full items-center justify-between">
              <button type="button" onClick={() => move(i, -1)} disabled={pending || i === 0} aria-label={`Déplacer ${r.family} à gauche`}
                className="grid h-10 w-10 place-items-center rounded-full text-muted hover:bg-surface-2 hover:text-fg disabled:opacity-30 touch-manipulation"><ChevronLeft className="h-5 w-5" /></button>
              <ProductThumb src={r.visual} size="md" />
              <button type="button" onClick={() => move(i, 1)} disabled={pending || i === order.length - 1} aria-label={`Déplacer ${r.family} à droite`}
                className="grid h-10 w-10 place-items-center rounded-full text-muted hover:bg-surface-2 hover:text-fg disabled:opacity-30 touch-manipulation"><ChevronRight className="h-5 w-5" /></button>
            </div>
            {editing === r.family ? (
              <form className="flex w-full items-center gap-1" onSubmit={(e) => { e.preventDefault(); rename(r.family); }}>
                <input autoFocus value={name} onChange={(e) => setName(e.target.value)} maxLength={60} aria-label={`Nouveau nom de ${r.family}`}
                  onKeyDown={(e) => { if (e.key === "Escape") setEditing(null); }}
                  className="h-9 min-w-0 flex-1 rounded-lg border border-border bg-surface px-2 text-sm" />
                <button type="submit" aria-label="Enregistrer le nom" className="grid h-9 w-9 place-items-center rounded-lg bg-accent text-white"><Check className="h-4 w-4" /></button>
                <button type="button" aria-label="Annuler" onClick={() => setEditing(null)} className="grid h-9 w-9 place-items-center rounded-lg text-muted hover:bg-surface-2"><X className="h-4 w-4" /></button>
              </form>
            ) : (
              <p className="w-full truncate text-center text-[14px] font-semibold" title={r.family}>{r.family} <span className="num text-xs font-normal text-muted">{r.count}</span></p>
            )}
            <div className="flex items-center gap-1">
              <button type="button" disabled={pending} onClick={() => { setName(r.family); setEditing(r.family); }} aria-label={`Renommer ${r.family}`} title="Renommer"
                className="grid h-10 w-10 place-items-center rounded-full text-muted hover:bg-surface-2 hover:text-fg touch-manipulation"><Pencil className="h-4 w-4" /></button>
              <div className="[&_button[aria-expanded]]:h-10 [&_button[aria-expanded]]:w-10 [&_button[aria-expanded]_img]:h-6 [&_button[aria-expanded]_img]:w-6">
                <IconPicker icons={icons} value={r.icon} label={`Changer l'icône de ${r.family}`} disabled={pending}
                  onChange={(icon) => start(async () => done(await setFamilyIconAction(r.family, icon)))} />
              </div>
              <button type="button" disabled={pending} onClick={() => pickImage(r.family)} aria-label={`Importer une image pour ${r.family}`} title="Importer une image"
                className="grid h-10 w-10 place-items-center rounded-full text-muted hover:bg-surface-2 hover:text-fg touch-manipulation" data-import-image><ImagePlus className="h-4 w-4" /></button>
              {r.custom && (
                <button type="button" disabled={pending} onClick={() => start(async () => done(await setFamilyIconAction(r.family, "")))} aria-label={`Revenir à l'icône automatique pour ${r.family}`} title="Icône automatique"
                  className="grid h-10 w-10 place-items-center rounded-full text-muted hover:bg-surface-2 hover:text-fg touch-manipulation"><RotateCcw className="h-4 w-4" /></button>
              )}
            </div>
          </li>
        ))}
      </ol>
      <p className="mt-4 text-xs text-muted">Renommer une catégorie renomme aussi la famille de tous ses produits. Une image importée est recadrée en carré et réduite à la taille d&apos;une icône.</p>
    </div>
  );
}
