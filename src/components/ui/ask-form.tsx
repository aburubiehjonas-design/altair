"use client";
import type { ReactNode } from "react";
import { confirmSubmit } from "@/components/ui/confirm-dialog";
import { FormPending } from "@/components/ui/form-pending";

/**
 * Formulaire d'un seul bouton qui détruit quelque chose sans retour possible (appli Commande, tour 32). « Supprimer ce
 * brouillon » effaçait un comptage d'une heure au premier appui du pouce. La fenêtre dit ce qui est perdu ; « Annuler » a le focus.
 */
export function AskForm({
  action,
  message,
  confirmLabel,
  className,
  children,
  ...rest
}: {
  action: (f: FormData) => Promise<void>;
  message: string;
  confirmLabel: string;
  className?: string;
  children: ReactNode;
} & { [k: `data-${string}`]: string | boolean | undefined }) {
  return (
    <form
      {...rest}
      action={action}
      onSubmit={(e) => confirmSubmit(e, { message, confirmLabel, danger: true })}
      className={className}
    >
      <FormPending />
      {children}
    </form>
  );
}
