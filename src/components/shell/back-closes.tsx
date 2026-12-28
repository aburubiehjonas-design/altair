"use client";
import { useEffect } from "react";
import { estFlottant } from "@/lib/web/volets-flottants";
import { garderFenetreOuverte } from "@/lib/web/geste-hors-fenetre";

const MARK = "fenetreOuverte";
const CLOSE = '[data-dialog-close], [aria-label="Fermer"]';

const flottant = (summary: HTMLElement) =>
  summary.getClientRects().length > 0 &&
  estFlottant(summary.parentElement as HTMLDetailsElement, (e) => getComputedStyle(e).position);

/** Ce que « retour » doit fermer, la fenêtre du dessus d'abord : elle, et le geste qui la ferme. */
function topWindow(): (() => void) | null {
  const native = [...document.querySelectorAll<HTMLDialogElement>("dialog[open]")].at(-1);
  // Menu du compte, choix d'une page en haut du téléphone, liste de choix ; petits volets flottants (C11-187).
  const opener =
    [...document.querySelectorAll<HTMLElement>('button[aria-haspopup][aria-expanded="true"]')]
      .filter((x) => x.getClientRects().length)
      .at(-1) ?? [...document.querySelectorAll<HTMLElement>("details[open] > summary")].filter(flottant).at(-1);
  if (opener && (!native || native.contains(opener))) return () => opener.click();
  if (native)
    return () => {
      // Comme Échap : la fenêtre peut refuser ou faire son propre ménage.
      if (native.dispatchEvent(new Event("cancel", { cancelable: true }))) native.close();
    };
  const menu = document.querySelector<HTMLInputElement>("#nav-toggle:checked");
  if (menu) return () => menu.click();
  const made = [...document.querySelectorAll<HTMLElement>('[role="dialog"], [data-back-closes]')]
    .filter((x) => x.getClientRects().length)
    .at(-1);
  const button = made?.querySelector<HTMLElement>(CLOSE) ?? made?.parentElement?.querySelector<HTMLElement>(CLOSE);
  return button ? () => button.click() : null;
}

/**
 * Téléphone et tablette : le bouton « retour » d'Android ou le glissement d'iPhone ferme la fenêtre ouverte au lieu de
 * faire quitter la page (la saisie en cours était perdue). Une fenêtre qui s'ouvre ajoute une étape à l'historique ; la
 * fermer autrement laisse cette étape, sautée toute seule au retour suivant. On ne recule jamais au moment de la
 * fermeture : ce recul pourrait annuler la page qu'un envoi réussi est en train d'ouvrir.
 */
export function BackCloses() {
  useEffect(() => garderFenetreOuverte(window), []);
  // Une page choisie dans le menu du téléphone s'ouvrait derrière lui : il restait ouvert.
  useEffect(() => {
    const onClick = (e: MouseEvent) => {
      const link = (e.target as Element | null)?.closest?.("[data-tiroir] a[href]");
      if (link) document.querySelector<HTMLInputElement>("#nav-toggle:checked")?.click();
    };
    // Clavier d'une tablette : Échap ferme aussi ce menu (C10-089).
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented || document.querySelector("dialog[open]")) return;
      const menu = document.querySelector<HTMLInputElement>("#nav-toggle:checked");
      menu?.click();
      menu?.focus({ preventScroll: true });
    };
    document.addEventListener("click", onClick);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("click", onClick);
      document.removeEventListener("keydown", onKey);
    };
  }, []);
  useEffect(() => {
    if (!window.matchMedia("(pointer: coarse)").matches) return;
    // L'étape porte son adresse : Next recopie parfois l'état d'une étape sur la page suivante.
    const onStep = () => window.history.state?.[MARK] === window.location.href;
    let marked = onStep();
    let href = window.location.href;
    let closing = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const sync = () => {
      timer = undefined;
      if (window.location.href !== href) {
        marked = onStep();
        href = window.location.href;
      }
      if (closing || marked || !topWindow()) return;
      // Sans adresse : le routeur de Next garde sa page, il ne recharge rien.
      window.history.pushState({ [MARK]: href }, "");
      marked = true;
    };
    // Un lien du menu change de page avant que le menu se ferme : on laisse passer ce moment.
    const later = () => {
      timer ??= setTimeout(sync, 150);
    };
    const onPop = (e: PopStateEvent) => {
      const left = marked && window.location.href === href;
      marked = onStep();
      href = window.location.href;
      if (!left || marked) return;
      // Même page, même adresse : ni le routeur ni les étapes d'un formulaire n'ont à réagir.
      e.stopImmediatePropagation();
      const close = topWindow();
      if (!close) return window.history.back();
      closing = true;
      close();
      // Encore une fenêtre dessous, ou une fenêtre qui a refusé de se fermer : elle reprend son étape.
      setTimeout(() => {
        closing = false;
        sync();
      }, 300);
    };
    const seen = new MutationObserver(later);
    seen.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ["open"] });
    document.addEventListener("change", later);
    window.addEventListener("popstate", onPop, true);
    later();
    return () => {
      clearTimeout(timer);
      seen.disconnect();
      document.removeEventListener("change", later);
      window.removeEventListener("popstate", onPop, true);
    };
  }, []);
  return null;
}
