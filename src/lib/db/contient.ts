import { sql, type SQL, type SQLWrapper } from "drizzle-orm";
import { sansAccent } from "@/lib/format/sans-accent";

/**
 * Recherche « contient » sans tenir compte des accents ni des majuscules : « creme » trouve « Crème brûlée », « l'huile »
 * trouve « L’huile », « boeuf » trouve « Bœuf » (audit du 23/12/2026). Se met à la place de `ilike(colonne, motif)`, avec le même
 * motif échappé. Pas d'extension PostgreSQL à installer : `translate` suffit pour les lettres du français et de ses voisins.
 */
const AVEC =
  "ÀÁÂÃÄÅàáâãäåÇçÈÉÊËèéêëÌÍÎÏìíîïÑñÒÓÔÕÖòóôõöÙÚÛÜùúûüÝŸýÿŒÆ’‘ŁłĐđØøİıŞşȘșĞğĄąĆćĘęŃńŚśŹźŻżŠšŽžČčŘřĚěŮůȚțŢţĂăĀāŐőŰűŇň";
const SANS =
  "aaaaaaaaaaaacceeeeeeeeiiiiiiiinnoooooooooouuuuuuuuyyyyœæ''llddooiissssggaacceennsszzzzsszzccrreeuuttttaaaaoouunn";

export const contient = (colonne: SQLWrapper, motif: string): SQL =>
  sql`replace(replace(replace(lower(translate(${colonne}, ${AVEC}, ${SANS})), 'œ', 'oe'), 'æ', 'ae'), 'ß', 'ss') LIKE ${sansAccent(motif)}`;
