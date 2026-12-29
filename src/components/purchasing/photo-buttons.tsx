"use client";
import { useState, type ChangeEvent, type ReactNode } from "react";
import { Camera, ImagePlus, RotateCw } from "lucide-react";
import { buttonClass } from "@/components/ui/primitives";
import { estMessageCoupure } from "@/lib/web/coupure-reseau";

const PHOTO = "image/jpeg,image/png,image/webp";

/**
 * Prendre une photo OU choisir un fichier : deux boutons. Un seul champ avec `capture` ouvrait toujours l'appareil photo sur
 * iPhone (ni PDF, ni photo déjà prise) ; sans `capture`, l'appli Android ne propose pas l'appareil photo. À la souris, seul
 * « Choisir » est montré. L'appli Android n'ouvre l'appareil photo que pour `image/*`, écrit tel quel (tour 211). Après une coupure, « Renvoyer » reprend le même fichier : la photo n'est pas à refaire.
 */
export function PhotoButtons({
  onFile,
  busy = null,
  message = null,
  take = "Prendre une photo",
  choose = "Choisir une photo",
  accept = PHOTO,
  main = false,
  children,
}: {
  onFile: (f: File) => void;
  /** Texte affiché pendant l'envoi ; null quand rien n'est en cours. */
  busy?: string | null;
  /** Message de l'action : celui d'une coupure de réseau propose « Renvoyer ». */
  message?: string | null;
  take?: string;
  choose?: string;
  accept?: string;
  /** Geste principal de l'écran : premier bouton plein. */
  main?: boolean;
  children?: ReactNode;
}) {
  const [last, setLast] = useState<File | null>(null);
  const input = {
    type: "file",
    className: "sr-only",
    disabled: busy !== null,
    onChange: (e: ChangeEvent<HTMLInputElement>) => {
      const f = e.target.files?.[0];
      // Vidé aussitôt : choisir deux fois le même fichier doit compter.
      e.target.value = "";
      if (!f) return;
      setLast(f);
      onFile(f);
    },
  } as const;
  const resend = estMessageCoupure(message) ? last : null;
  // Un seul bouton plein à la fois : « Renvoyer » quand il est là.
  const strong = main && !resend;
  const cls = (v: "primary" | "secondary") =>
    `${buttonClass(v, "sm")} cursor-pointer focus-within:ring-2 focus-within:ring-accent focus-within:ring-offset-2`;
  return (
    <div className="flex flex-wrap items-center gap-2" data-photo-buttons>
      {busy !== null ? (
        <span role="status" className={`${buttonClass("secondary", "sm")} opacity-70`}>
          {busy}
        </span>
      ) : (
        <>
          {resend && (
            <button
              type="button"
              className={buttonClass("primary", "sm")}
              onClick={() => onFile(resend)}
              data-photo-resend
            >
              <RotateCw className="h-4 w-4" aria-hidden /> Renvoyer
            </button>
          )}
          <label
            className={`${cls(strong ? "primary" : "secondary")} hidden pointer-coarse:inline-flex`}
            data-photo-take
          >
            <Camera className="h-4 w-4" aria-hidden /> {take}
            <input {...input} accept="image/*" capture="environment" />
          </label>
          <label className={cls("secondary")} data-photo-choose>
            <ImagePlus className="h-4 w-4" aria-hidden /> {choose}
            <input {...input} accept={accept} />
          </label>
          {/* Autre geste (retirer la photo) : « Renvoyer » ne doit plus proposer l'ancien fichier. */}
          <span className="contents" onClickCapture={() => setLast(null)}>
            {children}
          </span>
        </>
      )}
    </div>
  );
}
