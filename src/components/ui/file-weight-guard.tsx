"use client";
import { useEffect } from "react";
import { showToast } from "@/components/ui/toast";
import { envoiRefuse } from "@/lib/web/poids-envoi";

/**
 * Tous les formulaires d'ALTAIR : un envoi trop lourd est arrêté avant de partir, avec un message. Posé une fois dans la mise
 * en page racine. Non concernés : un formulaire marqué `data-gros-fichiers` (il découpe ou réduit lui-même ses fichiers) et un
 * champ dont le nom finit par `Input` (simple choix de photo : la page envoie une copie réduite, contrôlée par `sansCoupure`).
 */
export function FileWeightGuard() {
  useEffect(() => {
    const verifier = (e: SubmitEvent) => {
      const form = e.target;
      if (!(form instanceof HTMLFormElement) || form.hasAttribute("data-gros-fichiers")) return;
      const champs = Array.from(form.elements).filter(
        (x): x is HTMLInputElement =>
          x instanceof HTMLInputElement && x.type === "file" && !!x.name && !/Input$/.test(x.name),
      );
      const message = envoiRefuse(champs.flatMap((x) => Array.from(x.files ?? [])));
      if (!message) return;
      // Avant React (phase de capture, sur la fenêtre) : ni l'action ni la remise à zéro du formulaire ne partent.
      e.preventDefault();
      e.stopImmediatePropagation();
      showToast(message, "erreur");
      champs.find((x) => x.files?.length)?.focus();
    };
    window.addEventListener("submit", verifier, true);
    return () => window.removeEventListener("submit", verifier, true);
  }, []);
  return null;
}
