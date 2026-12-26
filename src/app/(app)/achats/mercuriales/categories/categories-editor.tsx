"use client";
import { useRef, useState, useTransition } from "react";
import { useChanged } from "@/lib/react/use-changed";
import { useRouter } from "next/navigation";
import { cleNom } from "@/lib/format/sans-accent";
import { gesteSansCoupure } from "@/lib/web/coupure-reseau";
import { Check, ChevronLeft, ChevronRight, ImagePlus, Pencil, Plus, RotateCcw, Trash2, X } from "lucide-react";
import { ProductThumb } from "@/components/purchasing/module-header";
import { IconPicker } from "@/components/ui/icon-picker";
import { Alert } from "@/components/ui/primitives";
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

type Row = { family: string; count: number; visual: string; icon: string; custom: boolean };

/**
 * Ramène une image à la taille d'une icône (128 × 128, carrée, centrée et rognée) dans le navigateur, avant l'envoi.
 * WebP si le navigateur sait l'écrire, sinon PNG.
 */
export async function toIconImage(file: File, size = FAMILY_IMAGE_SIZE): Promise<Blob> {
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

export function CategoriesEditor({
  rows,
  icons,
  suggestions = [],
  canDelete = true,
}: {
  rows: Row[];
  icons: readonly string[];
  suggestions?: { family: string; visual: string }[];
  /** Faux pour une personne limitée à un établissement : la catégorie sert à tous. */
  canDelete?: boolean;
}) {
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
    router.refresh();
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

  return (
    <div aria-busy={pending} data-categories-editor>
      {msg && (
        <div className="mb-4">
          <Alert tone={msg.tone} title={msg.text} />
        </div>
      )}
      <form
        className="mb-4 flex max-w-md items-center gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          add();
        }}
        data-add-category
      >
        <input
          value={adding}
          onChange={(e) => setAdding(e.target.value)}
          maxLength={60}
          placeholder="Nouvelle catégorie (ex. Épicerie fine)"
          aria-label="Nom de la nouvelle catégorie"
          className="h-10 min-w-0 flex-1 rounded-lg border border-border bg-surface px-3 text-sm"
        />
        <button
          type="submit"
          disabled={pending || !adding.trim()}
          className="inline-flex h-10 items-center gap-1.5 rounded-lg bg-accent px-3 text-sm font-semibold text-white disabled:opacity-50 touch-manipulation"
        >
          <Plus className="h-4 w-4" /> Ajouter
        </button>
      </form>
      {suggestions.length > 0 && (
        <div className="mb-5" data-category-suggestions>
          <p className="mb-2 text-xs font-medium text-muted">Catégories proposées : un clic pour l&apos;ajouter</p>
          {/* Au téléphone, une seule ligne qui défile : les catégories du restaurant restent en haut de l'écran. */}
          <div className="flex flex-wrap gap-2 max-sm:flex-nowrap max-sm:overflow-x-auto max-sm:pb-1">
            {suggestions.map((sg) => (
              <button
                key={sg.family}
                type="button"
                disabled={pending}
                onClick={() => addPreset(sg.family)}
                data-category-suggestion={sg.family}
                className="flex h-10 shrink-0 items-center gap-2 rounded-full border border-dashed border-border bg-surface pl-1.5 pr-3 text-meta font-semibold hover:border-accent disabled:opacity-50 touch-manipulation"
              >
                <ProductThumb src={sg.visual} size="sm" />
                <Plus className="h-3.5 w-3.5 text-muted" aria-hidden />
                {sg.family}
              </button>
            ))}
          </div>
        </div>
      )}
      <input
        ref={fileInput}
        type="file"
        accept="image/png,image/jpeg,image/webp"
        className="sr-only"
        tabIndex={-1}
        aria-hidden
        onChange={(e) => onFile(e.target.files?.[0])}
      />
      <ol
        className="grid grid-cols-2 gap-2 sm:grid-cols-[repeat(auto-fill,minmax(min(12rem,100%),1fr))] sm:gap-3"
        aria-label="Catégories, de gauche à droite"
      >
        {order.map((r, i) => (
          <li
            key={r.family}
            className="flex flex-col items-center gap-2 rounded-2xl border border-border bg-surface px-1 py-2 shadow-xs max-sm:px-0 sm:p-3"
            data-category={r.family}
          >
            <div className="flex w-full items-center justify-between">
              <button
                type="button"
                onClick={() => move(i, -1)}
                disabled={pending || i === 0}
                aria-label={`Déplacer ${r.family} à gauche`}
                className="grid h-10 w-10 place-items-center rounded-full text-muted hover:bg-surface-2 hover:text-fg disabled:opacity-30 touch-manipulation"
              >
                <ChevronLeft className="h-5 w-5" />
              </button>
              <ProductThumb src={r.visual} size="md" />
              <button
                type="button"
                onClick={() => move(i, 1)}
                disabled={pending || i === order.length - 1}
                aria-label={`Déplacer ${r.family} à droite`}
                className="grid h-10 w-10 place-items-center rounded-full text-muted hover:bg-surface-2 hover:text-fg disabled:opacity-30 touch-manipulation"
              >
                <ChevronRight className="h-5 w-5" />
              </button>
            </div>
            {editing === r.family ? (
              <form
                className="flex w-full flex-wrap items-center justify-center gap-1"
                onSubmit={(e) => {
                  e.preventDefault();
                  rename(r.family);
                }}
              >
                <input
                  autoFocus
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  maxLength={60}
                  aria-label={`Nouveau nom de ${r.family}`}
                  onKeyDown={(e) => {
                    if (e.key === "Escape") setEditing(null);
                  }}
                  className="h-9 min-w-0 basis-full rounded-lg border border-border bg-surface px-2 text-sm"
                />
                <button
                  type="submit"
                  aria-label="Enregistrer le nom"
                  className="grid h-9 w-9 place-items-center rounded-lg bg-accent text-white"
                >
                  <Check className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  aria-label="Annuler"
                  onClick={() => setEditing(null)}
                  className="grid h-9 w-9 place-items-center rounded-lg text-muted hover:bg-surface-2"
                >
                  <X className="h-4 w-4" />
                </button>
              </form>
            ) : (
              <p className="w-full truncate text-center text-sm font-semibold" title={r.family}>
                {r.family} <span className="num text-xs font-normal text-muted">{r.count}</span>
              </p>
            )}
            {/* Au doigt un bouton fait 44 px : quatre ne tenaient pas, la corbeille passait seule dessous (C03-267). */}
            <div
              className={
                r.custom
                  ? "flex flex-wrap items-center justify-center"
                  : "flex flex-wrap items-center justify-center max-sm:grid max-sm:w-full max-sm:auto-cols-fr max-sm:grid-flow-col max-sm:justify-items-center max-sm:[&_button]:min-w-0!"
              }
            >
              <button
                type="button"
                disabled={pending}
                onClick={() => {
                  setName(r.family);
                  setEditing(r.family);
                }}
                aria-label={`Renommer ${r.family}`}
                title="Renommer"
                className="grid h-10 w-10 place-items-center rounded-full text-muted hover:bg-surface-2 hover:text-fg touch-manipulation"
              >
                <Pencil className="h-4 w-4" />
              </button>
              <div className="[&_button[aria-expanded]]:h-10 [&_button[aria-expanded]]:w-10 [&_button[aria-expanded]_img]:h-6 [&_button[aria-expanded]_img]:w-6">
                <IconPicker
                  icons={icons}
                  value={r.icon}
                  label={`Changer l'icône de ${r.family}`}
                  disabled={pending}
                  onChange={(icon) =>
                    start(async () => done(await gesteSansCoupure(setFamilyIconAction(r.family, icon))))
                  }
                />
              </div>
              <button
                type="button"
                disabled={pending}
                onClick={() => pickImage(r.family)}
                aria-label={`Importer une image pour ${r.family}`}
                title="Importer une image"
                className="grid h-10 w-10 place-items-center rounded-full text-muted hover:bg-surface-2 hover:text-fg touch-manipulation"
                data-import-image
              >
                <ImagePlus className="h-4 w-4" />
              </button>
              {r.custom && (
                <button
                  type="button"
                  disabled={pending}
                  onClick={() => start(async () => done(await gesteSansCoupure(setFamilyIconAction(r.family, ""))))}
                  aria-label={`Revenir à l'icône automatique pour ${r.family}`}
                  title="Icône automatique"
                  className="grid h-10 w-10 place-items-center rounded-full text-muted hover:bg-surface-2 hover:text-fg touch-manipulation"
                >
                  <RotateCcw className="h-4 w-4" />
                </button>
              )}
              {canDelete && (
                <button
                  type="button"
                  disabled={pending}
                  onClick={() => askRemove(r)}
                  aria-label={`Supprimer ${r.family}`}
                  title="Supprimer"
                  className="grid h-10 w-10 place-items-center rounded-full text-muted hover:bg-danger/10 hover:text-danger touch-manipulation"
                  data-delete-category
                >
                  <Trash2 className="h-4 w-4" />
                </button>
              )}
            </div>
            {removing === r.family && (
              <form
                className="w-full space-y-2 rounded-xl border border-danger/30 bg-danger/5 p-2 text-sm"
                onSubmit={(e) => {
                  e.preventDefault();
                  remove(r.family);
                }}
                data-delete-panel
              >
                {r.count > 0 ? (
                  <>
                    <label htmlFor={`move-${i}`} className="block font-medium">
                      Déplacer {r.count === 1 ? "son produit" : `ses ${r.count} produits`} vers :
                    </label>
                    <select
                      id={`move-${i}`}
                      value={target}
                      onChange={(e) => setTarget(e.target.value)}
                      required
                      className="h-10 w-full rounded-lg border border-border bg-surface px-2 text-sm"
                    >
                      <option value="" disabled>
                        Choisir une catégorie
                      </option>
                      {order
                        .filter((o) => o.family !== r.family)
                        .map((o) => (
                          <option key={o.family} value={o.family}>
                            {o.family}
                          </option>
                        ))}
                      <option value={NO_FAMILY}>{NO_FAMILY} (sans catégorie)</option>
                    </select>
                  </>
                ) : (
                  <p>Catégorie vide : aucun produit à déplacer.</p>
                )}
                <div className="flex gap-1">
                  <button
                    type="submit"
                    disabled={!target}
                    className="h-9 flex-1 rounded-lg bg-danger px-2 text-sm font-semibold text-white disabled:opacity-50"
                  >
                    Supprimer
                  </button>
                  <button
                    type="button"
                    onClick={() => setRemoving(null)}
                    className="h-9 rounded-lg px-2 text-sm text-muted hover:bg-surface-2"
                  >
                    Annuler
                  </button>
                </div>
              </form>
            )}
          </li>
        ))}
      </ol>
      <p className="mt-4 text-xs text-muted">
        Renommer une catégorie renomme aussi la famille de tous ses produits. Supprimer une catégorie déplace ses
        produits dans celle que vous choisissez : aucun produit n&apos;est perdu. Une catégorie vide apparaît dans
        Commander et Mercuriales dès qu&apos;un produit y est rangé. Une image importée est recadrée en carré et réduite
        à la taille d&apos;une icône.
      </p>
    </div>
  );
}
