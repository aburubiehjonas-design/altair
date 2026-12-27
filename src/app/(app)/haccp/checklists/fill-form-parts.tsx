"use client";
import { useState, type Ref } from "react";
import { Camera } from "lucide-react";
import { heureParis } from "@/lib/format/heure-paris";
import { pluriel } from "@/lib/format/pluriel";
import type { ChecklistDraft } from "@/lib/haccp/checklist-draft";
import { LABEL_PHOTO, shrinkInputPhoto } from "@/lib/web/shrink-photo";

export type A = "oui" | "non" | "na";
const OPTIONS: { v: A; label: string; on: string }[] = [
  { v: "oui", label: "Oui", on: "border-success bg-success text-white" },
  { v: "non", label: "Non", on: "border-danger bg-danger text-white" },
  { v: "na", label: "Non évalué", on: "border-border-strong bg-surface-3 text-fg" },
];

/** Liste interrompue, reprise de l'appareil : ce qui revient, et de quoi repartir à vide. */
export function Reprise({
  ref,
  kept,
  onRestart,
}: {
  ref: Ref<HTMLDivElement>;
  kept: ChecklistDraft;
  onRestart: () => void;
}) {
  return (
    <div
      ref={ref}
      className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-accent-soft px-4 py-3 text-sm text-fg"
      role="status"
      data-checklist-reprise
    >
      <p className="min-w-0 flex-1 basis-56">
        {kept.modifiee && "Cette liste vient d'être modifiée : répondez aux points sans réponse. "}
        Liste commencée à {heureParis(kept.at)} :{" "}
        {pluriel(
          kept.answers.filter(Boolean).length,
          "réponse reprise, pas encore enregistrée",
          "réponses reprises, pas encore enregistrées",
        )}
        . Les photos sont à reprendre.
      </p>
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          onRestart();
        }}
        className="inline-flex min-h-11 items-center rounded-btn border border-border bg-surface px-4 font-semibold shadow-xs"
      >
        Recommencer à vide
      </button>
    </div>
  );
}

/** Un point de la liste : trois boutons, une photo, et ce qui a été fait quand la réponse est « Non ». */
export function ChecklistPoint({
  index: i,
  label,
  answer,
  onAnswer,
  photo,
  photoRequired,
  onPhoto,
  note,
  problem,
}: {
  index: number;
  label: string;
  answer: A | null;
  onAnswer: (index: number, answer: A) => void;
  photo: boolean;
  photoRequired: boolean;
  onPhoto: (index: number, taken: boolean) => void;
  note: string | undefined;
  /** Texte refusé pour ce point, null sinon. */
  problem: string | null;
}) {
  // Gardé quand la réponse quitte « Non » : un doigt à côté effaçait ce qui venait d'être écrit (C12-279).
  const [text, setText] = useState(note ?? "");
  return (
    <li
      className={`rounded-2xl border bg-surface p-4 shadow-xs ${answer === "non" ? "border-danger" : "border-border"}`}
    >
      <p className="mb-3 font-medium text-fg">
        <span className="mr-2 text-muted">{i + 1}.</span>
        {label}
      </p>
      <input type="hidden" name={`r:${i}`} value={answer ?? ""} />
      <input type="hidden" name="label" value={label} />
      <div className="grid grid-cols-3 gap-2" role="radiogroup" aria-label={label}>
        {OPTIONS.map((o) => (
          <button
            key={o.v}
            type="button"
            role="radio"
            aria-checked={answer === o.v}
            onClick={() => onAnswer(i, o.v)}
            className={`h-12 rounded-btn border text-sm font-medium touch-manipulation ${answer === o.v ? o.on : "border-border"}`}
          >
            {o.label}
          </button>
        ))}
      </div>
      <label
        className={`relative mt-3 flex min-h-12 cursor-pointer items-center gap-2 rounded-xl border border-dashed px-3 text-sm touch-manipulation focus-within:ring-2 focus-within:ring-accent ${photo ? "border-success bg-success/8 text-fg" : photoRequired ? "border-accent text-fg" : "border-border text-muted"}`}
      >
        <Camera className="h-5 w-5 shrink-0" aria-hidden />
        <span className="flex-1" data-photo-point={i}>
          {photo
            ? "Photo prise : toucher pour la refaire"
            : photoRequired
              ? "Photo de preuve (obligatoire)"
              : "Ajouter une photo (facultatif)"}
        </span>
        <input
          type="file"
          name={`p:${i}`}
          accept="image/jpeg,image/png,image/webp"
          capture="environment"
          aria-label={`Photo : ${label}`}
          // Tour 3 : « Choisir le fichier, aucun fichier… » du navigateur débordait sur le texte ; tout le cadre se touche.
          className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
          onChange={(e) => {
            const taken = Boolean(e.currentTarget.files?.length);
            onPhoto(i, taken);
            void shrinkInputPhoto(e.currentTarget, LABEL_PHOTO);
          }}
        />
      </label>
      {answer === "non" && (
        <>
          <input
            name={`c:${i}`}
            value={text}
            onChange={(e) => setText(e.target.value)}
            required
            maxLength={300}
            aria-label={`Ce qui a été fait : ${label}`}
            aria-invalid={problem !== null || undefined}
            aria-describedby={`aide-${i}`}
            placeholder="Ce qui a été fait (obligatoire)"
            className="mt-3 h-12 w-full rounded-xl border border-danger px-3 text-sm text-fg"
          />
          <p
            id={`aide-${i}`}
            role={problem !== null ? "alert" : undefined}
            className={`mt-1.5 text-xs ${problem !== null ? "font-medium text-danger" : "text-muted"}`}
          >
            {problem ?? "Un écart sera ouvert et suivi par un responsable."}
          </p>
        </>
      )}
    </li>
  );
}
