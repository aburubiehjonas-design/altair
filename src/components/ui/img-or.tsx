"use client";
import { type ComponentProps, type ReactNode, useEffect, useRef, useState } from "react";
import { Img } from "@/components/ui/img";

/**
 * Image qui laisse la place à `fallback` quand elle n'arrive pas (réseau coupé, fichier illisible) :
 * jamais le « ? » de l'iPhone ni l'image cassée d'Android (tour 105 de l'appli Commande).
 */
export function ImgOr({ fallback, src, ...props }: ComponentProps<typeof Img> & { src: string; fallback: ReactNode }) {
  const [lost, setLost] = useState<string | null>(null);
  const ref = useRef<HTMLImageElement>(null);
  // Déjà en échec avant que la page ne soit prête : son « error » est passé sans être entendu. `decode` le redit.
  useEffect(() => {
    const img = ref.current;
    if (!img?.complete || img.naturalWidth > 0) return;
    let on = true;
    img.decode().catch(() => on && setLost(src));
    return () => {
      on = false;
    };
  }, [src]);
  // Le réseau revient : on redemande la photo, sans attendre que la page soit rouverte.
  useEffect(() => {
    if (lost === null) return;
    const again = () => setLost(null);
    window.addEventListener("online", again);
    return () => window.removeEventListener("online", again);
  }, [lost]);
  if (lost === src) return fallback;
  return <Img {...props} ref={ref} src={src} onError={() => setLost(src)} />;
}
