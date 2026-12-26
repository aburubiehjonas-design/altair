"use client";
import { useActionState } from "react";
import { supplierLogoAction, type LogoState } from "../actions";
import { Button, buttonClass } from "@/components/ui/primitives";
import { sansCoupure } from "@/lib/web/coupure-reseau";
import { isCameraPhoto, shrinkInputPhoto } from "@/lib/web/shrink-photo";

/** Limite du serveur (`LOGO_MAX_BYTES`) : une photo prise au téléphone, même réduite pour un document, la dépassait. */
const ASSEZ_LEGER = 300 * 1024;

/** Photo ou grande image : réduite à 512 px. Un PNG ou un WebP léger part tel quel, un logo transparent le reste. */
async function envoyer(input: HTMLInputElement) {
  const file = input.files?.[0];
  if (!file) return;
  if (file.size > ASSEZ_LEGER || isCameraPhoto(file)) await shrinkInputPhoto(input, { maxSide: 512 });
  input.form?.requestSubmit();
}

/** Déposer ou retirer le logo du fournisseur (PNG, JPEG ou WebP). */
export function SupplierLogoForm({ id, hasLogo }: { id: string; hasLogo: boolean }) {
  const [s, a, p] = useActionState<LogoState, FormData>(sansCoupure(supplierLogoAction), {
    status: "idle",
    message: null,
  });
  return (
    <form action={a} className="flex flex-wrap items-center gap-2" data-logo-form>
      <input type="hidden" name="id" value={id} />
      {/* Un seul geste (chantier appli Commande) : le bouton natif « Choose File » était en anglais et tout petit. */}
      <label
        className={`${buttonClass("secondary", "sm")} cursor-pointer focus-within:ring-2 focus-within:ring-accent ${p ? "pointer-events-none opacity-70" : ""}`}
      >
        {p ? "Envoi…" : hasLogo ? "Changer le logo" : "Ajouter un logo"}
        <input
          name="logo"
          type="file"
          accept="image/png,image/jpeg,image/webp"
          aria-label="Logo du fournisseur"
          className="sr-only"
          onChange={(e) => void envoyer(e.currentTarget)}
        />
      </label>
      {hasLogo && (
        <Button type="submit" size="sm" variant="ghost" name="remove" value="1" disabled={p}>
          Retirer
        </Button>
      )}
      {s.message && (
        <span role="status" className={`text-xs ${s.status === "error" ? "text-danger" : "text-success"}`}>
          {s.message}
        </span>
      )}
    </form>
  );
}
