"use client";
import { deNom } from "@/lib/format/lieu";
import { AppareilPhoto } from "@/components/ui/appareil-photo";
import { Img } from "@/components/ui/img";
import { useActionState, useCallback, useRef, useState } from "react";
import { addTracePhotosAction, removeTracePhotoAction } from "../actions";
import type { FormState } from "@/components/ui/action-form";
import { LABEL_PHOTO, photoFile, preparerPhotos } from "@/lib/web/shrink-photo";
import { confirmSubmit } from "@/components/ui/confirm-dialog";
import { pluriel } from "@/lib/format/pluriel";
import { sansCoupure } from "@/lib/web/coupure-reseau";
import { haccpWait, useEnvoiGarde } from "../offline-sync";

/** Photos par envoi : réduites à ~300 Ko chacune, elles tiennent dans la limite d'envoi du serveur (5 Mo). Ajouter ensuite pour aller au-delà. */
export const MAX_PER_SEND = 8;
type Shot = { blob: Blob; url: string; takenAt: number };

/** Photos choisies sur l'appareil, réduites avant l'envoi (v0.249 : plusieurs par étiquette). */
export function usePhotoPicker() {
  const [photos, setPhotos] = useState<Shot[]>([]);
  // Photos illisibles ou en trop : dites, jamais écartées en silence (tour 16).
  const [problem, setProblem] = useState<string | null>(null);
  const count = photos.length;
  const add = useCallback(
    async (files: FileList | null) => {
      setProblem(null);
      // Chaque photo s'affiche dès qu'elle est prête.
      setProblem(
        await preparerPhotos(files, {
          taille: LABEL_PHOTO,
          places: MAX_PER_SEND - count,
          prete: (blob, f) =>
            setPhotos((p) => [...p, { blob, url: URL.createObjectURL(blob), takenAt: f.lastModified }]),
        }),
      );
    },
    [count],
  );
  const remove = useCallback(
    (i: number) =>
      setPhotos((p) => {
        URL.revokeObjectURL(p[i]!.url);
        return p.filter((_, k) => k !== i);
      }),
    [],
  );
  const clear = useCallback(
    () =>
      setPhotos((p) => {
        for (const x of p) URL.revokeObjectURL(x.url);
        return [];
      }),
    [],
  );
  return { photos, problem, add, remove, clear };
}
export type PhotoPickerState = ReturnType<typeof usePhotoPicker>;

const camera = (
  <svg viewBox="0 0 24 24" className="h-7 w-7" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden>
    <path d="M4 8h3l2-3h6l2 3h3v11H4z" />
    <circle cx="12" cy="13" r="3.5" />
  </svg>
);

