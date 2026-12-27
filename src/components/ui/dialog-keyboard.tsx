"use client";
import { useEffect, useRef, useState } from "react";

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled], [type="hidden"]), select:not([disabled]), textarea:not([disabled]), summary, [tabindex]:not([tabindex="-1"])';
/** Fenêtres ouvertes, la dernière au-dessus : elle seule répond au clavier. */
const stack: HTMLElement[] = [];

/**
 * Clavier et lecteur d'écran dans une fenêtre écrite à la main (`role="dialog"`), audit accessibilité du 23/12/2026.
 * À poser comme premier enfant de la fenêtre. Sans lui, le curseur du clavier reste sur la page cachée derrière.
 * - à l'ouverture, le curseur entre dans la fenêtre (sur le cadre, pas sur un champ : le clavier du téléphone ne s'ouvre pas) ;
 * - Tab tourne dans la fenêtre ; Échap appuie sur son bouton « Fermer » (`escape={false}` si l'écran le fait déjà) ;
 * - à la fermeture, le curseur revient sur le bouton d'où l'on vient.
 * Une fenêtre `<dialog>` native fait déjà tout cela : préférer `ModalButton` pour un nouvel écran.
 */
export function DialogKeyboard({ escape = true }: { escape?: boolean }) {
  const ref = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const box = ref.current?.closest<HTMLElement>('[role="dialog"]');
    if (!box) return;
    const from = document.activeElement as HTMLElement | null;
    stack.push(box);
    if (!box.contains(from)) {
      if (!box.hasAttribute("tabindex")) box.tabIndex = -1;
      box.style.outline = "none";
      box.focus({ preventScroll: true });
    }
    const key = (e: KeyboardEvent) => {
      // Une fenêtre au-dessus (confirmation native ou autre) garde la main.
      if (stack.at(-1) !== box || document.querySelector("dialog[open]")) return;
      const active = document.activeElement as HTMLElement | null;
      if (e.key === "Escape" && escape && !e.defaultPrevented) {
        // Une liste de suggestions ouverte se ferme d'abord, sans perdre la saisie de la fenêtre.
        if (active?.getAttribute("aria-expanded") === "true") return;
        box.querySelector<HTMLElement>('[data-dialog-close], [aria-label="Fermer"]:not([tabindex="-1"])')?.click();
      }
      if (e.key !== "Tab") return;
      const all = [...box.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((x) => x.getClientRects().length);
      const first = all[0],
        last = all.at(-1);
      if (!first || !last) return e.preventDefault();
      const outside = !active || !box.contains(active) || active === box;
      if (e.shiftKey ? outside || active === first : !!active && active === last) {
        e.preventDefault();
        (e.shiftKey ? last : first).focus();
      } else if (outside) {
        e.preventDefault();
        first.focus();
      }
    };
    document.addEventListener("keydown", key);
    return () => {
      document.removeEventListener("keydown", key);
      stack.splice(stack.lastIndexOf(box), 1);
      const now = document.activeElement;
      if (from?.isConnected && (!now || now === document.body || box.contains(now)))
        from.focus({ preventScroll: true });
    };
  }, [escape]);
  return <span ref={ref} hidden />;
}

/** La même chose pour une fenêtre posée dans un `<details>` : elle est dans la page avant d'être ouverte, le clavier n'y entre qu'à l'ouverture. */
export function VoletKeyboard() {
  const ref = useRef<HTMLSpanElement>(null);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const volet = ref.current?.closest("details");
    if (!volet) return;
    const suivre = () => setOpen(volet.open);
    suivre();
    volet.addEventListener("toggle", suivre);
    return () => volet.removeEventListener("toggle", suivre);
  }, []);
  return (
    <span ref={ref} hidden>
      {open && <DialogKeyboard />}
    </span>
  );
}
