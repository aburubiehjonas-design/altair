"use client";
import { useEffect, useRef, useState } from "react";
import { usePathname, useSearchParams } from "next/navigation";
import { CalendarClock } from "lucide-react";
import { formatDiffere } from "@/lib/format/format-differe";
import { rechargerEnGardant } from "@/lib/web/saisie-signaux";

/** Une date coûte 40 à 55 ms la première fois au téléphone : jamais demandée à l'ouverture d'une page (C10-104). */
const JOUR = formatDiffere("fr-CA", { timeZone: "Europe/Paris" });
/** Pas de rechargement sous les doigts de quelqu'un : une minute sans aucun geste. */
const CALME_MS = 60_000;

/**
 * Page restée ouverte après minuit (audit du 23/12, tour 39) : la tablette de cuisine garde son écran allumé, et montrait le
 * lendemain matin les relevés de la veille comme faits « aujourd'hui », avec les dates de la veille déjà remplies. Au
 * changement de jour (heure de Paris), la page se recharge seule. Si une saisie est commencée, elle reste et un bandeau prévient.
 */
export function DayWatch() {
  const page = `${usePathname()}?${useSearchParams()}`;
  const affichee = useRef(0);
  const geste = useRef(0);
  const saisie = useRef(false);
  const enCours = useRef(false);
  const [change, setChange] = useState(false);

  // Nouvelle page : affichée avec la date du moment, sans saisie en cours.
  useEffect(() => {
    affichee.current = Date.now();
    saisie.current = false;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- la page vient d'être chargée à la date du jour
    setChange(false);
  }, [page]);

  useEffect(() => {
    const noter = () => {
      geste.current = Date.now();
    };
    const ecrire = () => {
      saisie.current = true;
      noter();
    };
    const verifier = () => {
      if (document.visibilityState !== "visible" || JOUR.format(Date.now()) === JOUR.format(affichee.current)) return;
      // La borne de pointage relit déjà le serveur chaque minute.
      if (location.pathname === "/pointeuse/borne") return;
      if (saisie.current || document.querySelector("dialog[open]")) return setChange(true);
      if (Date.now() - geste.current < CALME_MS || !navigator.onLine || enCours.current) return;
      enCours.current = true;
      // Le serveur doit répondre : une tablette sans réseau garde sa page utilisable plutôt qu'un écran vide.
      fetch("/api/session", { cache: "no-store" }).then(
        (r) => {
          if (r.ok && !saisie.current) location.reload();
          else enCours.current = false;
        },
        () => {
          enCours.current = false;
        },
      );
    };
    const minuterie = setInterval(verifier, 30_000);
    document.addEventListener("visibilitychange", verifier);
    window.addEventListener("pointerdown", noter, true);
    window.addEventListener("keydown", noter, true);
    document.addEventListener("input", ecrire, true);
    return () => {
      clearInterval(minuterie);
      document.removeEventListener("visibilitychange", verifier);
      window.removeEventListener("pointerdown", noter, true);
      window.removeEventListener("keydown", noter, true);
      document.removeEventListener("input", ecrire, true);
    };
  }, []);

  if (!change) return null;
  return (
    <div
      role="alert"
      data-jour-change
      className="fixed inset-x-0 top-[var(--encoche-haut,env(safe-area-inset-top))] z-[68] flex justify-center p-3 print:hidden"
    >
      <div className="flex w-full max-w-xl flex-wrap items-center gap-3 rounded-2xl border border-warning/40 bg-surface px-4 py-3 text-sm text-fg shadow-float">
        <CalendarClock className="h-5 w-5 shrink-0 text-warning" aria-hidden />
        <p className="min-w-0 flex-1 basis-60">
          <strong>Le jour a changé.</strong> Cette page date d&apos;hier : vérifiez la date avant d&apos;enregistrer.
        </p>
        <button
          type="button"
          onClick={rechargerEnGardant}
          className="inline-flex min-h-11 items-center rounded-btn border border-border bg-surface px-4 font-semibold"
        >
          Recharger la page
        </button>
      </div>
    </div>
  );
}
