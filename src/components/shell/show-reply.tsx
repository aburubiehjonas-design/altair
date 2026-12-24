"use client";
import { useEffect } from "react";
import { defilementUtile, zoneVisible } from "@/lib/web/reponse-visible";

const REPONSE = "[aria-live],[role=alert],[role=status]";
/** Au-delà, la personne est passée à autre chose : la page ne bouge plus toute seule. */
const ATTENTE_MS = 15_000;

/**
 * Bouton touché tout en bas de l'écran : la réponse (« Choisissez le salarié », « Réglages enregistrés ») s'écrivait
 * dessous, cachée par la barre du téléphone, et le bouton semblait ne rien faire. La page monte juste assez pour la montrer.
 */
export function ShowReply() {
  useEffect(() => {
    let arrete = () => {};
    const envoi = (e: Event) => {
      const f = e.target;
      if (!(f instanceof HTMLFormElement) || f.method === "dialog" || f.closest("dialog,[role=dialog]")) return;
      arrete();
      const depart = window.scrollY;
      // Certaines réponses s'écrivent juste à côté du formulaire, et non dedans.
      const autour = f.parentElement ?? f;
      const montre = new MutationObserver((changes) => {
        // La réponse change dans sa zone (cible), ou la zone entière vient d'apparaître (nœuds ajoutés).
        const zone = changes
          .flatMap(({ target, addedNodes }) => [target, ...addedNodes])
          .map((n) => {
            const el = n instanceof Element ? n : n.parentElement;
            return (
              el?.closest<HTMLElement>(REPONSE) ??
              (n === el && el !== autour ? el.querySelector<HTMLElement>(REPONSE) : null)
            );
          })
          .find((z) => z && autour.contains(z) && z.innerText.trim());
        if (!zone) return;
        arrete();
        // La personne a fait défiler la page entre-temps : elle reste où elle est.
        if (Math.abs(window.scrollY - depart) > 120) return;
        const dy = defilementUtile(zone.getBoundingClientRect(), zoneVisible());
        if (dy) window.scrollBy({ top: dy, behavior: "smooth" });
      });
      montre.observe(autour, { childList: true, subtree: true, characterData: true });
      const fin = setTimeout(() => arrete(), ATTENTE_MS);
      arrete = () => {
        montre.disconnect();
        clearTimeout(fin);
      };
    };
    document.addEventListener("submit", envoi, true);
    return () => {
      document.removeEventListener("submit", envoi, true);
      arrete();
    };
  }, []);
  return null;
}
