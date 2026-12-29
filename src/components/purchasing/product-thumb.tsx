"use client";
import { Img } from "@/components/ui/img";
import { useEffect, useRef, useState } from "react";
import { Package } from "lucide-react";

/** Illustration de secours quand une photo ne s'affiche pas (fichier livré avec ALTAIR, jamais cassé). */
const FALLBACK = "/produits/takeout-box.webp";

export function ProductThumb({
  src: wanted,
  size = "md",
  fallback = FALLBACK,
}: {
  src: string;
  size?: "sm" | "md" | "lg" | "xl" | "row";
  fallback?: string;
}) {
  // Photo introuvable ou illisible (bug porteur 14/12, iPhone : « ? » à la place de la photo) : l'illustration livrée avec ALTAIR prend le relais.
  const [failed, setFailed] = useState<string | null>(null);
  const src = failed === wanted ? fallback : wanted;
  // Sans réseau, l'illustration non plus n'arrive pas : une icône au lieu de l'image cassée du téléphone (tour 84).
  const [none, setNone] = useState<string | null>(null);
  const holder = useRef<HTMLSpanElement>(null);
  const lost = () => {
    if (src !== fallback) setFailed(wanted);
    else setNone(wanted);
  };
  // Image déjà en échec avant que la page ne soit prête : son « error » est passé sans être entendu. `decode` le redit.
  useEffect(() => {
    const img = holder.current?.querySelector("img");
    if (!img?.complete || img.naturalWidth > 0) return;
    let on = true;
    img.decode().catch(() => on && lost());
    return () => {
      on = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- une vérification par adresse d'image
  }, [src]);
  // Le réseau revient : on redemande la photo, sans attendre que la page soit rouverte.
  useEffect(() => {
    if (failed === null) return;
    const again = () => {
      setFailed(null);
      setNone(null);
    };
    window.addEventListener("online", again);
    return () => window.removeEventListener("online", again);
  }, [failed]);
  const photo =
    src.startsWith("/produits/photo/") ||
    src.startsWith("/produits/phototheque/") ||
    src.startsWith("/media/") ||
    src.startsWith("/achats/mercuriales/categories/image/") ||
    src.startsWith("/produits/categories/");
  // Photo de la base (v0.239) : détourée (fond transparent), posée entière sur fond blanc au lieu d'être rognée.
  const cutout = src.startsWith("/produits/photo/");
  const box =
    size === "sm"
      ? "h-9 w-9 rounded-full"
      : size === "lg"
        ? "h-full w-full rounded-none"
        : size === "xl"
          ? "h-20 w-20 rounded-2xl sm:h-24 sm:w-24"
          : size === "row"
            ? "h-16 w-16 rounded-2xl sm:h-24 sm:w-24"
            : "h-16 w-16 rounded-2xl sm:h-[72px] sm:w-[72px]";
  const pad = cutout
    ? size === "sm"
      ? "p-0.5"
      : "p-1"
    : photo
      ? ""
      : size === "sm"
        ? "p-1.5"
        : size === "lg"
          ? "p-[18%]"
          : size === "xl"
            ? "p-3.5"
            : size === "row"
              ? "p-2.5 sm:p-3.5"
              : "p-2.5";
  return (
    <span
      ref={holder}
      className={`grid shrink-0 place-items-center overflow-hidden border border-border ${cutout ? "bg-white" : "bg-surface-2/60"} ${size === "lg" ? "border-0" : ""} ${box} ${pad}`}
      aria-hidden
    >
      {none === wanted ? (
        <Package className="h-1/2 max-h-8 w-1/2 max-w-8 text-muted" />
      ) : (
        <Img
          src={src}
          alt=""
          className={`h-full w-full ${photo && !cutout ? "object-cover" : "object-contain"}`}
          loading="lazy"
          decoding="async"
          onError={lost}
        />
      )}
    </span>
  );
}
