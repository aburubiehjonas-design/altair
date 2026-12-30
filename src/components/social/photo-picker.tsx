"use client";
import { useEffect, useRef, useState } from "react";
import { PhotoOuMot } from "@/components/social/photo-ou-mot";
import { Input } from "@/components/ui/primitives";
import { trouveMots } from "@/lib/format/sans-accent";
import { carouselCrops } from "@/lib/social/rules";
import { saisieEnAttente } from "@/lib/web/saisie-gardee";
import { GooglePhotoUpload } from "@/app/(app)/reputation/photos/upload";

type Photo = { id: string; title: string; url: string; used: boolean };
const PAGE = 12;
/** Instagram accepte 10 photos au plus dans un carrousel. */
const CAROUSEL_MAX = 10;

/**
 * Choix des photos d'une publication (audit de l'appli MARKETING, 23/12) : on ajoute une photo sans quitter l'écran, elle se
 * coche seule et passe en tête ; l'ordre des photos d'un carrousel est celui des touchers, avec son numéro.
 */
export function PhotoPicker({
  photos,
  multiple,
  establishmentId,
  total,
  initial = [],
  asked = false,
  optional = false,
  canAdd = true,
  limitNote = "les plus récentes jamais publiées, puis celles à reprendre",
}: {
  photos: Photo[];
  multiple: boolean;
  establishmentId: string;
  /** Photos de la photothèque, dont une partie seulement est proposée ici. */
  total: number;
  /** Photos déjà choisies à l'ouverture (publication partie d'une idée). */
  initial?: string[];
  /** La photo d'ouverture vient d'être demandée (« Publier » dans Mes photos). */
  asked?: boolean;
  /** Une seule photo, facultative : la toucher de nouveau l'enlève. */
  optional?: boolean;
  /** Sans le droit d'ajouter une photo, on choisit parmi celles qui sont là. */
  canAdd?: boolean;
  /** Lesquelles sont proposées, quand la photothèque en compte davantage. */
  limitNote?: string;
}) {
  const [picked, setPicked] = useState<string[]>(initial);
  const [added, setAdded] = useState<string[]>([]);
  const [shown, setShown] = useState(PAGE);
  const [q, setQ] = useState("");
  const [crops, setCrops] = useState<number[]>([]);
  const grid = useRef<HTMLDivElement>(null);
  const max = multiple ? CAROUSEL_MAX : 1;
  const known = new Set(photos.map((p) => p.id));
  const all = [...photos.filter((p) => added.includes(p.id)), ...photos.filter((p) => !added.includes(p.id))];
  // Une photo déjà choisie reste à l'écran pendant une recherche : elle partira aussi.
  const list = q.trim() ? all.filter((p) => picked.includes(p.id) || trouveMots(p.title, q)) : all;
  const none = !!q.trim() && !list.some((p) => trouveMots(p.title, q));

  // Texte et photos retrouvés (KeepInput) : une photo choisie après « Voir plus » doit être à l'écran pour être recochée.
  useEffect(() => {
    const rangs = (saisieEnAttente()?.appuis ?? []).map((id) => photos.findIndex((p) => p.id === id));
    const loin = Math.max(-1, ...rangs) + 1;
    if (loin <= PAGE) return;
    const t = setTimeout(() => setShown((n) => Math.max(n, loin)), 0);
    return () => clearTimeout(t);
  }, [photos]);

  // Carrousel : le format de chaque photo choisie se lit sur sa vignette, déjà affichée.
  useEffect(() => {
    if (!multiple) return;
    const imgs = picked.map((id) =>
      grid.current?.querySelector<HTMLImageElement>(`[data-choix="${CSS.escape(id)}"] img`),
    );
    const read = () =>
      setCrops(carouselCrops(imgs.map((i) => (i?.naturalHeight ? i.naturalWidth / i.naturalHeight : null))));
    const t = setTimeout(read, 0);
    const waiting = imgs.filter((i) => i && !i.complete);
    for (const i of waiting) i!.addEventListener("load", read);
    return () => {
      clearTimeout(t);
      for (const i of waiting) i!.removeEventListener("load", read);
    };
  }, [multiple, picked, photos, shown, q]);

  const toggle = (id: string) =>
    setPicked((cur) =>
      !multiple ? [id] : cur.includes(id) ? cur.filter((x) => x !== id) : cur.length < max ? [...cur, id] : cur,
    );

  return (
    <div className="space-y-3">
      {picked
        .filter((id) => known.has(id))
        .map((id) => (
          <input key={id} type="hidden" name="mediaIds" value={id} />
        ))}
      {canAdd && (
        <GooglePhotoUpload
          establishmentId={establishmentId}
          secondary={all.length > 0}
          onAdded={(ids) => {
            setAdded((cur) => [...new Set([...ids, ...cur])]);
            setPicked((cur) => (multiple ? [...new Set([...cur, ...ids])].slice(0, max) : ids.slice(0, 1)));
          }}
        />
      )}
      {all.length === 0 && <p className="text-sm text-muted">Aucune photo pour l&apos;instant.</p>}
      {all.length > PAGE && (
        <Input
          type="search"
          aria-label="Chercher une photo"
          placeholder="Nom de la photo ou du plat"
          enterKeyHint="search"
          maxLength={80}
          value={q}
          onChange={(e) => setQ(e.target.value)}
          // « Rechercher » du clavier ferme le clavier : il ne programme jamais la publication.
          onKeyDown={(e) => {
            if (e.key !== "Enter") return;
            e.preventDefault();
            e.currentTarget.blur();
          }}
          className="w-full sm:max-w-sm"
          data-pick-search
        />
      )}
      {none && (
        <p className="text-sm text-muted" role="status" data-pick-none>
          Aucune photo à ce nom{total > all.length ? ` parmi les ${all.length} proposées` : ""}.
        </p>
      )}
      {list.length > 0 && (
        <div
          ref={grid}
          role="group"
          aria-label={multiple ? "Photos à publier, dans l'ordre choisi" : "Photo à publier"}
          className="grid grid-cols-3 gap-2 sm:grid-cols-5 lg:grid-cols-8"
          data-pick-photos
        >
          {list.slice(0, shown).map((p) => {
            const rank = picked.indexOf(p.id);
            const on = rank >= 0;
            return (
              <button
                key={p.id}
                type="button"
                aria-pressed={on}
                data-choix={p.id}
                data-rang={on ? rank : undefined}
                aria-label={`${p.title}${p.used ? "" : ", jamais publiée"}`}
                disabled={multiple && !on && picked.length >= max}
                onClick={(e) => {
                  // Texte commencé puis remis (GardeSaisie) : son ancienne photo ne remplace pas celle qu'on vient de demander.
                  if (asked && !multiple && !e.nativeEvent.isTrusted) return;
                  // Brouillon repris : la photo est remise, jamais enlevée.
                  if (optional && on && e.nativeEvent.isTrusted) setPicked([]);
                  else toggle(p.id);
                }}
                className={`relative block min-w-0 rounded-lg border p-1 text-left disabled:opacity-50 ${on ? "border-accent ring-2 ring-accent" : "border-border hover:border-border-strong"}`}
              >
                <PhotoOuMot src={p.url} alt="" className="aspect-square w-full rounded object-cover" loading="lazy" />
                {on && (
                  <span className="absolute right-2 top-2 grid h-6 min-w-6 place-items-center rounded-full bg-accent px-1 text-xs font-bold text-white">
                    {multiple ? rank + 1 : "✓"}
                  </span>
                )}
                <span className="mt-1 block truncate text-xs">{p.used || q.trim() ? p.title : "Jamais publiée"}</span>
              </button>
            );
          })}
        </div>
      )}
      {multiple && picked.length >= max && (
        <p className="text-sm text-muted" role="status" data-pick-full>
          {max} photos choisies : c&apos;est le maximum d&apos;Instagram. Touchez-en une pour l&apos;enlever et en
          prendre une autre.
        </p>
      )}
      {crops.length > 0 && (
        <p className="rounded-btn bg-warning/10 px-3 py-2 text-sm" role="status" data-carousel-crops>
          Instagram donne à toutes les photos le format de la première :{" "}
          {crops.length === 1
            ? `la photo ${crops[0]} sera recadrée`
            : `les photos ${crops.join(", ")} seront recadrées`}
          .
        </p>
      )}
      {list.length > shown && (
        <button
          type="button"
          onClick={() => setShown((n) => n * 2)}
          className="inline-flex h-11 w-full items-center justify-center rounded-btn border border-border bg-surface px-3 text-sm font-semibold hover:border-border-strong hover:bg-surface-2 lg:h-9 lg:w-auto"
        >
          Voir plus de photos ({list.length - shown})
        </button>
      )}
      {!q.trim() && list.length <= shown && total > list.length && (
        <p className="text-xs text-muted" data-pick-limit>
          {list.length} photos proposées sur {total} : {limitNote}.
        </p>
      )}
    </div>
  );
}
