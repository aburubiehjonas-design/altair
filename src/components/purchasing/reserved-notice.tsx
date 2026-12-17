"use client";
import { useSearchParams } from "next/navigation";
import { Alert } from "@/components/ui/primitives";

/**
 * Explication montrée quand un restaurant a été conduit ici depuis une page réservée à l'administration ALTAIR (lien
 * ancien, favori, alerte) : « Page introuvable » faisait croire à une panne (v0.539, audit du 17/12/2026, ACH-02).
 */
export function ReservedNotice() {
  const reserved = useSearchParams().get("reservee") === "1";
  if (!reserved) return null;
  return (
    <div className="mb-4" data-page-reservee>
      <Alert tone="info" title="Cette page est réservée à l'administration ALTAIR.">
        Vous êtes sur la page la plus proche de votre compte.
      </Alert>
    </div>
  );
}
