/**
 * Questions posées depuis l'appli HACCP sur un registre précis (tour 132) : écarts ouverts, produits entamés à jeter,
 * refroidissements, livraisons refusées, nettoyage du jour, relevés d'une date. Un mot de plus (« bancaire », « comment »)
 * laisse la question aux règles et aux autres sujets.
 */
export type Registre = "ecarts" | "entames" | "refroidissements" | "refusees" | "nettoyage" | "releves";

const mot = (re: string) => new RegExp(`(?<= |^)(?:${re})(?= |$)`);

/** Une liste, un nombre ou un état demandé, et non un conseil. */
const DEMANDE = mot(
  "quels?|quelles?|combien|liste\\w*|montre\\w*|donne\\w*|affiche\\w*|voir|y a t il|il y a|a t on|on a|avons|ai je|j ai|reste\\w*|est|sont|les|mes|nos|des|le",
);
const CONSEIL = mot(
  "comment|pourquoi|que faire|quoi faire|c est quoi|qu est ce qu(?: une?)?|definition|dois|doit|faut|puis je|peut on|peut|ai je le droit|obligatoires?|combien de temps|quelle duree|quelle temperature|norme|regles?|si|quand|qui|fournisseur (?:qui|le plus)",
);

const REGISTRES: readonly { id: Registre; dit: RegExp; sauf?: RegExp }[] = [
  {
    id: "ecarts",
    dit: mot(
      "actions? correctives?|non conformites?|ecarts? (?:\\w+ ){0,3}(?:ouverte?s?|en cours|en attente|a (?:traiter|cloturer|clore|regler|corriger|valider)|(?:pas|non) (?:\\w+ )?(?:clos|clotures?|traites?|regles?|corriges?))|ecarts? (?:\\w+ ){0,2}(?:haccp|d hygiene|hygiene)|(?:haccp|hygiene) (?:\\w+ ){0,2}ecarts?",
    ),
    sauf: mot(
      "caisses?|prix|stocks?|inventaires?|factures?|ventes?|banque|budgets?|livraisons?|receptions?|fournisseurs?",
    ),
  },
  {
    id: "entames",
    dit: mot(
      "(?:produits?|preparations?|plats?|etiquettes?|dlc|entames?|entamee?s?|ouverts?) (?:\\w+ ){0,4}(?:perime\\w*|perim\\w*|expir\\w*|a jeter|depassee?s?)|(?:dlc|dates? limites?) (?:\\w+ ){0,3}(?:depassee?s?|aujourd hui|demain|du jour)|(?:produits?|preparations?) (?:\\w+ ){0,2}(?:entamee?s?|ouverte?s?)",
    ),
    sauf: mot(
      "assurances?|contrats?|permis|cartes?|clients?|servir|vendre|manger|utiliser|jette|j ai|congeler|garder|amendes?|risques?",
    ),
  },
  {
    id: "refroidissements",
    dit: mot("refroidissements?"),
    sauf: mot("cellules?|panne|temperatures?|cycles?|methodes?|duree|minutes?|heures?"),
  },
  {
    id: "refusees",
    dit: mot(
      "(?:livraisons?|receptions?|marchandises?|produits?|colis) (?:\\w+ ){0,3}(?:refusee?s?|refuses?|non conformes?|pas conformes?)|(?:refus|refuse) (?:\\w+ ){0,2}(?:livraisons?|receptions?|marchandises?)",
    ),
    sauf: mot("avoirs?|factures?|litiges?|payer|clients?"),
  },
  {
    id: "nettoyage",
    dit: mot(
      "nettoyages? (?:\\w+ ){0,4}(?:faite?s?|finie?s?|terminee?s?|a jour|a faire|en retard|restants?|restent|oublies?|manquants?)|(?:fait|fini|termine) (?:\\w+ ){0,2}nettoyages?|reste\\w* (?:\\w+ ){0,3}nettoyages?|nettoyages? (?:du jour|d aujourd hui|de ce soir)|reste\\w* (?:\\w+ ){0,2}(?:quoi )?(?:a )?nettoyer",
    ),
    sauf: mot("dernier|derniere|depuis|quand|hier|semaine|mois|hottes?|tenues?|tapis|vitres?|prix|coute|societe"),
  },
  {
    id: "releves",
    dit: mot(
      "releves? (?:de |des |du )?(?:temperatures? )?(?:de |d |du |cette |ce |la )*(?:hier|avant hier|semaine\\w*|mois|lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche|\\d+)",
    ),
    sauf: mot(
      "banques?|bancaires?|comptes?|caisses?|heures?|pointages?|compteurs?|eau|gaz|electricite|frigos?|chambres?|congelateurs?|vitrines?|bacs?|manqu\\w*|oubli\\w*|faire|faits?|pas",
    ),
  },
];

/** Le registre demandé, ou `null` : la question suit alors son chemin habituel. */
export const registreDemande = (texte: string): Registre | null =>
  DEMANDE.test(texte) && !CONSEIL.test(texte)
    ? (REGISTRES.find((r) => r.dit.test(texte) && !r.sauf?.test(texte))?.id ?? null)
    : null;
