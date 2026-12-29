import { deuxSortesDeJours, partDeCesJours } from "@/lib/ialtair/sortes-de-jours";
import { jourNonSepare, joursPresents, serviceDemande } from "@/lib/ialtair/precision";

/**
 * Un service, certains jours seulement (IA.LTAIR) : « le vendredi soir en novembre », « le midi en semaine », « le
 * samedi midi contre le samedi soir ».
 */
export type NomDuService = "midi" | "soir";
export type ServicesDesJours = {
  services: readonly NomDuService[];
  jours: readonly { dit: string; rangs: readonly number[] }[];
  /** La question sans les jours ni le service : c'est là qu'est écrite la période. */
  reste: string;
};

const NOMS = "lundi mardi mercredi jeudi vendredi samedi dimanche".split(" ");
const UN_SERVICE = /(?<= |^)(?:(?:le |du |au |a |ce |les |des )?(?:midi|soir|dejeuner|diner|soiree)s?)(?= |$)/g;
const A_VENIR = /(?<= |^)(?:demain|prochaine?s?|prevu\w*|prevo\w*|prevision\w*|attendu\w*|reserv\w*)(?= |$)/;
const FACE_A_FACE = /(?<= |^)(?:contre|ou|vs|versus|face|rapport|compar\w*)(?= |$)/;

const DES_GENS = /(?<= |^)(?:couverts?|clients?|monde)(?= |$)/;
const COURTE = /(?<= |^)(?:hier|aujourd|semaine|week|veille|\d+)(?= |$)/;
const TOUS = "tous les jours";
/** Un jour à trouver parmi les sept, et non une date. */
const QUEL_JOUR =
  /^(?:quel (?:est (?:le |mon )?)?|c est quoi (?:le |mon )?|le |mon )?(?:(?:meilleur|pire) )?jour(?: de la semaine)?(?: (?:est |ou |j |je |on |a |ai |fais |fait |marche |c est ){0,4}(?:le |la )?(?:plus|moins|mieux|meilleur|pire)(?: .*)?)?$|^quel jour .*(?<= )(?:plus|moins|mieux|meilleur|pire)(?= |$)/;

/** « Je fais combien le midi du lundi au vendredi ? » : ces jours de chaque semaine, sauf si une seule est nommée. */
function plageDeJours(texte: string) {
  const m = new RegExp(`(?<= |^)du (${NOMS.join("|")}) au (${NOMS.join("|")})(?= |$)`).exec(texte);
  if (!m || /(?<= |^)(?:ai|a|ont|avons|derniere?|passee?|cette|semaine)(?= |$)/.test(texte)) return null;
  const [a, b] = [NOMS.indexOf(m[1]!), NOMS.indexOf(m[2]!)];
  return a < b ? { dit: `du ${m[1]} au ${m[2]}`, rangs: [0, 1, 2, 3, 4, 5, 6].filter((i) => i >= a && i <= b) } : null;
}

/** `longue` : la question écrit une période de plus d'une semaine, ces jours y reviennent donc plusieurs fois. */
export function servicesDesJours(texte: string, longue: boolean): ServicesDesJours | null {
  if (A_VENIR.test(texte) || partDeCesJours(texte) || /(?<= |^)apres midi(?= |$)/.test(texte)) return null;
  const un = serviceDemande(texte);
  const sans = texte.replace(UN_SERVICE, " ").replace(/ +/g, " ").trim();
  const lesDeux = !un && /(?<= |^)midis?(?= |$)/.test(texte) && /(?<= |^)soirs?(?= |$)/.test(texte);
  if (!un && !lesDeux) return null;
  const services = un ? [un] : (["midi", "soir"] as const);
  const sortes = deuxSortesDeJours(sans);
  if (sortes) return { services, jours: sortes.sortes, reste: sortes.reste };
  // « Le jeudi soir est-il meilleur que le mercredi soir ? » : les deux, et non le premier seul.
  const nommes = [...new Set(sans.match(new RegExp(`(?<= |^)(?:${NOMS.join("|")})(?=s? |s?$)`, "g")))];
  if (nommes.length > 1 && !plageDeJours(sans) && (longue || joursPresents(sans)))
    return { services, jours: nommes.map((n) => ({ dit: `le ${n}`, rangs: [NOMS.indexOf(n)] })), reste: sans };
  const habituels = joursPresents(sans) ?? plageDeJours(sans);
  if (habituels)
    return {
      services,
      jours: [{ ...habituels, dit: habituels.dit.replace(/^en semaine .*/, "du lundi au vendredi") }],
      reste: sans,
    };
  // « Plus de couverts le midi ou le soir ? » : chaque service, tous jours confondus. Un jour précis se lit ailleurs.
  if (lesDeux && DES_GENS.test(sans) && !jourNonSepare(sans) && !(COURTE.test(sans) && !longue))
    return { services, jours: [{ dit: TOUS, rangs: [0, 1, 2, 3, 4, 5, 6] }], reste: sans };
  // « Quel jour est le plus calme le midi ? » : les sept jours, pour ce service seulement.
  if (un && QUEL_JOUR.test(sans) && !jourNonSepare(sans) && !(COURTE.test(sans) && !longue))
    return { services, jours: NOMS.map((n, i) => ({ dit: `le ${n}`, rangs: [i] })), reste: sans };
  const nomme = longue || (lesDeux && FACE_A_FACE.test(texte)) ? jourNonSepare(sans) : null;
  if (!nomme) return null;
  const rang = NOMS.indexOf(nomme);
  return {
    services,
    jours: [rang < 0 ? { dit: "le week-end", rangs: [5, 6] } : { dit: `le ${nomme}`, rangs: [rang] }],
    reste: sans,
  };
}

