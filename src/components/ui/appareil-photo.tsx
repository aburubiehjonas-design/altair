"use client";
import { useEffect, useRef, useState, useSyncExternalStore, type RefObject } from "react";
import { Camera } from "lucide-react";
import { buttonClass } from "@/components/ui/primitives";
import { showToast } from "@/components/ui/toast";
import { suivreAppareilPhoto, PHOTO_REFUSEE } from "@/lib/web/appareil-photo-refuse";

const VIGNETTE =
  "flex h-16 w-16 flex-col items-center justify-center gap-1 rounded-btn border border-border bg-surface text-xs font-semibold leading-tight touch-manipulation";
const jamais = () => () => {};
const appliAndroid = () => /\bAltairApp\//.test(navigator.userAgent) && /\bAndroid\b/.test(navigator.userAgent);

/** Met la photo prise dans le champ de fichier du formulaire, qui réagit comme à un choix. */
function ranger(photo: File | undefined, champ: HTMLInputElement | null) {
  if (!photo || !champ) return;
  const dt = new DataTransfer();
  dt.items.add(photo);
  champ.files = dt.files;
  champ.dispatchEvent(new Event("change", { bubbles: true }));
}

/**
 * Appli Android (tour 211) : toucher un champ de fichier n'y propose que les fichiers déjà gardés, jamais l'appareil photo.
 * Ce bouton l'ouvre et range la photo dans le champ `pour`, comme si elle y avait été choisie. Rien ailleurs : l'iPhone et les
 * navigateurs proposent déjà l'appareil photo. L'application n'ouvre l'appareil photo que pour `image/*`, écrit tel quel.
 * `vignette` : un carré de 64 px, pour les endroits où la largeur va au texte d'à côté (lignes de la Traçabilité, tour 214).
 */
export function AppareilPhoto({
  pour,
  disabled,
  vignette,
}: {
  pour: RefObject<HTMLInputElement | null>;
  disabled?: boolean;
  vignette?: boolean;
}) {
  const montre = useSyncExternalStore(jamais, appliAndroid, () => false);
  // Appareil photo refusé au téléphone : le bouton ne faisait rien, sans un mot (tour 229).
  const champ = useRef<HTMLInputElement>(null);
  const [refuse, setRefuse] = useState(false);
  // Vignette : 64 px à côté du texte, le message y poussait la ligne hors de l'écran. Il passe en bas de l'écran.
  useEffect(() => {
    if (!montre || !champ.current) return;
    return suivreAppareilPhoto(champ.current, (non) => {
      if (vignette && non) showToast(PHOTO_REFUSEE, "erreur");
      setRefuse(non);
    });
  }, [montre, vignette]);
  if (!montre) return null;
  const bouton = (
    <label
      className={`${vignette ? VIGNETTE : `${buttonClass("secondary", "sm")} mt-2`} cursor-pointer focus-within:ring-2 focus-within:ring-accent ${disabled ? "opacity-50" : ""}`}
      aria-label={vignette ? "Prendre une photo" : undefined}
      data-appareil-photo
    >
      <Camera className="h-4 w-4" aria-hidden /> {vignette ? "Caméra" : "Prendre une photo"}
      <input
        ref={champ}
        type="file"
        accept="image/*"
        capture="environment"
        disabled={disabled}
        className="sr-only"
        onChange={(e) => {
          ranger(e.target.files?.[0], pour.current);
          e.target.value = "";
        }}
      />
    </label>
  );
  // Le bouton garde sa place, message ou non : recréé avec lui, son champ n'était plus suivi et le refus restait affiché
  // après une photo réussie (tour 240).
  return (
    <>
      {bouton}
      {refuse && !vignette && (
        <p role="alert" className="mt-1 text-xs text-danger">
          {PHOTO_REFUSEE}
        </p>
      )}
    </>
  );
}
