"use client";
import { Camera, Check } from "lucide-react";
import { Img } from "@/components/ui/img";
import { deNom } from "@/lib/format/lieu";
import { heure } from "@/lib/haccp/now";
import type { CleaningZoneView } from "./cleaning-form";

export type Shot = { blob: Blob; url: string };

/** Un poste à nettoyer : coché au doigt, avec sa photo facultative. */
export function CleaningTask({
  task: t,
  on,
  onToggle,
  shot,
  busy,
  onPickPhoto,
  onDropPhoto,
  photoRefused,
}: {
  task: CleaningZoneView["tasks"][number];
  on: boolean;
  onToggle: (id: string) => void;
  shot: Shot | undefined;
  busy: boolean;
  onPickPhoto: (id: string, files: FileList | null) => void;
  onDropPhoto: (id: string) => void;
  /** Motif si la photo de ce poste vient d'être refusée. */
  photoRefused: string | null;
}) {
  return (
    // Deux colonnes à côté de l'historique (ordinateur) : la photo passe sous le texte au lieu de l'écraser (tour 245).
    <li
      className={`flex flex-wrap items-stretch gap-2 rounded-2xl border ${on ? "border-success bg-success/10" : "border-border bg-surface"}`}
    >
      <button
        type="button"
        onClick={() => onToggle(t.id)}
        aria-pressed={on}
        className="flex min-w-0 grow basis-52 items-center gap-3 rounded-2xl p-4 text-left touch-manipulation"
      >
        <span
          className={`grid h-8 w-8 shrink-0 place-items-center rounded-lg border-2 ${on ? "border-success bg-success text-white" : "border-border-strong"}`}
        >
          {on && <Check className="h-5 w-5" aria-hidden />}
        </span>
        <span className="min-w-0 flex-1">
          <span className="block font-medium text-fg">
            {t.name}
            {t.late && (
              <span className="ml-2 whitespace-nowrap rounded-full bg-danger/12 px-2 py-0.5 text-xs font-semibold text-danger">
                En retard
              </span>
            )}
          </span>
          <span className="block text-xs text-muted">
            {t.frequency}
            {t.dueBy ? ` · avant ${heure(t.dueBy)}` : ""}
            {t.method ? ` · ${t.method}` : ""}
          </span>
          {t.last && <span className="block text-xs text-muted">Dernier&nbsp;: {t.last}</span>}
        </span>
      </button>
      {on &&
        (shot ? (
          <span className="relative my-3 ml-auto mr-4 shrink-0 self-center">
            <Img
              src={shot.url}
              alt={`Photo : ${t.name}`}
              className="h-16 w-16 rounded-xl border border-border object-cover"
              data-cleaning-photo={t.id}
            />
            <button
              type="button"
              onClick={() => onDropPhoto(t.id)}
              aria-label={`Retirer la photo ${deNom(t.name)}`}
              className="absolute -right-3 -top-3 grid h-11 w-11 place-items-center touch-manipulation"
            >
              <span
                className="grid h-8 w-8 place-items-center rounded-full border border-border bg-surface text-lg leading-none text-danger shadow-xs"
                aria-hidden
              >
                ×
              </span>
            </button>
          </span>
        ) : (
          <label className="my-3 ml-auto mr-3 flex shrink-0 cursor-pointer items-center gap-1.5 self-center rounded-xl border-2 border-dashed border-accent/50 bg-accent-soft px-3 py-2 text-xs font-semibold text-accent touch-manipulation">
            <Camera className="h-4 w-4" aria-hidden />
            {/* Au téléphone, « (facultatif) » écrasait le nom du poste sur 5 lignes. */}
            {busy ? (
              "Préparation…"
            ) : (
              <span>
                Photo<span className="max-sm:hidden"> (facultatif)</span>
              </span>
            )}
            <input
              type="file"
              accept="image/*"
              capture="environment"
              className="sr-only"
              aria-label={`Photo (facultatif) : ${t.name}`}
              data-cleaning-photo-input={t.id}
              onChange={(e) => {
                onPickPhoto(t.id, e.target.files);
                e.target.value = "";
              }}
            />
          </label>
        ))}
      {/* Tour 64 : téléphone couché, la barre du bas n'est plus collée ; la photo refusée ne disait rien. */}
      {on && photoRefused && (
        <p
          className="hidden basis-full px-4 pb-3 text-sm font-semibold text-danger [@media(max-height:520px)]:block"
          data-photo-refusee
        >
          {photoRefused}
        </p>
      )}
    </li>
  );
}
