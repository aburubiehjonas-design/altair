"use client";
import { useEffect } from "react";
import { showToast } from "@/components/ui/toast";
import { anneeRefusee } from "@/lib/web/date-saisie";
import { envoiRefuse } from "@/lib/web/poids-envoi";

/**
 * Tous les formulaires d'ALTAIR : un envoi trop lourd est arrêté avant de partir, avec un message. Posé une fois dans la mise
 * en page racine. Non concernés : un formulaire marqué `data-gros-fichiers` (il découpe ou réduit lui-même ses fichiers) et un
 * champ dont le nom finit par `Input` (simple choix de photo : la page envoie une copie réduite, contrôlée par `sansCoupure`).
 * Une date dont l'année est impossible (« 0026 ») est arrêtée de la même façon.
 * Les photos sont réduites et nettoyées dès leur choix (`preparePhotos`) ; un envoi demandé avant la fin attend.
 */
const concerne = (x: Element): x is HTMLInputElement =>
  x instanceof HTMLInputElement && x.type === "file" && !!x.name && !/Input$/.test(x.name);

export function FileWeightGuard() {
  useEffect(() => {
    const enCours = new Map<HTMLFormElement, number>();
    const choisir = (e: Event) => {
      const x = e.target;
      if (!(x instanceof HTMLInputElement) || !concerne(x)) return;
      const form = x.form;
      if (!form || form.hasAttribute("data-gros-fichiers")) return;
      delete x.dataset.photoReduite;
      enCours.set(form, (enCours.get(form) ?? 0) + 1);
      // Après les gestes de la page : un écran qui réduit lui-même ses photos garde sa propre taille.
      window.setTimeout(() => {
        // Chargé au premier choix d'un fichier : aucune page n'en porte le poids.
        void (
          x.dataset.photoReduite ? Promise.resolve() : import("@/lib/web/shrink-photo").then((m) => m.preparePhotos(x))
        )
          .catch(() => {})
          .finally(() => {
            const n = (enCours.get(form) ?? 1) - 1;
            if (n > 0) enCours.set(form, n);
            else enCours.delete(form);
          });
      }, 0);
    };
    const attendre = (form: HTMLFormElement, bouton: HTMLElement | null, essai = 0) => {
      if (enCours.has(form) && essai < 100) window.setTimeout(() => attendre(form, bouton, essai + 1), 100);
      else {
        enCours.delete(form);
        if (form.isConnected) form.requestSubmit(bouton);
      }
    };
    const verifier = (e: SubmitEvent) => {
      const form = e.target;
      if (!(form instanceof HTMLFormElement)) return;
      for (const x of form.elements) {
        const refus =
          x instanceof HTMLInputElement && /^date/.test(x.type) && !x.disabled ? anneeRefusee(x.value) : null;
        if (!refus) continue;
        e.preventDefault();
        e.stopImmediatePropagation();
        showToast(refus, "erreur");
        (x as HTMLInputElement).focus();
        return;
      }
      if (form.hasAttribute("data-gros-fichiers")) return;
      if (enCours.has(form)) {
        e.preventDefault();
        e.stopImmediatePropagation();
        attendre(form, e.submitter);
        return;
      }
      const champs = Array.from(form.elements).filter(concerne);
      const message = envoiRefuse(champs.flatMap((x) => Array.from(x.files ?? [])));
      if (!message) return;
      // Avant React (phase de capture, sur la fenêtre) : ni l'action ni la remise à zéro du formulaire ne partent.
      e.preventDefault();
      e.stopImmediatePropagation();
      showToast(message, "erreur");
      champs.find((x) => x.files?.length)?.focus();
    };
    window.addEventListener("change", choisir, true);
    window.addEventListener("submit", verifier, true);
    return () => {
      window.removeEventListener("change", choisir, true);
      window.removeEventListener("submit", verifier, true);
    };
  }, []);
  return null;
}
