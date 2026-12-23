"use client";
import { useActionState } from "react";
import { supplierLogoAction, type LogoState } from "../actions";
import { Button } from "@/components/ui/primitives";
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
      <label className="text-xs font-medium text-muted" htmlFor="s-logo">
        Logo
      </label>
      <input
        id="s-logo"
        name="logo"
        type="file"
        accept="image/png,image/jpeg,image/webp"
        className="max-w-56 text-xs file:mr-2 file:rounded-full file:border file:border-border file:bg-surface file:px-3 file:py-1 file:text-xs"
      />
      <Button type="submit" size="sm" variant="secondary" disabled={p}>
        {p ? "Envoi…" : "Enregistrer le logo"}
      </Button>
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
