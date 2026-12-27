"use client";
import { useEffect, useState } from "react";
import { flushSync } from "react-dom";

/**
 * Vrai pendant l'impression : une liste repliée (« Afficher les 100 suivants ») s'écrit alors en entier sur le papier, puis se
 * replie (audit 360°, chantier 10, C10-114). Tout doit être écrit avant que le navigateur dessine la feuille, d'où `flushSync`.
 */
export function useImpression(): boolean {
  const [imprime, setImprime] = useState(false);
  useEffect(() => {
    const avant = () => flushSync(() => setImprime(true));
    const apres = () => setImprime(false);
    window.addEventListener("beforeprint", avant);
    window.addEventListener("afterprint", apres);
    return () => {
      window.removeEventListener("beforeprint", avant);
      window.removeEventListener("afterprint", apres);
    };
  }, []);
  return imprime;
}
