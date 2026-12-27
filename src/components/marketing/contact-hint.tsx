"use client";
import { contactInPost } from "@/lib/google-posts/contact";

/** Sous le texte d'une actualité Google : coordonnées que Google peut retirer. Ne bloque rien. Une offre n'a pas de bouton « Appeler ». */
export function ContactHint({ text, offer = false }: { text: string; offer?: boolean }) {
  const what = contactInPost(text);
  if (!what) return null;
  return (
    <p className="mt-1 text-xs text-warning" role="status" data-contact-hint>
      Votre texte contient {what} : Google peut retirer l&apos;actualité.
      {what === "un numéro de téléphone" && !offer
        ? " Retirez-le et choisissez le bouton « Appeler »."
        : what === "une adresse e-mail"
          ? " Retirez-la."
          : " Retirez-le."}
    </p>
  );
}
