"use client";
import { Img } from "@/components/ui/img";
import { useState } from "react";

/** Illustration de secours quand une photo ne s'affiche pas (fichier livré avec ALTAIR, jamais cassé). */
const FALLBACK = "/produits/takeout-box.svg";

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
      className={`grid shrink-0 place-items-center overflow-hidden border border-border ${cutout ? "bg-white" : "bg-surface-2/60"} ${size === "lg" ? "border-0" : ""} ${box} ${pad}`}
      aria-hidden
    >
      <Img
        src={src}
        alt=""
        className={`h-full w-full ${photo && !cutout ? "object-cover" : "object-contain"}`}
        loading="lazy"
        decoding="async"
        onError={() => {
          if (src !== fallback) setFailed(wanted);
        }}
      />
    </span>
  );
}
