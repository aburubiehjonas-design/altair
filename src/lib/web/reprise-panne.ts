import { signalDelai } from "@/lib/web/signal-delai";
import { useEffect, useRef, useState } from "react";

/** Entre deux vérifications pendant une panne. */
export const REPRISE_MS = 10_000;

/** ALTAIR et sa base répondent (sonde publique, sans détail). */
export async function serveurRepond(): Promise<boolean> {
  try {
    return (await fetch("/api/health", { cache: "no-store", signal: signalDelai(8000) })).ok;
  } catch {
    return false;
  }
}

/**
 * Suite d'une vérification. L'écran ne repart seul qu'après une vraie panne constatée : une erreur propre à la page, serveur
 * en bonne santé, resterait sinon prise dans une boucle de rechargements.
 */
export function suiteVerification(repond: boolean, enPanne: boolean): "arreter" | "attendre" | "reprendre" {
  if (!repond) return "attendre";
  return enPanne ? "reprendre" : "arreter";
}

/**
 * Écran d'erreur affiché pendant une panne du serveur ou de la base : il repart tout seul quand ALTAIR répond de nouveau. Une
 * tablette de cuisine restait sur « momentanément indisponible » jusqu'à ce que quelqu'un y touche (appli HACCP, tour 22).
 */
export function useReprisePanne(actif: boolean, reprendre: () => void): boolean {
  const [enPanne, setEnPanne] = useState(false);
  const action = useRef(reprendre);
  useEffect(() => {
    action.current = reprendre;
  });
  useEffect(() => {
    if (!actif) return;
    let fini = false;
    let panne = false;
    let t: ReturnType<typeof setTimeout>;
    const verifier = async () => {
      if (document.visibilityState === "visible") {
        const suite = suiteVerification(await serveurRepond(), panne);
        if (fini || suite === "arreter") return;
        if (suite === "reprendre") return action.current();
        panne = true;
        setEnPanne(true);
      }
      t = setTimeout(() => void verifier(), REPRISE_MS);
    };
    void verifier();
    return () => {
      fini = true;
      clearTimeout(t);
    };
  }, [actif]);
  return enPanne;
}
