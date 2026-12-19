"use client";
import { useEffect, useRef, useState, type ReactNode } from "react";

/**
 * Affiche son contenu seulement quand il approche de l'écran (audit du site vitrine SV-08, v0.586) : l'accueil ne
 * construit plus la démonstration complète au chargement, ce qui allège le téléphone. Une réserve de hauteur évite que
 * la page saute ; sans IntersectionObserver (vieux navigateur), le contenu s'affiche tout de suite.
 */
export function WhenVisible({ children, minHeight }: { children: ReactNode; minHeight: number }) {
  const ref = useRef<HTMLDivElement>(null);
  const [shown, setShown] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof IntersectionObserver === "undefined") {
      setShown(true);
      return;
    }
    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setShown(true);
          io.disconnect();
        }
      },
      { rootMargin: "600px 0px" },
    );
    io.observe(el);
    return () => io.disconnect();
  }, []);
  return (
    <div ref={ref} style={shown ? undefined : { minHeight }}>
      {shown ? children : null}
    </div>
  );
}
