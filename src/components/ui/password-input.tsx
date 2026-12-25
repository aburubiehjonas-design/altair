"use client";
import { useState, type ComponentProps, type FormEvent } from "react";
import { Eye, EyeOff } from "lucide-react";
import { Input } from "./primitives";

/** Champ mot de passe avec le bouton « Afficher » (œil) : même hauteur que les autres champs, cible de 44 px au doigt.
 * `data-secret` : affiché en clair, il reste un secret, jamais gardé dans le navigateur avec le reste de la saisie (C18-014). */
export function PasswordInput({ className, ...props }: Omit<ComponentProps<"input">, "type">) {
  const [shown, setShown] = useState(false);
  return (
    <div className="relative">
      <Input {...props} type={shown ? "text" : "password"} data-secret className={`h-11 pr-11 ${className ?? ""}`} />
      <button
        type="button"
        onClick={() => setShown((v) => !v)}
        aria-label={shown ? "Masquer le mot de passe" : "Afficher le mot de passe"}
        aria-pressed={shown}
        data-touch-halo
        className="absolute inset-y-0 right-0 grid w-11 place-items-center rounded-r-btn text-muted hover:text-fg"
      >
        {shown ? <EyeOff className="h-4 w-4" aria-hidden /> : <Eye className="h-4 w-4" aria-hidden />}
      </button>
    </div>
  );
}

/**
 * À poser en `onInput` sur un formulaire « Mot de passe » + « Confirmation » : deux saisies différentes sont signalées par
 * le navigateur avant l'envoi, sur le bon champ, sans vider les mots de passe (audit 360°, chantier 09, tour 12).
 */
export function verifierConfirmation(e: FormEvent<HTMLFormElement>) {
  const champ = (nom: string) => e.currentTarget.elements.namedItem(nom) as HTMLInputElement | null;
  const confirm = champ("confirm");
  const different = !!confirm?.value && confirm.value !== (champ("password") ?? champ("next"))?.value;
  confirm?.setCustomValidity(different ? "Les deux mots de passe ne correspondent pas." : "");
}
