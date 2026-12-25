"use client";
import { useEffect } from "react";

/** Voir `src/lib/web/reseau-muet.ts`. Chargé après l'écran : aucune page ne porte son poids à l'ouverture. */
export function ReseauMuet() {
  useEffect(() => {
    let arret = () => {};
    let fini = false;
    import("@/lib/web/reseau-muet").then(
      (m) => {
        if (!fini) arret = m.ecouterReseauMuet();
      },
      () => {},
    );
    return () => {
      fini = true;
      arret();
    };
  }, []);
  return null;
}
