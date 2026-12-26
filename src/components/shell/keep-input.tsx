"use client";
import { useEffect, useState, type ComponentType } from "react";
import { usePathname } from "next/navigation";
import { META_COMPTE } from "@/lib/web/meta-compte";
import { ecouterPremiersGestes } from "@/lib/web/premiers-gestes";
import type { GardeSaisieProps } from "./garde-saisie";

/**
 * Garde de la saisie (session expirée, coupure, onglet touché par erreur) : son code arrive juste après l'écran, pour ne pas
 * peser sur l'ouverture de chaque page (C10-086). Ce qui est tapé ou envoyé entre-temps est noté ici et lui est transmis.
 */
export function KeepInput(props: GardeSaisieProps) {
  const path = usePathname();
  const [Garde, setGarde] = useState<ComponentType<GardeSaisieProps> | null>(null);
  useEffect(() => (Garde ? undefined : ecouterPremiersGestes()), [Garde]);
  // Fichier introuvable (coupure) : redemandé au retour du réseau et à la page suivante, jamais d'écran d'erreur.
  useEffect(() => {
    if (Garde) return;
    let parti = false;
    const charger = () => {
      import("./garde-saisie").then(
        (m) => {
          if (!parti) setGarde(() => m.GardeSaisie);
        },
        () => undefined,
      );
    };
    charger();
    window.addEventListener("online", charger);
    return () => {
      parti = true;
      window.removeEventListener("online", charger);
    };
  }, [Garde, path]);
  return (
    <>
      {/* Lu par les saisies gardées sans réseau : chacune part au nom de la personne qui l'a faite. */}
      <meta name={META_COMPTE} content={props.owner} />
      {Garde && <Garde {...props} />}
    </>
  );
}
