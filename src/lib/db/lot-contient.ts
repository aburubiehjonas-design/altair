import { sql, type SQL, type SQLWrapper } from "drizzle-orm";
import { contient } from "@/lib/db/contient";
import { lotPattern } from "@/lib/haccp/lot-number";

const motif = (q: string) => `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;

/**
 * Recherche d'un n° de lot dans une colonne : « L-4512 », « Lot 4512 » et « L 4512 » sont le même lot, une ponctuation de trop
 * le rendait introuvable le jour d'un rappel (C01-218, C01-219). Un nom de produit se cherche comme avec `contient`.
 */
export function lotContient(colonne: SQLWrapper, tape: string): SQL {
  const pattern = lotPattern(tape);
  const texte = contient(colonne, motif(tape));
  return pattern ? sql`(${texte} OR regexp_replace(upper(${colonne}), '[^0-9A-Z]', '', 'g') ~ ${pattern})` : texte;
}

/**
 * Même recherche dans un texte libre qui cite ses lots « lot L-4512 » (historique repris d'un autre logiciel, C01-227) : chaque
 * lot cité est comparé, jusqu'à la parenthèse ou au point médian qui le suit.
 */
export function lotCite(texte: SQLWrapper, tape: string): SQL | undefined {
  const pattern = lotPattern(tape);
  return pattern
    ? sql`EXISTS (SELECT 1 FROM regexp_matches(${texte}, '\\mlot ([^()·]+)', 'gi') AS m(g)
        WHERE regexp_replace(upper(m.g[1]), '[^0-9A-Z]', '', 'g') ~ ${pattern})`
    : undefined;
}
