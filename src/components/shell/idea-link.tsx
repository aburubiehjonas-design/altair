"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";

/** Petit logo IA.LTAIR en haut de chaque écran (ampoule jusqu'à la v0.800). `assistant` : il ouvre les questions sur les
    chiffres (v0.907) ; sinon, une idée ou une demande à l'équipe ALTAIR. La page d'où l'on vient est gardée dans les deux cas.
    Relief et ciel animés en CSS seul (`.ia-chip`) : ce fichier est chargé sur tous les écrans. */
export function IdeaLink({ assistant = false }: { assistant?: boolean }) {
  const path = usePathname() ?? "/";
  const sur = (p: string) => path === p || path.startsWith(`${p}/`);
  const here = sur("/idees") || sur("/ialtair");
  const cible = assistant ? "/ialtair" : "/idees";
  const dit = assistant ? "IA.LTAIR : poser une question" : "IA.LTAIR : une idée, une demande";
  return (
    <Link
      prefetch={false}
      href={here ? cible : `${cible}?${new URLSearchParams({ depuis: path })}`}
      aria-current={here ? "page" : undefined}
      aria-label={dit}
      title={dit}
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