/** « le vendredi soir », « le midi du lundi au vendredi ». */
export const ditDuService = (jours: string, service: NomDuService): string =>
  jours === TOUS
    ? `le ${service}`
    : new RegExp(`^le (?:${NOMS.join("|")})$`).test(jours)
      ? `${jours} ${service}`
      : `le ${service} ${jours}`;

/** « Combien de cafés en semaine ? », « le vin du vendredi soir en novembre » : un produit, ces jours ou ce service. */
export type JoursDuProduit = {
  service: NomDuService | null;
  jours: { dit: string; rangs: readonly number[] } | null;
};
/** « Plus de cafés le midi ou le soir ? », « plus de formules le mardi ou le jeudi ? » : un cas par service ou par jour. */
export function casDuProduit(texte: string, longue: boolean, sansPeriode: boolean): JoursDuProduit[] {
  if (A_VENIR.test(texte) || /(?<= |^)(?:quels?|quelles?|meilleure?s?|pires?|apres midi|matin)(?= |$)/.test(texte))
    return [];
  if (!longue && !sansPeriode && !joursPresents(texte)) return [];
  const sans = texte.replace(UN_SERVICE, " ").replace(/ +/g, " ").trim();
  const service = serviceDemande(texte);
  // « Plus de café le midi ? » : le midi se compare au soir.
  const compare = /(?<= |^)(?<!(?:le|la|les) )(?:plus|moins|mieux|autant)(?= |$)/.test(texte);
  const lesDeux = !service && /(?<= |^)midis?(?= |$)/.test(texte) && /(?<= |^)soirs?(?= |$)/.test(texte);
  const nommes = [...new Set(sans.match(new RegExp(`(?<= |^)(?:${NOMS.join("|")})(?=s? |s?$)`, "g")))];
  if (nommes.length > 1 && !plageDeJours(sans))
    return nommes.map((n) => ({ service, jours: { dit: `le ${n}`, rangs: [NOMS.indexOf(n)] } }));
  if (!lesDeux && !(service && compare)) return [];
  const jours = joursDuProduit(sans, longue)?.jours ?? null;
  return nommes.length && !jours ? [] : (["midi", "soir"] as const).map((x) => ({ service: x, jours }));
}
export function joursDuProduit(texte: string, longue: boolean): JoursDuProduit | null {
  if (A_VENIR.test(texte) || /(?<= |^)(?:quels?|quelles?|meilleure?s?|pires?|apres midi)(?= |$)/.test(texte))
    return null;
  const service = serviceDemande(texte);
  const sans = texte.replace(UN_SERVICE, " ").replace(/ +/g, " ").trim();
  if (
    deuxSortesDeJours(sans) ||
    new Set(sans.match(new RegExp(`(?<= |^)(?:${NOMS.join("|")})(?=s? |s?$)`, "g"))).size > 1
  )
    return null;
  const nomme = longue ? jourNonSepare(sans) : null;
  const rang = nomme ? NOMS.indexOf(nomme) : -1;
  const habituels =
    joursPresents(sans) ??
    plageDeJours(sans) ??
    (nomme ? (rang < 0 ? { dit: "le week-end", rangs: [5, 6] } : { dit: `le ${nomme}`, rangs: [rang] }) : null);
  const jours = habituels && { ...habituels, dit: habituels.dit.replace(/^en semaine .*/, "du lundi au vendredi") };
  // « Du vin samedi soir » : un seul soir, que la période dit déjà.
  return jours || (service && longue) ? { service, jours } : null;
}
