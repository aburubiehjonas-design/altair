/** Recherche générale : familles, types et préparation commune à toutes les familles (voir `search.ts`). */
import { eq, sql, type SQLWrapper } from "drizzle-orm";
import { codeSerre, entrepriseCherchee, montantCherche } from "@/lib/search/numbers";
import { chiffresTelephone } from "@/lib/format/sans-accent";
import { type DB } from "@/lib/db/pool";
import { logged } from "@/lib/fallback";
import { avecLieu } from "@/lib/home/lieu";
import { distinguer } from "@/lib/search/homonymes";
import { listEstablishments } from "@/lib/services/account/structure";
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
  "securite",
  "postes",
  "avis",
  "groupes",
  "avoirs",
  "transferts",
  "charges",
  "communications",
  "receptions",
  "suivi",
  "inventaires",
  "recurrentes",
  "categories",
  "registre",
  "duerp",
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
  /** Ne répond qu'à un mot de la phrase tapée. */
  partial?: boolean;
  /** Vrai quand aucune fiche ne contient toute la phrase : celles-ci n'en contiennent qu'un mot (C08-252). */
  split?: boolean;
  /** Vrai quand le premier résultat porte exactement le titre tapé. */
  exact?: boolean;
  /** Vrai quand la période a été retirée pour trouver ces pages : une réponse à la phrase entière passe devant. */
  shortened?: boolean;
};

export const frDate = (iso: string) => iso.split("-").reverse().join("/");
/** Motif ILIKE sûr : %, _ et \ sont échappés. */
export const likePattern = (term: string) => `%${term.replace(/[%_\\]/g, (x) => `\\${x}`)}%`;

/** Résultat trouvé, avec son restaurant quand il en a un. */
export type FoundItem = SearchGroup["items"][number] & {
  est?: string | null;
  /** Ce qui distingue cette personne d'une autre du même nom : montré seulement si le nom revient. */
  repere?: string | null;
};

/**
 * Compte de plusieurs restaurants : chaque résultat dit de quel restaurant il vient et s'ouvre sur lui (C08-190). Avant,
 * la commande d'un restaurant s'ouvrait sous le nom d'un autre dans l'en-tête.
 */
export function placed({ est, ...item }: FoundItem, names: ReadonlyMap<string, string>): SearchGroup["items"][number] {
  const name = est && names.size > 1 ? names.get(est) : undefined;
  if (!name) return item;
  return { ...item, detail: [item.detail, name].filter(Boolean).join(" · "), href: avecLieu(item.href, est) };
}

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
  const names: Promise<ReadonlyMap<string, string>> =
    ests.length > 1
      ? listEstablishments(ctx, dbx).then(
          (rows) => new Map(rows.map(({ e }) => [e.id, e.name])),
          logged("recherche-restaurants", new Map<string, string>()),
        )
      : Promise.resolve(new Map());
  const chercher = (
    key: SearchFamily,
    run: (max: number) => Promise<Omit<SearchGroup, "items"> & { items: FoundItem[] }>,
  ) => {
    if (family && family !== key) return;
    tasks.push(
      run(limit + 1).then(async (g) => {
        const byId = await names;
        return {
          ...g,
          items: distinguer(g.items.slice(0, limit)).map((x) => placed(x, byId)),
          more: g.items.length > limit,
        };
      }),
    );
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
