"use client";
import { useEffect } from "react";
import { showToast } from "@/components/ui/toast";
import { anneeRefusee } from "@/lib/web/date-saisie";
import { aVerifier, photosSeulement, trierPhotos } from "@/lib/web/photo-lisible";
import { envoiRefuse } from "@/lib/web/poids-envoi";

/**
 * Tous les formulaires d'ALTAIR : un envoi trop lourd est arrêté avant de partir, avec un message. Posé une fois dans la mise
 * en page racine. Non concernés : un formulaire marqué `data-gros-fichiers` (il découpe ou réduit lui-même ses fichiers) et un
 * champ dont le nom finit par `Input` (simple choix de photo : la page envoie une copie réduite, contrôlée par `sansCoupure`).
 * Une date dont l'année est impossible (« 0026 ») est arrêtée de la même façon.
 * Les photos sont réduites et nettoyées dès leur choix (`preparePhotos`) ; un envoi demandé avant la fin attend.
 * Avant tout, chaque photo choisie est vérifiée sur son fichier d'origine (`trierPhotos`) : coupée, vide ou d'un autre
 * format, elle est retirée du champ avec un message, et la page n'apprend le choix qu'ensuite. Un PDF coupé aussi, sauf dans
 * un champ marqué `data-fichier-abime` (AltairPDF sait le réparer).
 */
const concerne = (x: Element): x is HTMLInputElement =>
  x instanceof HTMLInputElement && x.type === "file" && !!x.name && !/Input$/.test(x.name);

export function FileWeightGuard() {
  useEffect(() => {
    const enCours = new Map<HTMLFormElement, number>();
    /** L'envoi de ce formulaire attend ; rend de quoi le libérer. */
    const occuper = (form: HTMLFormElement | null) => {
      if (!form) return () => {};
      enCours.set(form, (enCours.get(form) ?? 0) + 1);
      return () => {
        const n = (enCours.get(form) ?? 1) - 1;
        if (n > 0) enCours.set(form, n);
        else enCours.delete(form);
      };
    };
    const verifies = new WeakSet<Event>();
    const verifierPhotos = async (x: HTMLInputElement) => {
      const liberer = occuper(x.form);
      try {
        const choix = Array.from(x.files ?? []);
        const { bonnes, message } = await trierPhotos(choix, photosSeulement(x.accept));
        // Autre choix fait entre-temps : il a sa propre vérification.
        if (x.files?.length !== choix.length || choix.some((f, i) => x.files?.[i] !== f)) return;
        if (message) {
          x.value = "";
          if (bonnes.length) {
            const dt = new DataTransfer();
            for (const f of bonnes) dt.items.add(f);
            x.files = dt.files;
          }
          showToast(message, "erreur");
        }
        const suite = new Event("change", { bubbles: true });
        verifies.add(suite);
        x.dispatchEvent(suite);
      } finally {
        liberer();
      }
    };
    const choisir = (e: Event) => {
      const x = e.target;
      if (!(x instanceof HTMLInputElement) || x.type !== "file") return;
      if (!verifies.has(e) && !x.hasAttribute("data-fichier-abime") && aVerifier(x.files, photosSeulement(x.accept))) {
        e.stopImmediatePropagation();
        void verifierPhotos(x);
        return;
      }
      if (!concerne(x)) return;
      const form = x.form;
      if (!form || form.hasAttribute("data-gros-fichiers")) return;
      delete x.dataset.photoReduite;
      const liberer = occuper(form);
      // Après les gestes de la page : un écran qui réduit lui-même ses photos garde sa propre taille.
      window.setTimeout(() => {
        // Chargé au premier choix d'un fichier : aucune page n'en porte le poids.
        void import("@/lib/web/shrink-photo")
          .then((m) => (x.dataset.photoReduite ? m.reductionEnCours(x) : m.preparePhotos(x)))
          .catch(() => {})
          .finally(liberer);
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
