"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import type { ReactNode } from "react";

/** Ampoule en haut de chaque écran (v0.800) : une idée ou une demande à l'équipe ALTAIR, avec la page d'où l'on vient.
    L'icône arrive dessinée du serveur : ce fichier est chargé sur tous les écrans (budget de poids). */
export function IdeaLink({ children }: { children: ReactNode }) {
  const path = usePathname() ?? "/";
  const here = path === "/idees" || path.startsWith("/idees/");
  return (
    <Link
      prefetch={false}
      href={here ? "/idees" : `/idees?${new URLSearchParams({ depuis: path })}`}
      aria-current={here ? "page" : undefined}
      aria-label="IA.LTAIR : une idée, une demande"
      title="IA.LTAIR : une idée, une demande"
      className="grid h-9 w-9 place-items-center rounded-full text-muted hover:bg-surface/70 hover:text-fg aria-[current=page]:text-accent pointer-coarse:h-11 pointer-coarse:w-11"
      data-idea-link
    >
      {children}
    </Link>
  );
}
