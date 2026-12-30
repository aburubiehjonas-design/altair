import { Pager } from "@/components/ui/pager";
import { pageDemandee } from "@/lib/format/pagination";

/** Lignes d'un registre par page. Un mois d'une cuisine centrale fait des centaines de lignes d'un seul bloc (tour 247). */
const LIGNES_PAR_PAGE = 50;

/** Lignes de la page demandée (`?p=`) et de quoi afficher les liens « Précédent » et « Suivant ». */
export function pageDuRegistre<T>(lignes: readonly T[], p: string | string[] | undefined) {
  const { page, pages, debut } = pageDemandee(p, lignes.length, LIGNES_PAR_PAGE);
  return { page, pages, lignes: lignes.slice(debut, debut + LIGNES_PAR_PAGE) };
}

/** Liens de page d'un registre ; la page 1 garde une adresse propre. La carte visée porte `id="registre"`. */
export function PagesRegistre({
  chemin,
  etablissement,
  page,
  pages,
}: {
  chemin: string;
  etablissement: string;
  page: number;
  pages: number;
}) {
  return (
    <Pager
      className="mt-4"
      page={page}
      pages={pages}
      label="Pages de l'historique"
      href={(n) => `${chemin}?e=${etablissement}${n > 1 ? `&p=${n}` : ""}#registre`}
    />
  );
}
