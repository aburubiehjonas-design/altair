"use client";
import { useEffect, useState, type ComponentType } from "react";
import { whenIdle } from "@/lib/web/au-repos";

/**
 * Bulle des explications au doigt, posée une fois dans la mise en page racine. Son code n'arrive que sur un appareil qui a un
 * écran tactile, une fois la page affichée : un ordinateur à la souris ne le télécharge jamais.
 */
export function ExplicationAuDoigt() {
  const [Bulle, setBulle] = useState<ComponentType | null>(null);
  useEffect(() => {
    if (!navigator.maxTouchPoints) return;
    return whenIdle(() => {
      import("./explication-au-doigt-bulle").then(
        (m) => setBulle(() => m.ExplicationAuDoigtBulle),
        () => undefined,
      );
    });
  }, []);
  return Bulle ? <Bulle /> : null;
}
