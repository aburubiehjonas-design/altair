/** Les tournures qui parlent du froid : relevés, limites, appareils. */

const FROID_SUJET =
  /^(?:est ce qu(?:e)? )?(?:quels? |une? |mon |ma |mes |le |la |les )?(frigos?|refrigerateurs?|congelateurs?|chambres? (?:froides?|negatives?|positives?)) (.+)$/;

const FROID_QUAND =
  /(?:^| )(cette (?:nuit|semaine)|ce (?:matin|mois(?: ci)?|week end)|hier(?: soir| matin)?|aujourd hui|la semaine derniere|le mois dernier|en (?:janvier|fevrier|mars|avril|mai|juin|juillet|aout|septembre|octobre|novembre|decembre)|(?:lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche)(?: dernier)?)$/;

const FROID_PARLE =
  /(?<= |^)(?:froide?s?|frais|temperatures?|chaude?s?|chauffe\w*|rechauffe\w*|hors (?:norme|limite)s?)(?= |$)/;

/** Mots qui ne disent que « le froid a-t-il tenu ? » : un seul autre mot, et la question demande autre chose. */
const FROID_MOTS =
  /^(?:(?:froide?s?|frais|temperatures?|chaude?s?|re?chauffe\w*|hors|normes?|limites?|a|ont|est|sont|etait|etaient|ete|t|il|elle|ils|elles|bien|toujours|trop|assez|pas|reste\w*|tenu|tient|tiennent|garde\w*|monte\w*|au|en|la|leur|sa|de|bonne)(?: |$))+$/;

/** « La chambre froide est restée au froid cette semaine ? » : ses relevés, et non le bilan de tous les contrôles. */
export function relireFroid(texte: string): string | null {
  const lu = FROID_SUJET.exec(texte);
  if (!lu) return null;
  const quand = FROID_QUAND.exec(lu[2]!)?.[1] ?? "";
  const reste = quand ? lu[2]!.slice(0, -quand.length).trim() : lu[2]!;
  if (!FROID_PARLE.test(reste) || !FROID_MOTS.test(reste)) return null;
  // La nuit, c'est le relevé le plus récent qui parle.
  const dit = quand && quand !== "cette nuit" ? ` ${quand}` : "";
  return `${/^(?:frigo|refrig)/.test(lu[1]!) ? "temperatures des frigos" : `temperature ${lu[1]!.startsWith("cong") ? "du" : "de la"} ${lu[1]}`}${dit}`;
}
