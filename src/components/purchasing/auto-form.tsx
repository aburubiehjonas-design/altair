"use client";
import type { ReactNode } from "react";

/**
 * Formulaire de filtre qui s'applique au toucher (audit Achats A-03, v0.43x) : choisir un établissement ou un fournisseur
 * recharge la page tout de suite, sans bouton « Afficher ». Les champs de date gardent leur bouton (saisie en plusieurs gestes).
 */
export function AutoForm({ children, className, label }: { children: ReactNode; className?: string; label?: string }) {
  return (
    <form
      method="get"
      className={className}
      aria-label={label}
      data-auto-form
      onChange={(e) => {
        if ((e.target as HTMLElement).tagName === "SELECT") e.currentTarget.requestSubmit();
      }}
    >
      {children}
    </form>
  );
}
