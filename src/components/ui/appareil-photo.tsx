"use client";
import { useSyncExternalStore, type RefObject } from "react";
import { Camera } from "lucide-react";
import { buttonClass } from "@/components/ui/primitives";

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
 */
export function AppareilPhoto({ pour, disabled }: { pour: RefObject<HTMLInputElement | null>; disabled?: boolean }) {
  const montre = useSyncExternalStore(jamais, appliAndroid, () => false);
  if (!montre) return null;
  return (
    <label
      className={`${buttonClass("secondary", "sm")} mt-2 cursor-pointer focus-within:ring-2 focus-within:ring-accent ${disabled ? "opacity-50" : ""}`}
      data-appareil-photo
    >
      <Camera className="h-4 w-4" aria-hidden /> Prendre une photo
      <input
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
}
