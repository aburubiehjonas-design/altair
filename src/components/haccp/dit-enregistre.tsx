"use client";
import { useEffect } from "react";
import { showToast } from "@/components/ui/toast";

/**
 * « Enregistrer » qui ramène à la liste : le formulaire se fermait sans un mot (tour 109). L'adresse porte `fait=1`, retiré
 * aussitôt : recharger la page ou y revenir ne redit pas le message.
 */
export function DitEnregistre({ texte }: { texte: string }) {
  useEffect(() => {
    const u = new URL(window.location.href);
    if (!u.searchParams.has("fait")) return;
    showToast(texte);
    u.searchParams.delete("fait");
    window.history.replaceState(window.history.state, "", u);
  }, [texte]);
  return null;
}
