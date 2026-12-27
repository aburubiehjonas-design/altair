/**
 * « Si je ferme une semaine en août, je perds combien ? » (audit 360°, CA15-78). Une seule lecture : le verbe ou le nom,
 * plus un coût, une durée ou une date. La durée, les jours de la semaine et le service écrits sont rendus. Règle pure.
 */
import { ici } from "./bornes";
import { enChiffres } from "./nombres";

export type Fermeture = {
  genre: "fermer";
  /** La durée écrite, en jours. */
  jours?: number;
  /** Une durée sans nombre : « quelques jours ». */
  flou?: true;
  /** « Les lundis de janvier » : lundi = 0. */
  semaine?: number[];
  /** « Le 31 décembre au soir ». */
  service?: "midi" | "soir";
  /** « Le 31 », sans mois : le 31 à venir, puisqu'on ne ferme pas dans le passé. */
  quantieme?: number;
  /** « La terrasse », « le bar » : une partie du restaurant, dont ALTAIR ne connaît pas les ventes. */
  partie?: string;
};

const SEMAINE = ["lundi", "mardi", "mercredi", "jeudi", "vendredi", "samedi", "dimanche"];
const JOUR = SEMAINE.join("|");
const FETES = "toussaint|ascension|pentecote|assomption|armistice";
const MOIS = "janvier|fevrier|mars|avril|mai|juin|juillet|aout|septembre|octobre|novembre|decembre";

/** Ce que l'on dit quand on ferme ; « on est fermé » et « on a fermé » parlent d'autre chose. */
const VERBE =
  "(?<!(?:est|es|suis|sommes|etait|sera|a|ai|avait|deja) )ferme|ferm(?:er|ais|ait|ons)|en fermant|fermeture|baiss(?:e|er|ons|ait) le rideau|n ouvr(?:e|ons|ais|ait) pas";
const FERME = new RegExp(`(?<= |^)(?:${VERBE})(?= |$)`);
const SI = ici("si (?:je |on |nous )?(?:\\w+ )?(?:ferm(?:e|er|ais|ait|ons)|fermeture|n ouvr(?:e|ons|ais|ait) pas)");
const COUT =
  "coute\\w*|perds?|perdre|perdrai\\w*|perdu\\w*|pertes?|manqu\\w*|interet|rentable|vaut le coup|impact|cout|consequences?";
const PERTE = ici(COUT);
const DUREE = ici("(?:pendant )?(une?|\\d{1,3}) (jours?|semaines?|mois)( et demie?)?");
/** « Quelques jours », « plusieurs semaines » : une durée sans nombre, à dire plutôt qu'à deviner. */
const FLOU = ici("(?:quelques|plusieurs|des) (?:jours|semaines)");
const DATE = ici(
  `\\d{1,2}(?:er)? (?:au \\d{1,2}|${MOIS})|(?:a|pour) (?:noel|paques)|ce (?:soir|midi)|demain|(?:${JOUR}|week end|semaine|mois) prochaine?|${FETES}`,
);
/** Un sujet voisin : la caisse à fermer, une porte, les droits des salariés, ou la date d'une fermeture déjà notée. */
const AUTRE_OBJET = ici(
  "caisses?|comptes?|portes?|frigos?|chambres?|congelateurs?|vitrines?|robinets?|gaz|tablettes?|sessions?|boites?|bocal|mal",
);
const AUTRE_QUESTION = ici(
  "comment|prevenir|dois|doit|doivent|obligat\\w*|oblige\\w*|pay\\w*|salaries?|equipe|conges?|poser|quand|pourquoi|qui|quelle heure|quels? jours?|combien de jours|droits?|legal\\w*|ouvert\\w*|prevision|prevues?|notees?|declarer|par semaine",
);
const PARTIE =
  /(?<= )(?:ferm\w*|fermeture) (?:(?:la|le|l|un|une|du|de la|de l|d un|d une|mon|ma) )(terrasse|bar|etage|cuisine|salle|mezzanine|cave|comptoir|jardin|rooftop|patio|veranda|cour|rez de chaussee|salon)(?= |$)/;
const EN_JOURS = { j: 1, s: 7, m: 30 } as const;
/** « Une semaine et demie » : arrondie au jour entier. */
const ET_DEMI = { j: 1, s: 4, m: 15 } as const;

/** « Si je ferme le lundi » parle de tous les lundis : sans mois, le jour type de la semaine y répond déjà. */
const CHAQUE = new RegExp(`(?<= |^)(?:(?:le |les |tous les )(?:${JOUR})s?|(?:${JOUR})s)(?= |$)(?! (?:\\d|prochain))`);
const JOURS_NOMMES = new RegExp(`(?<= |^)(?:(?:et |ou )?(?:tous )?(?:le |les )?(${JOUR})s?)(?= |$)(?! \\d)`, "g");
const SUR_DES_MOIS = ici(
  `(?:en |de |d |du mois de |au mois de |tout )(?:${MOIS})|cet (?:ete|hiver|automne)|sur (?:cette|la meme) periode`,
);
const SERVICE = /(?<= |^)(?:(?:le |les |au |a |ce |du |tous les )?(midi|soir)s?)(?= |$)/;

const QUANTIEME = new RegExp(`(?<= |^)le (\\d{1,2})(?:er)?(?= |$)(?! (?:${MOIS}|au \\d|et (?:le )?\\d|\\d))`);

