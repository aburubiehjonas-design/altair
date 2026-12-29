import Link from "next/link";
import { trouveMots } from "@/lib/format/sans-accent";

/** En dessous, la liste se lit d'un coup d'œil : le champ prendrait de la place pour rien. */
const LONGUE = 12;

/** Lien d'une ligne vers la journée : dans une longue équipe, elle s'ouvre sur cette personne et non sur le haut de la liste. */
export const suiteNom = (nom: string, total: number) =>
  total > LONGUE ? `&q=${encodeURIComponent(nom.slice(0, 60))}` : "";

/** Nom cherché, lu dans l'adresse de la page. */
export const nomCherche = (v: string | string[] | undefined) => (typeof v === "string" ? v.trim().slice(0, 60) : "");

/** Même recherche pour les listes qui portent le nom sur la ligne (RH). */
export const parNomSimple = <T extends { name: string }>(rows: readonly T[], q: string): T[] =>
  rows.filter((r) => !q || trouveMots(r.name, q));

/** Lignes des salariés dont le nom correspond ; toutes sans recherche. */
export const parNom = <T extends { employee: { name: string } }>(rows: T[], q: string): T[] =>
  q ? rows.filter((r) => trouveMots(r.employee.name, q)) : rows;

/**
 * « Chercher un salarié » au-dessus des listes de la pointeuse (tour 16) : avec 145 salariés, la semaine faisait trente
 * écrans de téléphone à faire défiler pour retrouver une personne. Seul l'Émargement avait ce champ.
 */
export function StaffSearch({
  action,
  keep,
  q,
  total,
  found,
  ancre = "",
}: {
  action: string;
  /** « #liste » : la page se rouvre sur la liste quand elle est loin sous le haut (C02-312). */
  ancre?: string;
  /** Réglages de la page à garder (établissement, jour ou mois). */
  keep: Record<string, string>;
  q: string;
  total: number;
  found: number;
}) {
  if (!q && total <= LONGUE) return null;
  return (
    <form method="get" action={`${action}${ancre}`} role="search" className="flex flex-wrap items-center gap-2">
      {Object.entries(keep).map(([name, value]) => (
        <input key={name} type="hidden" name={name} value={value} />
      ))}
      <input
        key={q}
        type="search"
        name="q"
        defaultValue={q}
        maxLength={60}
        placeholder="Chercher un salarié"
        aria-label="Chercher un salarié"
        className="h-10 min-w-0 flex-1 rounded-btn border border-border bg-field px-3 text-sm text-fg shadow-xs pointer-coarse:h-12 sm:w-56 sm:flex-none"
      />
      <button
        type="submit"
        className="h-10 rounded-btn border border-border bg-surface px-4 text-sm font-semibold text-fg shadow-xs hover:border-border-strong hover:bg-surface-2 pointer-coarse:h-12"
      >
        Chercher
      </button>
      {q && (
        <p className="w-full text-sm text-muted sm:w-auto" role="status">
          {found ? `${found} sur ${total}` : `Aucune ligne pour « ${q} »`} ·{" "}
          <Link
            href={`${action}?${new URLSearchParams(keep)}${ancre}`}
            className="inline-flex items-center font-medium text-accent hover:underline pointer-coarse:min-h-11"
          >
            Effacer la recherche
          </Link>
        </p>
      )}
    </form>
  );
}
