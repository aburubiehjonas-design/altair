/** Les dates dites à la fin d'une question sur un registre HACCP. */
const MOIS = "(?:janvier|fevrier|mars|avril|mai|juin|juillet|aout|septembre|octobre|novembre|decembre)";
const JOURS = "(?:lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche)";
const CHIFFRES = "\\d{1,2}/\\d{1,2}(?:/(?:20)?\\d\\d)?";
const RANG = "(?:premier|1er|deuxieme|second|2e|2eme|troisieme|3e|3eme|quatrieme|4e|4eme|dernier)";

/**
 * « Du 24 décembre », « entre le 1er et le 10 décembre », « de janvier à mars », « du 3e trimestre » : une date en plusieurs mots.
 * Lue comme un nom, elle faisait répondre « aucun nettoyage n'est noté pour « 24 » » (C01-554).
 */
export const DATE_LONGUE = new RegExp(
  ` (?:(?:(?:du |entre (?:le )?)${CHIFFRES} (?:au|et(?: le)?) |du |le |de |d )${CHIFFRES}` +
    `|(?:du |entre (?:le )?)(?:${JOURS} )?\\d{1,2}(?:er)?(?: ${MOIS})?(?: 20\\d\\d)? (?:au|et(?: le)?|et au) (?:${JOURS} )?\\d{1,2}(?:er)? ${MOIS}(?: 20\\d\\d)?` +
    `|(?:du |le |de |d )?(?:${JOURS} )?\\d{1,2}(?:er)? ${MOIS}(?: 20\\d\\d)?` +
    `|(?:en |de |d |du mois de |du mois d |au mois de |au mois d )?${MOIS} 20\\d\\d|(?:en |de )20\\d\\d` +
    `|(?:de |du |d |a )?(?:noel|nouvel an)` +
    `|(?:de |d |entre )${MOIS}(?: 20\\d\\d)? (?:a|et) ${MOIS}(?: 20\\d\\d)?` +
    `|(?:du |le |au |de |sur le )?(?:${RANG} trimestre|trimestre (?:dernier|precedent|en cours)|ce trimestre)(?: 20\\d\\d)?)$`,
);

/** Une date d'un mot ou deux. */
const DATE_COURTE =
  / (?:de |du |d |sur )?(?:hier|avant hier|aujourd hui|ce matin|ce midi|ce soir|cette semaine|cette annee|(?:la )?semaine derniere|(?:le mois|mois|l annee) derniere?|(?<=de )l annee|(?<=du )mois|(?<=de )la semaine|(?:en )?20\d\d|depuis (?:hier|un mois|une semaine)|(?:en |au mois de |au mois d |depuis )?(?:janvier|fevrier|mars|avril|mai|juin|juillet|aout|septembre|octobre|novembre|decembre)(?: \d{4})?|(?:depuis )?(?:lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche)(?: dernier)?|ce mois(?: ci)?|en dernier|la derniere fois)$/;
/** N'importe quelle date à la fin de la question. */
export const DATE_FINALE = new RegExp(`${DATE_LONGUE.source}|${DATE_COURTE.source}`);
