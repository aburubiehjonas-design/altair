"use client";
import { useEffect } from "react";
import { showToast } from "@/components/ui/toast";

/** Affiche une fois le refus laissé par une action (`noteRefusal`), puis efface le témoin. */
export function RefusalNotice({ name, value }: { name: string; value: string | null }) {
  useEffect(() => {
    // Le témoin fait foi : une page gardée en mémoire (bouton Retour) ne remontre pas un ancien refus.
    if (!value || !document.cookie.split("; ").some((c) => c.startsWith(`${name}=`))) return;
    document.cookie = `${name}=; path=/; max-age=0`;
    showToast(value.slice(value.indexOf(".") + 1), "erreur");
  }, [name, value]);
  return null;
}
