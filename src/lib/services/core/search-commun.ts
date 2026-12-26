/** Recherche générale : familles, types et préparation commune à toutes les familles (voir `search.ts`). */
import { eq, sql, type SQLWrapper } from "drizzle-orm";
import { codeSerre, entrepriseCherchee, montantCherche } from "@/lib/search/numbers";
import { chiffresTelephone } from "@/lib/format/sans-accent";
import { type DB } from "@/lib/db/pool";
import { hasPermission, type AccessContext } from "@/lib/auth/permissions";
import { resolveEstablishmentScope } from "@/lib/services/core/scope";

export const SEARCH_LIMIT = 6;
/** Résultats affichés quand une seule famille est demandée (« Voir tous »). */
export const SEARCH_FAMILY_LIMIT = 100;
const SEARCH_FAMILIES = [
  "clients",
  "equipe",
  "fournisseurs",
  "produits",
  "fiches",
  "restaurants",
  "reservations",
  "devis",
  "commercial",
  "documents",
  "tickets",
  "factures",
  "commandes",
  "haccp",
  "pennylane",
  "operations",
  "annuaire",
  "pannes",
  "postes",
  "avis",
  "groupes",
] as const;
export type SearchFamily = (typeof SEARCH_FAMILIES)[number];
/** Famille lue dans l'adresse ; une valeur inconnue revient à la recherche complète. */
export const searchFamily = (v: unknown): SearchFamily | null => SEARCH_FAMILIES.find((f) => f === v) ?? null;
export type SearchGroup = {
  key: string;
  label: string;
  items: { id: string; title: string; detail: string; href: string }[];
  /** Vrai quand la famille a plus de résultats que ceux affichés. */
  more?: boolean;
  /** Vrai quand les résultats ne font que ressembler au mot tapé (faute de frappe, milieu d'un mot). */
  weak?: boolean;
  /** Vrai quand la recherche ne fait que commencer un mot courant de la page, ou en contient un. */
  loose?: boolean;
  /** Vrai quand le premier résultat porte exactement le titre tapé. */
  exact?: boolean;
  /** Vrai quand la période a été retirée pour trouver ces pages : une réponse à la phrase entière passe devant. */
  shortened?: boolean;
};

export const frDate = (iso: string) => iso.split("-").reverse().join("/");
/** Motif ILIKE sûr : %, _ et \ sont échappés. */
export const likePattern = (term: string) => `%${term.replace(/[%_\\]/g, (x) => `\\${x}`)}%`;

/** Ce que chaque famille utilise : droits, restaurants visibles, saisie lue comme numéro, montant ou téléphone. */
export async function preparerRecherche(
  ctx: AccessContext,
  q: string,
  today: string,
  dbx: DB,
  family: SearchFamily | null,
) {
  const like = likePattern(q);
  const can = (p: Parameters<typeof hasPermission>[1]) => hasPermission(ctx, p);
  const org = ctx.organizationId;
  const ests = await resolveEstablishmentScope(ctx, "all", dbx);
  const estIn = (col: Parameters<typeof eq>[0] & { name: string }) =>
    ests.length
      ? sql`${col} in (${sql.join(
          ests.map((id) => sql`${id}::uuid`),
          sql`, `,
        )})`
      : sql`false`;
  const telephone = chiffresTelephone(q);
  // SIRET entier, ou SIREN : le début des SIRET de la même entreprise.
  const siret = entrepriseCherchee(q);
  const code = codeSerre(q);
  /** Le même numéro de pièce, écrit avec d'autres séparateurs. */
  const memeCode = (col: SQLWrapper) =>
    code ? sql`regexp_replace(lower(${col}), '[^a-z0-9]', '', 'g') LIKE ${`%${code}%`}` : undefined;
  const montant = montantCherche(q);
  const limit = family ? SEARCH_FAMILY_LIMIT : SEARCH_LIMIT;
  const tasks: Promise<SearchGroup | null>[] = [];
  /** Un résultat de plus que ce qui est affiché : c'est ainsi qu'on sait qu'il y en a d'autres. */
  const chercher = (key: SearchFamily, run: (max: number) => Promise<SearchGroup>) => {
    if (!family || family === key)
      tasks.push(run(limit + 1).then((g) => ({ ...g, items: g.items.slice(0, limit), more: g.items.length > limit })));
  };

  return {
    ctx,
    today,
    dbx,
    family,
    q,
    like,
    can,
    org,
    ests,
    estIn,
    telephone,
    siret,
    memeCode,
    montant,
    tasks,
    chercher,
  };
}
export type Recherche = Awaited<ReturnType<typeof preparerRecherche>>;
