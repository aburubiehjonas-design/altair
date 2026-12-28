import { and, or, sql, type SQL, type SQLWrapper } from "drizzle-orm";
import { finDeMot, motSingulier, motsCherches, motsTapes, sansAccent } from "@/lib/format/sans-accent";

/**
 * Recherche « contient » sans tenir compte des accents ni des majuscules : « creme » trouve « Crème brûlée », « l'huile »
 * trouve « L’huile », « boeuf » trouve « Bœuf » (audit du 23/12/2026). Se met à la place de `ilike(colonne, motif)`, avec le même
 * motif échappé. Pas d'extension PostgreSQL à installer : `translate` suffit pour les lettres du français et de ses voisins.
 */
const AVEC =
  "ÀÁÂÃÄÅàáâãäåÇçÈÉÊËèéêëÌÍÎÏìíîïÑñÒÓÔÕÖòóôõöÙÚÛÜùúûüÝŸýÿŒÆ’‘ŁłĐđØøİıŞşȘșĞğĄąĆćĘęŃńŚśŹźŻżŠšŽžČčŘřĚěŮůȚțŢţĂăĀāŐőŰűŇň";
const SANS =
  "aaaaaaaaaaaacceeeeeeeeiiiiiiiinnoooooooooouuuuuuuuyyyyœæ''llddooiissssggaacceennsszzzzsszzccrreeuuttttaaaaoouunn";

/**
 * Accent rangé à part de sa lettre (fichier préparé sur un Mac) et lettres vietnamiennes : « Hélène » ou « Nguyễn » n'étaient
 * jamais trouvés (C08-243). Décomposer coûte plus cher que `translate` : seules les lignes concernées y passent.
 */
const RARES = "[\\u0300-\\u036f\\u01a0-\\u01b0\\u1e00-\\u1eff]";
const entieres = (colonne: SQLWrapper): SQL =>
  sql`case when ${colonne} ~ ${RARES} then regexp_replace(normalize(${colonne}, NFD), '[\\u0300-\\u036f]', '', 'g') else ${colonne} end`;
const simple = (colonne: SQLWrapper): SQL =>
  sql`replace(replace(replace(lower(translate(${entieres(colonne)}, ${AVEC}, ${SANS})), 'œ', 'oe'), 'æ', 'ae'), 'ß', 'ss')`;
const echappe = (m: string) => m.replace(/[%_\\]/g, (x) => `\\${x}`);

/**
 * Un texte sans lettre accentuée (autant d'octets que de caractères) n'a rien à retirer : le mettre en minuscules suffit. Sur
 * 100 000 opérations de banque, `translate` ligne par ligne prenait près de deux secondes (tour 14 de l'accueil).
 */
const compare = (colonne: SQLWrapper): SQL =>
  sql`case when octet_length(${colonne}) = char_length(${colonne}) then lower(${colonne}) else ${simple(colonne)} end`;
export const contient = (colonne: SQLWrapper, motif: string): SQL =>
  sql`(${compare(colonne)} LIKE ${sansAccent(motif)})`;

/**
 * Ordre des résultats : le nom exact, puis ceux qui commencent par ce qui est tapé, puis ceux où un mot commence ainsi, puis le
 * reste. Sans lui, « sel » montrait six noms comme « Bretzel » ou « Carrousel » avant « Sel fin ».
 */
export const pertinence = (colonne: SQLWrapper, tape: string): SQL => {
  const debut = sansAccent(motsCherches(tape).join(" "));
  return sql`case when ${simple(colonne)} in (${sansAccent(tape.trim())}, ${debut}) then 0
    when ${simple(colonne)} like ${`${echappe(debut)}%`} then 1
    when ' ' || translate(${simple(colonne)}, '''-(', '   ') like ${`% ${echappe(debut)}%`} then 2 else 3 end`;
};

/**
 * Même résultat que `contient`, pour une colonne de codes (numéros de ticket) sur une très grande table : retirer les accents de
 * chaque ligne prenait 1,4 s sur 1,1 million de ventes. Un code sans lettre accentuée (autant d'octets que de caractères) est
 * comparé directement ; les autres passent par `contient`.
 */
export const contientCode = (colonne: SQLWrapper, motif: string): SQL =>
  sql`(${colonne} ILIKE ${sansAccent(motif)} OR (octet_length(${colonne}) <> char_length(${colonne}) AND ${contient(colonne, motif)}))`;

const debutDeMot = (colonne: SQLWrapper, mot: string): SQL =>
  sql`' ' || translate(${simple(colonne)}, '''-(/.,_', '       ') LIKE ${`% ${sansAccent(mot)}%`}`;

/**
 * Chaque mot tapé est dans une des colonnes, dans n'importe quel ordre : « café grains » trouve « Café en grains », « Lou Marinier »
 * trouve la cliente dont le prénom et le nom sont dans deux colonnes. Un pluriel est un mot fini : « poires » trouve « Poire
 * Williams », pas « Poireau ».
 */
export const contientMots = (colonnes: readonly SQLWrapper[], tape: string): SQL | undefined =>
  and(
    ...motsTapes(tape).map((entier) => {
      const m = motSingulier(entier);
      const motif = `%${echappe(m)}%`;
      // Deux ou trois lettres : au début d'un mot seulement, « sel » trouvait « Lave-vaisselle » (contre-audit CA08-02).
      const court = /^\p{L}{2,3}$/u.test(m);
      // Le singulier d'abord, comparaison rapide : la fin du mot n'est regardée que sur les lignes qui le contiennent.
      const fini = (c: SQLWrapper) => (m === entier ? undefined : sql`${compare(c)} ~ ${finDeMot(entier)}`);
      return or(...colonnes.map((c) => and(contient(c, motif), court ? debutDeMot(c, m) : fini(c))));
    }),
  );

/** Le texte tapé tel quel, ou tous ses mots dans n'importe quel ordre : « prlv edf » trouve « PRLV SEPA EDF » (C11-163). */
export const phraseOuMots = (colonne: SQLWrapper, tape: string): SQL =>
  or(contient(colonne, `%${echappe(tape)}%`), contientMots([colonne], tape))!;

/**
 * Ordre alphabétique d'une liste rangée par la base : accents et majuscules ignorés, nombres comptés (« Frigo 2 » avant
 * « Frigo 10 »). La base de production range octet par octet : « Épicerie » passait après « Zoé » (C11-164). Une liste déjà lue
 * en entier se range avec `rangerParNom`.
 */
export const ordreNom = (colonne: SQLWrapper): SQL =>
  sql`regexp_replace(regexp_replace(${simple(colonne)}, '([0-9]+)', '00000000\\1', 'g'), '[0-9]*([0-9]{9})', '\\1', 'g')`;
