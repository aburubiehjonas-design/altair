"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";

/** Petit logo IA.LTAIR en haut de chaque écran (ampoule jusqu'à la v0.800) : une idée ou une demande à l'équipe ALTAIR,
    avec la page d'où l'on vient. Relief et ciel animés en CSS seul (`.ia-chip`) : ce fichier est chargé sur tous les écrans. */
export function IdeaLink() {
  const path = usePathname() ?? "/";
  const here = path === "/idees" || path.startsWith("/idees/");
  return (
    <Link
      prefetch={false}
      href={here ? "/idees" : `/idees?${new URLSearchParams({ depuis: path })}`}
      aria-current={here ? "page" : undefined}
      aria-label="IA.LTAIR : une idée, une demande"
      title="IA.LTAIR : une idée, une demande"
      className="ia-tap"
      data-idea-link
    >
      {/* `key` : le logo se remet à tourner à chaque page. */}
      <span key={path} className="ia-chip" aria-hidden>
        <span className="ia-stars" />
        <span className="ia-stars ia-near" />
        <span className="ia-word">
          <b>IA</b>
          <span>.LTAIR</span>
        </span>
      </span>
    </Link>
  );
}