/** Prendre une photo (appareil photo) ou en choisir plusieurs (galerie) ; chaque photo se retire avant l'envoi. */
export function PhotoPicker({
  picker,
  busy,
  onFiles,
}: {
  picker: PhotoPickerState;
  busy: boolean;
  onFiles: (f: FileList | null) => void;
}) {
  const full = picker.photos.length >= MAX_PER_SEND;
  const tile =
    "flex cursor-pointer flex-col items-center justify-center gap-1 rounded-xl border-2 border-dashed border-accent/50 bg-accent-soft text-accent touch-manipulation";
  return (
    <div className="space-y-2" data-photo-picker>
      <input
        id="tr-photo"
        name="photoInput"
        type="file"
        accept="image/*"
        capture="environment"
        className="sr-only"
        onChange={(e) => {
          onFiles(e.target.files);
          e.target.value = "";
        }}
        disabled={full || busy}
      />
      <input
        id="tr-gallery"
        name="photoInput"
        type="file"
        accept="image/*"
        multiple
        className="sr-only"
        onChange={(e) => {
          onFiles(e.target.files);
          e.target.value = "";
        }}
        disabled={full || busy}
        data-gallery
      />
      {picker.photos.length > 0 && (
        <ul className="flex flex-wrap gap-2">
          {picker.photos.map((p, i) => (
            <li key={p.url} className="relative">
              <Img
                src={p.url}
                alt={`Photo ${i + 1}`}
                className="h-24 w-24 rounded-xl border border-border object-cover"
              />
              <button
                type="button"
                onClick={() => picker.remove(i)}
                aria-label={`Retirer la photo ${i + 1}`}
                className="absolute -right-3 -top-3 grid h-11 w-11 place-items-center touch-manipulation"
              >
                <span
                  className="grid h-8 w-8 place-items-center rounded-full border border-border bg-surface text-lg leading-none text-danger shadow-xs"
                  aria-hidden
                >
                  ×
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {!full && (
        <div className="grid grid-cols-2 gap-2">
          <label htmlFor="tr-photo" className={`${tile} h-20`}>
            {camera}
            <span className="text-sm font-semibold">
              {busy ? "Préparation…" : picker.photos.length ? "Une autre photo" : "Photographier l'étiquette"}
            </span>
          </label>
          <label htmlFor="tr-gallery" className={`${tile} h-20`}>
            <span className="text-2xl leading-none" aria-hidden>
              ＋
            </span>
            <span className="text-sm font-semibold">Choisir dans la galerie</span>
          </label>
        </div>
      )}
      {picker.problem && (
        <p role="alert" className="text-sm font-medium text-danger" data-photo-probleme>
          {picker.problem}
        </p>
      )}
      <p className="text-xs text-muted">
        {picker.photos.length ? `${pluriel(picker.photos.length, "photo prête")}. ` : ""}Jusqu&apos;à {MAX_PER_SEND}{" "}
        photos par envoi&nbsp;; vous pourrez en ajouter ou en retirer ensuite.
      </p>
    </div>
  );
}

const idle: FormState = { status: "idle", message: null };

/** Photos d'une étiquette enregistrée : voir, retirer (masquée, gardée en base), en ajouter autant que voulu. */
export function TracePhotos({
  id,
  photoIds,
  label,
  canEdit,
}: {
  id: string;
  photoIds: string[];
  label: string;
  canEdit: boolean;
}) {
  const [s, add, adding] = useEnvoiGarde(
    sansCoupure(addTracePhotosAction, { uneFois: true, attente: haccpWait }),
    idle,
  );
  const [r, remove, removing] = useActionState(sansCoupure(removeTracePhotoAction), idle);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const form = useRef<HTMLFormElement>(null);
  const send = async (files: FileList | null) => {
    const list = Array.from(files ?? []);
    // Vidé tout de suite : après un refus, choisir la même photo ne déclenchait plus rien.
    if (input.current) input.current.value = "";
    if (!list.length || busy || adding) return;
    setBusy(true);
    const fd = new FormData();
    fd.set("id", id);
    let n = 0;
    setProblem(
      await preparerPhotos(list, {
        taille: LABEL_PHOTO,
        places: MAX_PER_SEND,
        prete: (blob, f) => fd.append("photo", photoFile(blob, `etiquette-${++n}.jpg`, f.lastModified)),
      }),
    );
    setBusy(false);
    if (n) add(fd);
  };
  const msg =
    [problem, s.status === "error" ? s.message : null, r.status === "error" ? r.message : null]
      .filter(Boolean)
      .join(" ") || null;
  return (
    <div className={photoIds.length ? "mt-2" : undefined} data-trace-photos={id}>
      {/* Sans photo, les vignettes sont à côté du texte : l'une sous l'autre, elles lui laissent la largeur. */}
      <ul className={`flex gap-2 ${photoIds.length ? "flex-wrap" : "flex-col"}`}>
        {photoIds.map((p, i) => (
          <li key={p} className="relative">
            <a href={`/haccp/tracabilite/photo/${p}`} target="_blank" rel="noopener">
              <Img
                src={`/haccp/tracabilite/photo/${p}?taille=miniature`}
                alt={`${label} : photo ${i + 1}`}
                loading="lazy"
                className="h-16 w-16 rounded-btn border border-border object-cover"
              />
            </a>
            {canEdit && (
              <form
                action={remove}
                onSubmit={(e) =>
                  confirmSubmit(
                    e,
                    "Retirer cette photo ? Elle ne s'affichera plus mais reste gardée dans l'historique HACCP.",
                  )
                }
              >
                <input type="hidden" name="photoId" value={p} />
                <button
                  type="submit"
                  disabled={removing}
                  aria-label={`Retirer la photo ${i + 1} ${deNom(label)}`}
                  className="absolute -right-3 -top-3 grid h-11 w-11 place-items-center touch-manipulation disabled:opacity-50"
                >
                  <span
                    className="grid h-7 w-7 place-items-center rounded-full border border-border bg-surface text-base leading-none text-danger shadow-xs"
                    aria-hidden
                  >
                    ×
                  </span>
                </button>
              </form>
            )}
          </li>
        ))}
        {!photoIds.length && !canEdit && (
          <li className="grid h-16 w-16 place-items-center rounded-btn border border-dashed border-border-strong text-center text-xs leading-tight text-muted">
            sans photo
          </li>
        )}
        {canEdit && (
          <li>
            <form ref={form}>
              <input
                ref={input}
                id={`add-${id}`}
                type="file"
                accept="image/*"
                multiple
                disabled={busy || adding}
                className="sr-only"
                onChange={(e) => void send(e.target.files)}
              />
              <label
                htmlFor={`add-${id}`}
                aria-label={`Ajouter des photos à ${label}`}
                className="flex h-16 w-16 cursor-pointer flex-col items-center justify-center rounded-btn border-2 border-dashed border-accent/50 bg-accent-soft text-xs font-semibold leading-tight text-accent touch-manipulation"
              >
                <span className="text-xl leading-none" aria-hidden>
                  ＋
                </span>
                {busy || adding ? "Envoi…" : "Photo"}
              </label>
            </form>
          </li>
        )}
        {canEdit && (
          <li className="empty:hidden">
            <AppareilPhoto pour={input} disabled={busy || adding} vignette />
          </li>
        )}
      </ul>
      {msg && (
        <p role="alert" className="mt-1 text-xs text-danger">
          {msg}
        </p>
      )}
    </div>
  );
}
