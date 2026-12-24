import { and, or, sql, type SQL, type SQLWrapper } from "drizzle-orm";
import { motsCherches, sansAccent } from "@/lib/format/sans-accent";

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

/**
 * Même résultat que `contient`, pour une colonne de codes (numéros de ticket) sur une très grande table : retirer les accents de
 * chaque ligne prenait 1,4 s sur 1,1 million de ventes. Un code sans lettre accentuée (autant d'octets que de caractères) est
 * comparé directement ; les autres passent par `contient`.
 */
export const contientCode = (colonne: SQLWrapper, motif: string): SQL =>
  sql`(${colonne} ILIKE ${sansAccent(motif)} OR (octet_length(${colonne}) <> char_length(${colonne}) AND ${contient(colonne, motif)}))`;

/**
 * Chaque mot tapé est dans une des colonnes, dans n'importe quel ordre : « café grains » trouve « Café en grains », « Lou Marinier »
 * trouve la cliente dont le prénom et le nom sont dans deux colonnes.
 */
export const contientMots = (colonnes: readonly SQLWrapper[], tape: string): SQL | undefined =>
  and(
    ...motsCherches(tape).map((m) => {
      const motif = `%${m.replace(/[%_\\]/g, (x) => `\\${x}`)}%`;
      return or(...colonnes.map((c) => contient(c, motif)));
    }),
  );
