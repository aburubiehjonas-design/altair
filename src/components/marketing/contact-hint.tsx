"use client";
import { contactInPost } from "@/lib/google-posts/contact";

/** Sous le texte d'une actualité Google : coordonnées que Google peut retirer. Ne bloque rien. */
export function ContactHint({ text }: { text: string }) {
  const what = contactInPost(text);
  if (!what) return null;
  return (
    <p className="mt-1 text-xs text-warning" role="status" data-contact-hint>
      Votre texte contient {what} : Google peut retirer l&apos;actualité.
      {what === "un numéro de téléphone" && " Choisissez plutôt le bouton « Appeler »."}
    </p>
  );
}