/** « Une huitaine en février » : 8 jours, l'unité est sous-entendue. */
const lisible = (texte: string) =>
  enChiffres(texte.replace(/-/g, " ").replace(/(?<= |^)une (huitaine|quinzaine)(?= |$)(?! de )/, "une $1 de jours"));

export function fermetureDemandee(dit: string): Fermeture | null {
  const texte = lisible(dit);
  // « Si je ferme le 14 juillet, je dois payer mes salariés ? » : la règle des jours fériés, et non les ventes perdues.
  if (
    ici(
      "feries?|14 juillet|15 aout|8 mai|11 novembre|1er novembre|1er janvier|25 decembre|noel|toussaint|ascension",
    ).test(texte) &&
    ici(
      "(?:dois|doit|faut|obligee?|devoir) (?:de )?(?:les |quand meme )?(?:payer|paye)|(?:je |on )(?:paie|paye) (?:quand meme )?(?:mes|les|mon|l|le) ?(?:serveu\\w+|salariee?s?|equipe|personnel|employee?s?|cuisini\\w+)",
    ).test(texte)
  )
    return null;
  // « L'équipe est payée si je ferme en août ? » : la règle des salaires (C15-1507).
  if (
    ici(
      "(?:equipe|salariee?s?|employee?s?|personnel|serveu\\w+|cuisini\\w+) (?:est|sont|sera|seront) (?:\\w+ )?payee?s?",
    ).test(texte)
  )
    return null;
  if (!FERME.test(texte) || AUTRE_OBJET.test(texte) || ici("heures?|\\d{1,2} ?h").test(texte)) return null;
  const duree = DUREE.exec(texte);
  const signale = SI.test(texte) || PERTE.test(texte) || / combien$/.test(texte);
  if (!signale && !((duree || DATE.test(texte)) && !AUTRE_QUESTION.test(texte))) return null;
  if (!SI.test(texte) && ici("comment|prevenir|quels? jours?|combien de jours").test(texte)) return null;
  const partie = PARTIE.exec(` ${texte}`)?.[1];
  if (partie) return { genre: "fermer", partie };
  const nomme = SERVICE.exec(texte)?.[1] as "midi" | "soir" | undefined;
  const deux = /midi/.test(texte) && /soir/.test(texte);
  if (CHAQUE.test(texte)) {
    if (!SUR_DES_MOIS.test(texte) || nomme) return null;
    return { genre: "fermer", semaine: [...texte.matchAll(JOURS_NOMMES)].map((m) => SEMAINE.indexOf(m[1]!)) };
  }
  const service = nomme && !deux ? { service: nomme } : {};
  const [, n, unite, demi] = duree ?? [];
  const u = (unite?.[0] ?? "j") as keyof typeof EN_JOURS;
  const jours = n ? (/^une?$/.test(n) ? 1 : Number(n)) * EN_JOURS[u] + (demi ? ET_DEMI[u] : 0) : 0;
  if (jours > 0 && jours <= 366) return { genre: "fermer", jours, ...service };
  const le = Number(QUANTIEME.exec(texte)?.[1]);
  if (le >= 1 && le <= 31) return { genre: "fermer", quantieme: le, ...service };
  return { genre: "fermer", ...(n || FLOU.test(texte) ? { flou: true } : {}), ...service };
}

/** La question sans la fermeture : ce qui reste peut dire une période. */
export const sansFermeture = (texte: string, c: Pick<Fermeture, "semaine" | "service">): string => {
  const t = lisible(texte)
    .replace(SI, " ")
    .replace(FERME, " ")
    .replace(DUREE, " ")
    .replace(FLOU, " ")
    .replace(new RegExp(`(?<= |^)(?:${COUT})(?= |$)`, "g"), " ");
  const u = c.semaine ? t.replace(JOURS_NOMMES, " ").replace(ici("sur (?:cette|la meme) periode"), " ") : t;
  return c.service && !ici("ce (?:soir|midi)").test(u) ? u.replace(SERVICE, " ") : u;
};

/** « Et le lundi ? », « et deux semaines ? » : la même fermeture, avec ce seul changement. */
export function suiteDeFermeture(texte: string, c: Fermeture): Fermeture | null {
  const mots = lisible(texte).replace(/^et (?:si je ferme |pour |pendant |avec )?/, "");
  const nommes = [...mots.matchAll(JOURS_NOMMES)].map((m) => SEMAINE.indexOf(m[1]!));
  if (c.semaine && nommes.length && !mots.replace(JOURS_NOMMES, "").trim()) return { genre: "fermer", semaine: nommes };
  const autre = /^(?:(?:le|au|ce) )?(midi|soir)$/.exec(mots)?.[1] as "midi" | "soir" | undefined;
  if (autre && !c.semaine) return { ...c, service: autre };
  const duree = DUREE.exec(mots)?.[0];
  return duree && duree === mots && !c.semaine && !c.quantieme ? fermetureDemandee(`fermer ${mots}`) : null;
}

export const phraseDeFermeture = (c: Fermeture): string =>
  `si je ferme${c.partie ? ` la ${c.partie}` : ""}${c.jours ? ` ${c.jours} jours` : ""}${c.semaine ? ` les ${c.semaine.map((j) => `${SEMAINE[j]}s`).join(" et les ")} sur la meme periode` : ""}${c.quantieme ? ` le ${c.quantieme}` : ""}${c.service ? ` le ${c.service}` : ""}`;
