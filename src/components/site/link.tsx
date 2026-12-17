"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import type { ComponentProps } from "react";

/**
 * Lien du site public (v0.325). Le menu et le pied de page portent une trentaine de liens : préchargés d'office, ils
 * faisaient rendre autant de pages au serveur à chaque visite. Ici la page n'est préchargée qu'à l'intention
 * (survol, focus, doigt posé) : la navigation reste immédiate, sans ces requêtes inutiles. Rien ne change à l'écran.
 */
export function SiteLink({ onPointerEnter, onFocus, onTouchStart, href, ...rest }: ComponentProps<typeof Link>) {
  const router = useRouter();
  const warm = () => {
    if (typeof href === "string" && href.startsWith("/") && !href.startsWith("//")) router.prefetch(href);
  };
  return (
    <Link
      {...rest}
      href={href}
      prefetch={false}
      onPointerEnter={(e) => {
        warm();
        onPointerEnter?.(e);
      }}
      onFocus={(e) => {
        warm();
        onFocus?.(e);
      }}
      onTouchStart={(e) => {
        warm();
        onTouchStart?.(e);
      }}
    />
  );
}
