"use client";
import { useEffect, useState } from "react";
import { RefreshCw } from "lucide-react";
import { rechargerEnGardant } from "@/lib/web/saisie-signaux";

/**
 * Tirer vers le bas pour actualiser (AP-19, audit applis v0.571, v0.592) : la vue web des applications des stores n'a pas
 * le geste du navigateur. Seulement en haut de la page, jamais depuis un champ, une fenêtre ouverte, une zone qui défile
 * ou la borne en plein écran. Rien n'est envoyé : la page se recharge. Sans réseau elle reste telle quelle : la recharger
 * remplacerait un écran encore utilisable (relevés gardés sur l'appareil) par « pas de réseau » (tour 71).
 */
const TRIGGER = 70;

function blocked(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return true;
  if (target.closest("input, textarea, select, [contenteditable], dialog[open], [data-kiosk-full], [data-no-pull]"))
    return true;
  for (let el: Element | null = target; el && el !== document.body; el = el.parentElement) {
    if (el.scrollTop > 0) return true;
  }
  return false;
}

export function PullToRefresh() {
  const [pull, setPull] = useState(0);
  useEffect(() => {
    let start: number | null = null;
    let dist = 0;
    const down = (e: TouchEvent) => {
      start = e.touches.length === 1 && window.scrollY <= 0 && !blocked(e.target) ? e.touches[0]!.clientY : null;
      dist = 0;
    };
    const move = (e: TouchEvent) => {
      if (start === null) return;
      dist = Math.max(0, (e.touches[0]!.clientY - start) / 2);
      if (window.scrollY > 0) dist = 0;
      setPull(Math.min(dist, TRIGGER + 20));
    };
    const up = () => {
      if (start !== null && dist >= TRIGGER && navigator.onLine) rechargerEnGardant();
      else setPull(0);
      start = null;
      dist = 0;
    };
    window.addEventListener("touchstart", down, { passive: true });
    window.addEventListener("touchmove", move, { passive: true });
    window.addEventListener("touchend", up, { passive: true });
    window.addEventListener("touchcancel", up, { passive: true });
    return () => {
      window.removeEventListener("touchstart", down);
      window.removeEventListener("touchmove", move);
      window.removeEventListener("touchend", up);
      window.removeEventListener("touchcancel", up);
    };
  }, []);
  if (pull < 12) return null;
  const ready = pull >= TRIGGER;
  const horsLigne = !navigator.onLine;
  return (
    <div
      aria-hidden
      data-pull-refresh
      className="pointer-events-none fixed inset-x-0 top-[var(--encoche-haut,env(safe-area-inset-top))] z-[70] flex justify-center print:hidden"
      style={{ transform: `translateY(${pull}px)` }}
    >
      <span className="inline-flex items-center gap-2 rounded-full border border-border bg-surface px-3 py-1.5 text-xs font-semibold text-fg shadow-float">
        <RefreshCw className="h-4 w-4 text-accent" style={{ transform: `rotate(${pull * 4}deg)` }} />
        {horsLigne ? "Pas de réseau" : ready ? "Relâchez pour actualiser" : "Tirez pour actualiser"}
      </span>
    </div>
  );
}
