"use client";
import { useEffect, useState } from "react";
import { useStored, writeStored } from "@/lib/react/use-stored";

/**
 * Brouillon d'un grand formulaire, gardé sur l'appareil jusqu'à l'enregistrement (appli fermée, appel, batterie vide).
 * Écrit une demi-seconde après la dernière frappe, et tout de suite si l'appli est mise de côté.
 * `snapshot` : la saisie en texte JSON ; `worth` : faux tant qu'il n'y a rien à perdre ; `key` nul : aucun brouillon.
 * `found` : brouillon à proposer, seulement tant que rien n'est tapé.
 */
export function useDraft(key: string | null, snapshot: string, worth: boolean) {
  const [opened] = useState(snapshot);
  const touched = snapshot !== opened;
  const stored = useStored(key ?? "altair.brouillon");
  useEffect(() => {
    if (!key || !touched) return;
    const keep = () => writeStored(key, worth ? snapshot : null);
    const t = setTimeout(keep, 500);
    window.addEventListener("pagehide", keep);
    return () => {
      clearTimeout(t);
      window.removeEventListener("pagehide", keep);
    };
  }, [key, touched, snapshot, worth]);
  return {
    found: key && !touched ? stored : null,
    drop: () => {
      if (key) writeStored(key, null);
    },
  };
}
