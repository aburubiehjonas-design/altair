"use client";
import { useEffect, useRef, useState } from "react";
import { TriangleAlert } from "lucide-react";
import { usePathname } from "next/navigation";
import { compteChange, suiteOnglet } from "@/lib/web/onglet-du-compte";

/** Au plus une question toutes les 5 minutes, et seulement quand la personne revient sur la page ou commence à saisir. */
const RYTHME_MS = 5 * 60_000;
type Etat = "ok" | "expiree" | "autre";

/**
 * Prévient avant l'envoi que la session a expiré, ou qu'un autre compte ou une autre société est ouvert dans un autre onglet :
 * la page reste telle quelle, avec tout ce qui est tapé, le temps de se reconnecter à côté (v0.844, K-827).
 */
export function SessionWatch({ owner }: { owner: string }) {
  const [etat, setEtat] = useState<Etat>("ok");
  const vu = useRef(0);
  const saisie = useRef(false);
  const path = usePathname();
  const enAlerte = etat !== "ok";
  useEffect(() => {
    saisie.current = false;
  }, [path]);
  useEffect(() => {
    vu.current ||= Date.now();
    let actif = true;
    const verifier = async (depart = false) => {
      // En alerte, chaque retour sur l'onglet revérifie : le message disparaît dès la reconnexion.
      if (!depart && (document.visibilityState !== "visible" || (!enAlerte && Date.now() - vu.current < RYTHME_MS)))
        return;
      vu.current = Date.now();
      try {
        const r = await fetch("/api/session", { cache: "no-store" });
        if (!r.ok) return;
        const { owner: ouvert } = (await r.json()) as { owner: string | null };
        if (!actif) return;
        const occupe = saisie.current || !!document.querySelector("dialog[open]");
        if (depart && !enAlerte && suiteOnglet(owner, ouvert, occupe) === "recharger") return location.reload();
        setEtat(ouvert === owner ? "ok" : ouvert ? "autre" : "expiree");
      } catch {
        // Hors réseau : rien à dire ici, l'envoi a son propre message.
      }
    };
    const compte = (e: StorageEvent) => {
      if (compteChange(e.key, e.newValue, owner)) void verifier(true);
    };
    const taper = (e: Event) => {
      if ((e.target as HTMLInputElement).type !== "search") saisie.current = true;
    };
    const surveiller = () => void verifier();
    document.addEventListener("visibilitychange", surveiller);
    window.addEventListener("focus", surveiller);
    document.addEventListener("focusin", surveiller);
    window.addEventListener("storage", compte);
    document.addEventListener("input", taper, true);
    return () => {
      actif = false;
      document.removeEventListener("visibilitychange", surveiller);
      window.removeEventListener("focus", surveiller);
      document.removeEventListener("focusin", surveiller);
      window.removeEventListener("storage", compte);
      document.removeEventListener("input", taper, true);
    };
  }, [owner, enAlerte]);

  if (etat === "ok") return null;
  return (
    <div
      role="alert"
      data-session-watch={etat}
      className="fixed inset-x-0 top-[var(--encoche-haut,env(safe-area-inset-top))] z-[70] flex justify-center p-3 print:hidden"
    >
      <div className="flex w-full max-w-xl flex-wrap items-center gap-3 rounded-2xl border border-warning/40 bg-surface px-4 py-3 text-sm text-fg shadow-float">
        <TriangleAlert className="h-5 w-5 shrink-0 text-warning" aria-hidden />
        <p className="min-w-0 flex-1 basis-60">
          {etat === "expiree"
            ? "Votre session a expiré. Reconnectez-vous à côté, puis revenez ici : ce que vous avez tapé reste en place."
            : "Un autre compte ou une autre société est ouvert dans un autre onglet. N'enregistrez pas ici : rechargez la page."}
        </p>
        {etat === "expiree" ? (
          <a
            href="/login"
            target="_blank"
            rel="noopener"
            className="inline-flex min-h-11 items-center rounded-btn bg-accent px-4 font-semibold text-white"
          >
            Se reconnecter
          </a>
        ) : (
          <button
            type="button"
            onClick={() => location.reload()}
            className="inline-flex min-h-11 items-center rounded-btn bg-accent px-4 font-semibold text-white"
          >
            Recharger
          </button>
        )}
      </div>
    </div>
  );
}
