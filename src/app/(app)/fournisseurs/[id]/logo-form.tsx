"use client";
import { useActionState } from "react";
import { supplierLogoAction, type LogoState } from "../actions";
import { Button, buttonClass } from "@/components/ui/primitives";
import { sansCoupure } from "@/lib/web/coupure-reseau";

/** Déposer ou retirer le logo du fournisseur (PNG, JPEG ou WebP, 300 Ko au plus). */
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
          onChange={(e) => {
            if (e.currentTarget.files?.length) e.currentTarget.form?.requestSubmit();
          }}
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
