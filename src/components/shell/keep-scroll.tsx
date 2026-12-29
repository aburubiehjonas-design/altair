"use client";
import { usePathname, useSearchParams } from "next/navigation";
import { useEffect, useRef } from "react";
import { pagesTouchees, versDebutDeListe } from "@/lib/web/debut-de-liste";

/**
 * Garde la position de lecture quand on reste sur la même page (demande du porteur, 05/12/2026 : « quand je clique
 * quelque part je remonte en haut du site ») : semaine suivante du planning, filtres, onglets en « ?… ». Next.js remonte
 * en haut à chaque navigation ; ici, si seule l'adresse après le « ? » change, on revient où l'on était au moment du clic.
 * « Suivant » d'une liste découpée en pages ouvre la page suivante sur sa première ligne (C11-186).
 * Une nouvelle page (autre chemin) s'ouvre toujours en haut. Les filtres en formulaire « GET » rechargent la page :
 * la position est alors notée juste avant l'envoi (sessionStorage, 15 s) et reprise au chargement.
 */
const KEY = "altair-keep-scroll";
/** Réponse portée par l'adresse ; `n` distingue deux réponses identiques de suite (deux enregistrements). */
const okOf = (query: string) => {
  const q = new URLSearchParams(query);
  return q.has("ok") ? `${q.get("ok")}:${q.get("n") ?? ""}` : null;
};
type Note = { path: string; y: number; t: number };
/** Position notée à l'envoi d'un filtre : reprise sur la même page, sauf si l'adresse vise un endroit « #… » (C02-312). */
export const aReprendre = (n: Note, ici: { pathname: string; hash: string }, now: number) =>
  !ici.hash && n.path === ici.pathname && now - n.t < 15000 && n.y > 0;
export function KeepScroll() {
  const path = usePathname();
  const query = useSearchParams().toString();
  const at = useRef({ path, query, y: 0, pages: null as string | null });
  useEffect(() => {
    try {
      const saved = JSON.parse(sessionStorage.getItem(KEY) ?? "null") as Note | null;
      sessionStorage.removeItem(KEY);
      if (saved && aReprendre(saved, window.location, Date.now())) {
        requestAnimationFrame(() => window.scrollTo({ top: saved.y, behavior: "instant" as ScrollBehavior }));
      }
    } catch {
      /* stockage indisponible : rien à reprendre */
    }
    const onSubmit = (e: Event) => {
      const f = e.target as HTMLFormElement | null;
      if (f && f.method === "get" && !e.defaultPrevented) {
        try {
          sessionStorage.setItem(
            KEY,
            JSON.stringify({ path: window.location.pathname, y: window.scrollY, t: Date.now() }),
          );
        } catch {
          /* rien */
        }
      }
    };
    document.addEventListener("submit", onSubmit);
    const save = () => {
      at.current.y = window.scrollY;
    };
    const clic = (e: Event) => {
      at.current.pages = pagesTouchees(e.target);
    };
    document.addEventListener("click", clic, true);
    for (const ev of ["pointerdown", "keydown", "submit", "change"])
      document.addEventListener(ev, save, { capture: true, passive: true });
    return () => {
      document.removeEventListener("submit", onSubmit);
      document.removeEventListener("click", clic, true);
      for (const ev of ["pointerdown", "keydown", "submit", "change"])
        document.removeEventListener(ev, save, { capture: true });
    };
  }, []);
  useEffect(() => {
    const prev = at.current;
    // Réponse à un envoi, montrée en haut de la page (AnswerOnTop) : y rester, sinon elle passe inaperçue.
    const answered =
      !!document.querySelector("[data-answer-on-top]") && okOf(query) !== null && okOf(query) !== okOf(prev.query);
    if (prev.path === path && prev.query !== query && prev.y > 0 && !window.location.hash && !answered) {
      const { y, pages } = prev;
      requestAnimationFrame(() =>
        requestAnimationFrame(() => {
          window.scrollTo({ top: y, behavior: "instant" as ScrollBehavior });
          if (pages) versDebutDeListe(pages);
        }),
      );
    }
    at.current = { path, query, y: prev.y, pages: null };
  }, [path, query]);
  return null;
}
