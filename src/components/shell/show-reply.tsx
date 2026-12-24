"use client";
import { useEffect } from "react";
import { defilementUtile } from "@/lib/web/reponse-visible";

const REPONSE = "[aria-live],[role=alert],[role=status]";
/** Au-delà, la personne est passée à autre chose : la page ne bouge plus toute seule. */
const ATTENTE_MS = 15_000;

/** Partie de l'écran qui n'est cachée ni par l'en-tête, ni par la barre du bas du téléphone. */
function visible() {
  let haut = 0;
  let bas = window.innerHeight;
  for (const e of document.querySelectorAll<HTMLElement>("header, nav")) {
    const pos = getComputedStyle(e).position;
    if (pos !== "fixed" && pos !== "sticky") continue;
    const r = e.getBoundingClientRect();
    if (r.width < window.innerWidth * 0.6 || r.height > window.innerHeight / 3) continue;
    if (r.top <= 4 && r.bottom > 0) haut = Math.max(haut, r.bottom);
    else if (r.bottom >= window.innerHeight - 1 && r.top < window.innerHeight) bas = Math.min(bas, r.top);
  }
  return { haut, bas };
}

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
        const dy = defilementUtile(zone.getBoundingClientRect(), visible());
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
