/**
 * Un registre HACCP relu sur des dates ou pour un seul nom : « les nettoyages de la hotte en novembre », « les étiquettes de
 * tiramisu », « les contrôles d'huile du mois dernier » (tour 144, C01-541 à C01-544). Sans cela, le mois ou le nom était ignoré et la
 * réponse donnait l'état du jour, ou les ventes.
 */
import { DATE_FINALE } from "@/lib/ialtair/registres-dates";

export type Passe =
  | { quoi: "nettoyages" | "etiquettes" | "ecarts" | "refroidissements"; nom: string }
  | { quoi: "decongelations"; nom: string | null }
  | { quoi: "huiles" | "nuisibles"; nom: null };

const DE = "(?:de la |de l |du |des |de |d )";
const LISTE = "(?:(?:combien (?:de|d)|quel(?:le)?s?|les|mes|nos|l|le|la|liste des) )?";
const NETTOYAGES = new RegExp(`^${LISTE}(?:nettoyages|nettoyage|lavages?|desinfections?) ${DE}(.+)$`);
const ETIQUETTES = new RegExp(`^${LISTE}etiquettes ${DE}(.+)$`);
const REFROIDISSEMENTS = new RegExp(`^${LISTE}refroidissements? ${DE}(.+)$`);
const DECONGELATIONS = new RegExp(`^${LISTE}decongelations?(?: ${DE}(.+))?$`);
const DECONGELES =
  /^(?:qu est ce qu(?: on|e l on)? a (?:mis a )?decongele(?:r)?|on a decongele quoi|(?:les |quels )produits? (?:mis a )?decongele(?:r|s))$/;
const HUILES =
  /^(?:(?:combien de|quels|les|mes) )?(?:controles?|mesures?|tests?) (?:de l |d |des |de la |de )(?:huiles?|fritures?|friteuses?)$|^(?:combien de fois )?(?:on a|a t on) (?:controle|teste|mesure) (?:l )?(?:huile|friteuse)(?: combien de fois)?$|^(?:l )?huile a ete (?:controlee|testee|mesuree)$/;
const FRITURE = /^(?:(?:les|mes) )?(?:huiles|huile de friture|huile)$/;
const NUISIBLES =
  /^(?:(?:combien de|quels|les) )?(?:passages?|visites?) (?:(?:du|de|des|contre|les|la|le|l|societe|anti) )*(?:nuisibles?|deratis\w*|desinsectis\w*)$|^(?:est ce que )?(?:le |la )?(?:deratis\w*|desinsectis\w*) est (?:passee?|venue?)$/;
const ECARTS = new RegExp(
  `^${LISTE}ecarts? (?:notes? )?(?:sur (?:le |la |l )?|${DE})((?:frigo|congelateur|chambre|vitrine|armoire|cave|friteuse|cellule)(?: [a-z0-9]+)*)$`,
);

/** Ces mots disent un genre d'étiquette, un moment ou un lieu : ils ne nomment ni un produit ni un poste. */
const PAS_UN_NOM =
  /(?<= |^)(?:prix|tarifs?|dlc|ddm|allergenes?|tables?|vins?|vetements?|tenues?|decongelations?|ouvertures?|produits?|plats?|temoins?|tracabilite|lots?|livraisons?|receptions?|fournisseurs?|cuisines?|salles?|restaurants?|jours?|journees?|semaines?|mois|annees?|demain|matin|midi|soir|nuit|service|faits?|faites?|imprimee?s?|haccp|hygiene|mains?|vitres?|equipes?|societes?|prestataires?|cellules?|panne|rapides?|en cours|retard|colis|consigne|non|pas|imprimer|cartons?|clients?|clientes?|fiches?|pris|dure|mis|rate|qui|comment|pourquoi|est|sont|avant|apres|depuis)(?= |$)/;

/** Ce qui est relu, ou `null` : la question suit alors son chemin habituel. */
export function registrePasse(texte: string): Passe | null {
  const sujet = texte.replace(DATE_FINALE, "");
  const date = sujet !== texte;
  const nommer = (re: RegExp) => {
    const nom = re.exec(sujet)?.[1]?.trim();
    return nom && !PAS_UN_NOM.test(nom) ? nom : null;
  };
  // Au singulier et sans date, « le nettoyage de la hotte » demande si c'est fait.
  const poste = date || /(?<= |^)(?:nettoyages|lavages|desinfections)(?= )/.test(sujet) ? nommer(NETTOYAGES) : null;
  if (poste) return { quoi: "nettoyages", nom: poste };
  const produit = nommer(ETIQUETTES);
  if (produit) return { quoi: "etiquettes", nom: produit };
  const refroidi = nommer(REFROIDISSEMENTS);
  if (refroidi) return { quoi: "refroidissements", nom: refroidi };
  const ecarts = ECARTS.exec(sujet)?.[1];
  if (ecarts) return { quoi: "ecarts", nom: ecarts };
  const decongele = nommer(DECONGELATIONS);
  if (decongele) return { quoi: "decongelations", nom: decongele };
  if (!date) return null;
  if (DECONGELES.test(sujet) || (DECONGELATIONS.test(sujet) && !DECONGELATIONS.exec(sujet)?.[1]))
    return { quoi: "decongelations", nom: null };
  if (HUILES.test(sujet) || FRITURE.test(sujet)) return { quoi: "huiles", nom: null };
  if (NUISIBLES.test(sujet)) return { quoi: "nuisibles", nom: null };
  return null;
}

const TOUT: Record<Passe["quoi"], string> = {
  nettoyages: "les nettoyages",
  etiquettes: "les etiquettes",
  refroidissements: "les refroidissements",
  ecarts: "les ecarts",
  decongelations: "les decongelations",
  huiles: "les controles d huile",
  nuisibles: "les passages nuisibles",
};

/** « Et les ventes ? » change de sujet : ce n'est pas un nom à chercher dans le registre. */
const AUTRE_SUJET =
  /(?<= |^)(?:ventes?|ca|chiffre|marges?|pertes?|stocks?|factures?|commandes?|salaries?|heures?|avis|meteo|planning|reservations?|charges?|temperatures?|releves?|ecarts?|huiles?|nuisibles?|nettoyages?|etiquettes?|refroidissements?|decongelations?|analyses?|rappels?|frigos)(?= |$)/;

/** « Et en octobre ? », « et de saumon ? » après un registre relu : la même lecture, à une autre date ou pour un autre nom. */
export function suiteDuPasse(texte: string, avant: string): string | null {
  const lu = registrePasse(avant);
  if (!lu) return null;
  const mots = ` ${texte.replace(/^(?:et |puis |alors )+/, "")}`;
  const date = DATE_FINALE.exec(mots)?.[0];
  const avantDate = DATE_FINALE.exec(avant)?.[0] ?? "";
  if (date === mots) return `${TOUT[lu.quoi]}${lu.nom ? ` de la ${lu.nom}` : ""}${date}`;
  const nom = lu.nom
    ? /^et (?:(?:pour|de|du|d|des|la|le|l|les|celles?|ceux|sur) )*([a-z]{3,}(?: [a-z]+){0,3})$/.exec(texte)?.[1]
    : null;
  const suite = nom && !AUTRE_SUJET.test(nom) ? `${TOUT[lu.quoi]} de la ${nom}${avantDate}` : null;
  return suite && registrePasse(suite) ? suite : null;
}
