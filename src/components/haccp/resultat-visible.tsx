"use client";
import { useEffect, useRef, type ReactNode } from "react";
import { defilementUtile, zoneVisible } from "@/lib/web/reponse-visible";

/**
 * Résultat écrit en haut de la page après « Terminer » : la page restait où elle était, et au téléphone personne ne voyait
 * si le refroidissement était conforme (tour 108). Elle remonte jusqu'à lui. À monter avec une `key` propre au contrôle.
 */
export function ResultatVisible({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    // Après la mise en place de la page, qui garde sinon sa position.
    const t = setTimeout(() => {
      const dy = ref.current && defilementUtile(ref.current.getBoundingClientRect(), zoneVisible());
      if (dy) window.scrollBy({ top: dy, behavior: "smooth" });
    }, 50);
    return () => clearTimeout(t);
  }, []);
  return (
    <div ref={ref} className="mb-6">
      {children}
    </div>
  );
}
