/**
 * Deux sortes de jours comparées sur une même période (IA.LTAIR) : « la semaine contre le week-end en novembre »,
 * « le samedi contre le dimanche en novembre ». Ce n'est pas une comparaison de deux périodes.
 */
const ici = (motif: string) => new RegExp(`(?<= |^)(?:${motif})(?= |$)`);

export type SorteDeJours = { nom: string; dit: string; rangs: readonly number[] };
/** Deux sortes de jours, ou plus : « le lundi, le mardi et le mercredi en novembre ». */
export type SortesDeJours = { reste: string; sortes: readonly SorteDeJours[] };

const LA_SEMAINE =
  "(?:en|la|pendant la|les jours de) semaine(?! (?:derniere|prochaine|passee|precedente|d avant|du|\\d))";
const LE_WEEK_END = "week ends?(?! (?:dernier|prochain|passe|precedent|d avant|du|\\d|de (?:paques|pentecote|noel)))";
const FACE_A = "(?:contre|ou|et|vs|versus|face|que|qu|par rapport|compare|comparee?s?)";
const SEMAINE_ET_WEEK_END = ici(
  `${LA_SEMAINE} (?:\\w+ ){0,3}${FACE_A} (?:\\w+ ){0,3}${LE_WEEK_END}|(?<!ce )${LE_WEEK_END} (?:\\w+ ){0,3}${FACE_A} (?:\\w+ ){0,3}${LA_SEMAINE}`,
);
const SEMAINE: SorteDeJours = { nom: "La semaine", dit: "du lundi au vendredi", rangs: [0, 1, 2, 3, 4] };
const WEEK_END: SorteDeJours = { nom: "Le week-end", dit: "le week-end", rangs: [5, 6] };

const NOMS = "lundi mardi mercredi jeudi vendredi samedi dimanche".split(" ");
const J = `(?:${NOMS.join("|")})s?(?! (?:dernier|prochain|passe|precedent|d avant|de (?:paques|pentecote)|\\d|1er))`;
/** Une période de plusieurs semaines : sans elle, « samedi contre dimanche » parle des deux derniers. */
const LONGUE = ici(
  "janvier|fevrier|mars|avril|mai|juin|juillet|aout|septembre|octobre|novembre|decembre|(?:ce|le|du) mois|cette annee|l annee|l an dernier|20\\d\\d|\\w+ mois|trimestre|semestre|semaines|hiver|printemps|ete|automne",
);
const DEUX_JOURS = ici(`${J} (?:\\w+ ){0,5}${FACE_A} (?:\\w+ ){0,3}${J}`);
/** « Le samedi contre le dimanche », sans période : une habitude, donc les dernières semaines. */
const HABITUDE = ici(
  `(?:le|les) ${J} (?:\\w+ ){0,3}(?:contre|ou|vs|versus|face|par rapport) (?:a |au |aux )?(?:le |les )?${J}|compare\\w* (?:\\w+ ){0,3}(?:le|les) ${J} (?:et|avec|a|au) (?:le |les )?${J}`,
);

function deuxJoursNommes(texte: string): SortesDeJours | null {
  if (!DEUX_JOURS.test(texte) || !(LONGUE.test(texte) || HABITUDE.test(texte))) return null;
  const dits = [...new Set(texte.match(new RegExp(`(?<= |^)(?:${NOMS.join("|")})(?=s? |s?$)`, "g")))];
  // « Du lundi au mercredi » est une plage, et « depuis lundi » un départ.
  if (
    dits.length < 2 ||
    ici(`depuis|week ends?|(?:du|de) (?:${NOMS.join("|")}) (?:au|a) (?:${NOMS.join("|")})`).test(texte)
  )
    return null;
  const sorte = (nom: string): SorteDeJours => ({ nom: `Le ${nom}`, dit: `le ${nom}`, rangs: [NOMS.indexOf(nom)] });
  return {
    reste: texte
      .replace(new RegExp(`(?<= |^)(?:(?:le|les|du|des|au|aux|en) )?${J}(?= |$)`, "g"), " ")
      .replace(/ +/g, " ")
      .trim(),
    sortes: dits.map(sorte),
  };
}

/** « Quelle part du CA font le vendredi et le samedi ? » : leur poids ensemble, et non lequel des deux gagne. */
export const partDeCesJours = (texte: string): boolean =>
  ici("part|pourcentage|proportion|pour ?cent|represente\\w*|pese(?:nt)?").test(texte);

/** Les deux sortes de jours comparées, et ce qui reste de la question : c'est là qu'est écrite la période. */
export function deuxSortesDeJours(ecrit: string): SortesDeJours | null {
  // « Week-end ou semaine ? » : sans « en » ni « le », ce sont les mêmes jours.
  const texte = ecrit
    .replace(/(?<= |^)(week ends?) (ou|contre|vs) (?:la )?semaine(?= |$)/, "$1 $2 en semaine")
    .replace(
      /(?<!(?:cette|la|une|derniere|par|\w+eme) )(?<= |^)semaine (ou|contre|vs) (?:le )?week end/,
      "en semaine $1 le week end",
    );
  if (!SEMAINE_ET_WEEK_END.test(texte)) return deuxJoursNommes(texte);
  return {
    reste: texte
      .replace(ici(LA_SEMAINE), " ")
      .replace(ici(`(?:(?:le|les|du|des|au|aux|en) )?${LE_WEEK_END}`), " ")
      .replace(/ +/g, " ")
      .trim(),
    sortes: [SEMAINE, WEEK_END],
  };
}
