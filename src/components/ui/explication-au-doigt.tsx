"use client";
import { useEffect, useRef, useState } from "react";
import { explicationDe } from "@/lib/web/explication-au-doigt";

/** Texte coupé par « … » : la bulle montre alors le texte entier. */
const coupe = (e: Element) => e.scrollWidth > e.clientWidth + 1;

/**
 * Bulle qui montre au doigt l'explication réservée à la souris (attribut `title`), posée une fois dans la mise en page racine.
 * Se ferme au toucher suivant, au défilement ou avec Échap. Une souris garde la bulle du navigateur.
 */
export function ExplicationAuDoigt() {
  const [bulle, setBulle] = useState<{ texte: string; haut: number; bas: number; milieu: number } | null>(null);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let debut: { x: number; y: number; t: number } | null = null;
    const down = (e: PointerEvent) => {
      setBulle(null);
      debut = e.pointerType === "mouse" ? null : { x: e.clientX, y: e.clientY, t: e.timeStamp };
    };
    // « pointerup » et non « click » : l'iPhone n'envoie pas de clic sur un simple texte.
    const up = (e: PointerEvent) => {
      const d = debut;
      debut = null;
      if (!d || Math.hypot(e.clientX - d.x, e.clientY - d.y) > 10 || e.timeStamp - d.t > 600) return;
      if (!(e.target instanceof Element)) return;
      const x = explicationDe(e.target, coupe);
      if (!x) return;
      const r = x.element.getBoundingClientRect();
      setBulle({ texte: x.texte, haut: r.top, bas: r.bottom, milieu: (r.left + r.right) / 2 });
    };
    const close = () => setBulle(null);
    const key = (e: KeyboardEvent) => e.key === "Escape" && close();
    document.addEventListener("pointerdown", down);
    document.addEventListener("pointerup", up);
    document.addEventListener("scroll", close, { capture: true, passive: true });
    document.addEventListener("keydown", key);
    return () => {
      document.removeEventListener("pointerdown", down);
      document.removeEventListener("pointerup", up);
      document.removeEventListener("scroll", close, { capture: true });
      document.removeEventListener("keydown", key);
    };
  }, []);

  useEffect(() => {
    const el = ref.current;
    if (!el || !bulle) return;
    // Au-dessus de tout, même d'une fenêtre « <dialog> » ouverte. Absent des vieux navigateurs : la bulle reste en position fixe.
    el.showPopover?.();
    const h = el.offsetHeight;
    // Centrée sur le mot touché, sans jamais sortir de l'écran.
    const max = document.documentElement.clientWidth - 16 - el.offsetWidth;
    el.style.left = `${Math.max(16, Math.min(max, bulle.milieu - el.offsetWidth / 2))}px`;
    const dessous = bulle.bas + 8 + h <= window.innerHeight - 8;
    el.style.top = `${Math.max(8, dessous ? bulle.bas + 8 : bulle.haut - 8 - h)}px`;
  }, [bulle]);

  return (
    <div role="status" className="contents print:hidden">
      {bulle && (
        <div
          key={`${bulle.haut}-${bulle.texte}`}
          ref={ref}
          popover="manual"
          data-explication-au-doigt
          className="fixed bottom-auto left-4 right-auto z-[70] m-0 w-max max-w-[min(24rem,calc(100vw-2rem))] whitespace-pre-line break-words rounded-xl border border-border bg-surface p-3 text-left text-sm leading-snug text-fg shadow-float"
        >
          {bulle.texte}
        </div>
      )}
    </div>
  );
}
