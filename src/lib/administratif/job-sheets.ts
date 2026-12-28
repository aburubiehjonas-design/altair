/**
 * Fiches de poste (Administratif, v0.801) : parties d'une fiche, modèles de la restauration à adapter, et rattachement d'une fiche
 * à l'intitulé du contrat. Les modèles sont des textes de travail d'ALTAIR, modifiables, ni officiels ni tirés de la convention.
 */
import { horsHcr, idccLabel, isValidIdcc } from "@/lib/structure/identifiers";

export const SHEET_SECTIONS = [
  { code: "avant", label: "Avant le service" },
  { code: "pendant", label: "Pendant le service" },
  { code: "apres", label: "Après le service" },
  { code: "vente", label: "Vente et relation client" },
  { code: "hygiene", label: "Hygiène et sécurité" },
  { code: "attendu", label: "Ce qu'on attend" },
] as const;
export type SectionCode = (typeof SHEET_SECTIONS)[number]["code"];
export type SheetSections = Partial<Record<SectionCode, string[]>>;

/** Kind des demandes de signature d'une fiche de poste (voir services/team/signatures.ts). */
export const JOB_SHEET_KIND = "fiche_poste";
export const JOB_SHEET_LABEL = "Fiche de poste";
/** Pied d'une fiche de poste : la convention réglée pour le restaurant (C07-107) ; pas renseignée, elle n'est pas supposée (C05-114). */
export const sheetFooter = (idcc: string | null | undefined) =>
  `${isValidIdcc(idcc) ? `Convention collective ${horsHcr(idcc) ? idccLabel(idcc) : "HCR (IDCC 1979)"}. ` : ""}Document remis au salarié : il complète le contrat de travail sans le modifier.`;

export interface SheetTemplate {
  code: string;
  title: string;
  team: string;
  /** Intitulés de contrat rattachés d'office (accents, casse et féminin ignorés). */
  positions: readonly string[];
  mission: string;
  sections: Record<SectionCode, readonly string[]>;
}

const HYGIENE_SALLE = [
  "Respecter les règles d'hygiène HACCP en salle",
  "Refuser l'alcool aux mineurs et aux personnes ivres",
  "Connaître les consignes en cas d'incendie",
] as const;
const HYGIENE_CUISINE = [
  "Se laver les mains et porter une tenue propre",
  "Noter les températures et les étiquettes dans ALTAIR",
  "Signaler tout produit douteux ou appareil en panne",
] as const;

export const SHEET_TEMPLATES: readonly SheetTemplate[] = [
  {
    code: "maitre_hotel",
    title: "Maître d'hôtel",
    team: "Salle",
    positions: ["Maître d'hôtel", "1er chef de rang"],
    mission:
      "Faire tourner la salle : accueillir, placer, conseiller et veiller à ce que chaque client reparte content. Encadre les chefs de rang et les serveurs, sous la responsabilité de la direction.",
    sections: {
      avant: [
        "Vérifier la mise en place et la propreté",
        "Lire les réservations et le plan de salle",
        "Faire le brief : plat du jour, ruptures, objectif",
      ],
      pendant: [
        "Accueillir et placer les clients",
        "Prendre les commandes, conseiller les vins",
        "Demander les allergies à chaque table",
        "Suivre le rythme avec la cuisine",
      ],
      apres: [
        "Contrôler les encaissements",
        "Organiser la remise en état et la mise en place suivante",
        "Transmettre les remarques des clients",
      ],
      vente: ["Appliquer les étapes de vente", "Régler les réclamations avec calme", "Former les nouveaux serveurs"],
      hygiene: HYGIENE_SALLE,
      attendu: [
        "Présentation soignée et ponctualité",
        "Anglais de service",
        "Aisance avec la caisse et les réservations",
      ],
    },
  },
  {
    code: "chef_rang",
    title: "Chef de rang",
    team: "Salle",
    positions: ["Chef de rang"],
    mission:
      "Prendre en charge un rang de tables, de l'accueil à l'addition, et guider les commis et les serveurs qui y travaillent.",
    sections: {
      avant: [
        "Dresser et vérifier son rang",
        "Connaître la carte, le plat du jour et les ruptures",
        "Écouter le brief",
      ],
      pendant: [
        "Accueillir et installer les clients de son rang",
        "Prendre les commandes et demander les allergies",
        "Annoncer et servir les plats",
        "Débarrasser et redresser les tables",
      ],
      apres: ["Encaisser et vérifier ses tables", "Nettoyer et remettre son rang en place", "Signaler ce qui manque"],
      vente: ["Appliquer les étapes de vente", "Conseiller un vin ou une boisson", "Proposer dessert et café"],
      hygiene: HYGIENE_SALLE,
      attendu: ["Présentation soignée et ponctualité", "Mémoire et sens de l'organisation", "Esprit d'équipe"],
    },
  },
  {
    code: "serveur",
    title: "Serveur",
    team: "Salle",
    positions: ["Serveur", "Commis de salle", "Runner"],
    mission: "Accueillir, servir et accompagner les clients pendant tout leur repas.",
    sections: {
      avant: ["Préparer les tables et son poste", "Écouter le brief du jour", "Vérifier les cartes et les condiments"],
      pendant: [
        "Accueillir les clients dès leur arrivée",
        "Demander les allergies avant d'envoyer la commande",
        "Servir les plats et les boissons",
        "Vérifier que tout se passe bien à table",
      ],
      apres: ["Débarrasser, ranger et nettoyer son poste", "Faire le point avec le responsable"],
      vente: ["Appliquer les étapes de vente", "Proposer boisson, plat et dessert", "Remercier et raccompagner"],
      hygiene: HYGIENE_SALLE,
      attendu: ["Sourire et politesse", "Présentation soignée et ponctualité", "Esprit d'équipe"],
    },
  },
  {
    code: "accueil",
    title: "Hôtesse d'accueil",
    team: "Accueil",
    positions: ["Hôtesse d'accueil", "Hôte d'accueil", "Responsable hôtesse"],
    mission: "Recevoir les clients, gérer les réservations et les attentes, et donner la première bonne impression.",
    sections: {
      avant: ["Lire les réservations et préparer le plan de salle", "Vérifier l'entrée, les cartes et le vestiaire"],
      pendant: [
        "Accueillir et placer les clients",
        "Répondre au téléphone et noter les réservations",
        "Annoncer un temps d'attente honnête",
      ],
      apres: ["Confirmer les réservations du lendemain", "Ranger l'accueil"],
      vente: ["Présenter la carte et le plat du jour", "Remercier et inviter à revenir"],
      hygiene: HYGIENE_SALLE,
      attendu: ["Présentation soignée et ponctualité", "Calme dans l'affluence", "Anglais d'accueil"],
    },
  },
  {
    code: "barman",
    title: "Barman",
    team: "Bar",
    positions: ["Barman", "1er barman", "Chef barman"],
    mission: "Tenir le bar : préparer les boissons, servir au comptoir et veiller au stock.",
    sections: {
      avant: ["Préparer le bar : glace, fruits, verres", "Vérifier les fûts, les frigos et les ruptures"],
      pendant: [
        "Préparer les boissons de la salle et du comptoir",
        "Respecter les recettes et les doses",
        "Garder le comptoir propre",
      ],
      apres: ["Nettoyer la machine à café, la tireuse et le plan de travail", "Compter le stock et noter les manques"],
      vente: ["Conseiller un cocktail, un vin ou une boisson sans alcool", "Fidéliser les habitués"],
      hygiene: HYGIENE_SALLE,
      attendu: ["Rapidité et précision", "Connaissance des boissons", "Ponctualité"],
    },
  },
  {
    code: "manager",
    title: "Manager",
    team: "Direction",
    positions: [
      "Manager",
      "Assistant manager",
      "Manager junior",
      "Manager de restaurant",
      "Directeur adjoint",
      "Directeur de salle",
      "Directeur de restaurant",
    ],
    mission: "Organiser le service, encadrer l'équipe et suivre les résultats du restaurant avec la direction.",
    sections: {
      avant: [
        "Vérifier le planning et les absences du jour",
        "Faire le brief de l'équipe",
        "Contrôler la salle, le bar et la caisse",
      ],
      pendant: [
        "Piloter le service et aider là où il faut",
        "Répondre aux clients et régler les réclamations",
        "Tenir l'objectif du jour",
      ],
      apres: [
        "Clôturer la caisse et vérifier les écarts",
        "Faire le point avec la cuisine et la salle",
        "Préparer le lendemain",
      ],
      vente: ["Faire appliquer les étapes de vente", "Suivre les avis clients", "Former et faire progresser l'équipe"],
      hygiene: [
        "Vérifier les relevés HACCP du jour",
        "Faire respecter les règles sur l'alcool",
        "Connaître et faire appliquer les consignes incendie",
      ],
      attendu: ["Exemplarité et écoute", "Sens de l'organisation", "Aisance avec les chiffres"],
    },
  },
  {
    code: "chef_cuisine",
    title: "Chef de cuisine",
    team: "Cuisine",
    positions: ["Chef de cuisine", "Chef adjoint"],
    mission:
      "Diriger la cuisine : carte, qualité, équipe, commandes et hygiène, dans le respect du coût matière fixé avec la direction.",
    sections: {
      avant: ["Contrôler les livraisons et la mise en place", "Donner le plat du jour et les ruptures à la salle"],
      pendant: [
        "Annoncer les bons et tenir le rythme",
        "Vérifier chaque assiette avant l'envoi",
        "Tenir compte des allergies annoncées",
      ],
      apres: ["Vérifier le nettoyage et le rangement", "Passer les commandes et suivre le stock"],
      vente: ["Tenir les fiches techniques et les portions", "Proposer les nouveaux plats", "Limiter les pertes"],
      hygiene: [
        "Faire respecter le plan de maîtrise sanitaire",
        "Vérifier les relevés de température et les étiquettes",
        "Former l'équipe aux règles d'hygiène",
      ],
      attendu: ["Autorité calme et pédagogie", "Rigueur sur les coûts", "Ponctualité"],
    },
  },
  {
    code: "sous_chef",
    title: "Sous-chef",
    team: "Cuisine",
    positions: ["Sous-chef", "Sous-chef junior", "Second de cuisine"],
    mission: "Seconder le chef de cuisine et le remplacer pendant ses absences.",
    sections: {
      avant: ["Vérifier la mise en place de chaque poste", "Contrôler les produits et les dates"],
      pendant: [
        "Tenir un poste et aider les autres",
        "Remplacer le chef au passe",
        "Tenir compte des allergies annoncées",
      ],
      apres: ["Contrôler le nettoyage", "Préparer la mise en place et les commandes du lendemain"],
      vente: ["Respecter les fiches techniques et les portions", "Limiter les pertes"],
      hygiene: HYGIENE_CUISINE,
      attendu: ["Fiabilité et organisation", "Sens de la transmission", "Ponctualité"],
    },
  },
  {
    code: "chef_partie",
    title: "Chef de partie",
    team: "Cuisine",
    positions: ["Chef de partie", "Demi-chef de partie", "Cuisinier"],
    mission: "Tenir un poste de la cuisine, de la mise en place à l'envoi.",
    sections: {
      avant: ["Faire la mise en place de son poste", "Vérifier les quantités, les dates et le matériel"],
      pendant: [
        "Cuire et dresser selon les fiches techniques",
        "Annoncer les ruptures",
        "Tenir compte des allergies annoncées",
      ],
      apres: ["Filmer, étiqueter et ranger", "Nettoyer son poste et son matériel"],
      vente: ["Respecter les portions", "Limiter les pertes"],
      hygiene: HYGIENE_CUISINE,
      attendu: ["Rigueur et régularité", "Rapidité pendant le service", "Ponctualité"],
    },
  },
  {
    code: "commis",
    title: "Commis de cuisine",
    team: "Cuisine",
    positions: ["Commis de cuisine", "Commis de cuisine diplômé", "Employé polyvalent"],
    mission: "Aider la cuisine : préparations, mise en place et nettoyage, en apprenant le métier.",
    sections: {
      avant: ["Laver, éplucher et tailler", "Ranger les livraisons, les plus anciennes devant"],
      pendant: ["Aider le chef de partie", "Dresser les entrées et les desserts", "Réapprovisionner les postes"],
      apres: ["Nettoyer les plans de travail et les sols", "Sortir les poubelles et trier"],
      vente: ["Respecter les recettes et les portions"],
      hygiene: HYGIENE_CUISINE,
      attendu: ["Envie d'apprendre", "Propreté", "Ponctualité"],
    },
  },
  {
    code: "plongeur",
    title: "Plongeur",
    team: "Plonge",
    positions: ["Plongeur", "Aide de cuisine"],
    mission: "Garder la vaisselle, les ustensiles et la plonge propres pour que le service ne s'arrête jamais.",
    sections: {
      avant: ["Préparer la machine et les produits", "Vérifier le stock de vaisselle propre"],
      pendant: ["Laver et ranger la vaisselle et la batterie", "Garder la plonge et le sol propres"],
      apres: ["Vidanger et nettoyer la machine", "Nettoyer les sols et sortir les poubelles"],
      vente: [],
      hygiene: [
        "Séparer le propre et le sale",
        "Porter les gants et des chaussures antidérapantes",
        "Ne jamais mélanger les produits d'entretien",
      ],
      attendu: ["Sérieux et endurance", "Esprit d'équipe", "Ponctualité"],
    },
  },
];
export const templateByCode = (code: string) => SHEET_TEMPLATES.find((t) => t.code === code) ?? null;

const FEMININE: Record<string, string> = {
  serveuse: "serveur",
  barmaid: "barman",
  cheffe: "chef",
  cuisiniere: "cuisinier",
  directrice: "directeur",
  adjointe: "adjoint",
  assistante: "assistant",
  employee: "employe",
  polyvalente: "polyvalent",
  plongeuse: "plongeur",
  commise: "commis",
  diplomee: "diplome",
  maitresse: "maitre",
  patissiere: "patissier",
  boulangere: "boulanger",
  caissiere: "caissier",
  sommeliere: "sommelier",
  gerante: "gerant",
  apprentie: "apprenti",
  vendeuse: "vendeur",
  livreuse: "livreur",
  runneuse: "runner",
  hote: "hotesse",
  premiere: "1er",
  premier: "1er",
  "1ere": "1er",
  seconde: "second",
};
/** Clé d'un texte court : accents, casse et ponctuation ignorés, mots de métier au masculin. */
export const textKey = (label: string) =>
  label
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean)
    .map((w) => FEMININE[w] ?? w)
    .join(" ");

/** Mots de liaison : « Commis cuisine » et « Commis de cuisine » sont le même poste. */
const LINKS = new Set(["de", "du", "des", "d", "la", "le", "l", "en"]);
/**
 * Clé d'un intitulé de poste : « Serveuse », « serveur » et « SERVEUR » désignent la même fiche. Les contrats et la paie écrivent
 * aussi « Serveur(se) », « Serveur H/F » ou « Serveur / Serveuse » : ces salariés restaient sans fiche (C05-160).
 */
export const positionKey = (label: string) => {
  const plain = label
    // Lettre capturée plutôt que regard en arrière, que Safari 15 ne lit pas : le formulaire des fiches ne s’ouvrait plus (CA05-09).
    // Terminaison entre parenthèses ou après un point médian : « Serveur(se) », « Employé·e », « Chef(fe) ».
    .replace(/(\p{L})\s?\((?:e|se|ve|ne|fe|ère|ere|rice|trice|euse|s|es)\)/giu, "$1")
    .replace(/(\p{L})[·•](?:e|se|ve|ne|fe|ère|ere|rice|trice|euse)(?!\p{L})/giu, "$1")
    .replace(/(^|[^\p{L}])[hfm] ?\/ ?[hfm](?!\p{L})/giu, "$1 ");
  const words = textKey(plain).split(" ");
  // « Serveur / Serveuse » : le second dit la même chose que le premier.
  const kept = words.filter((w, i) => !LINKS.has(w) && w !== words[i - 1]);
  return kept.join(" ") || textKey(label);
};

/** Type de contrat ou horaire écrit après le poste : « Chef de rang CDI », « Serveur extra », « Commis (temps partiel) ». */
const TERMS = /(?:^| )(?:cdi|cdd|extras?|saisonnier|temps (?:plein|partiel|complet)|\d{2} ?h(?:eures)?)(?= |$)/g;

/**
 * Fiche qui couvre un intitulé de contrat : d'abord un intitulé rattaché, puis le titre de la fiche, et enfin le poste sans son
 * type de contrat. Une fiche « Serveur extra » écrite par le restaurant reste donc la première (C05-172).
 */
export function sheetFor<S extends { title: string; positions: readonly string[] }>(
  position: string | null | undefined,
  sheets: readonly S[],
): S | null {
  const k = position ? positionKey(position) : "";
  if (!k) return null;
  const by = (key: string) =>
    sheets.find((s) => s.positions.some((p) => positionKey(p) === key)) ??
    sheets.find((s) => positionKey(s.title) === key) ??
    null;
  const bare = k.replace(TERMS, "").trim();
  return by(k) ?? (bare && bare !== k ? by(bare) : null);
}
export const templateFor = (position: string) => sheetFor(position, SHEET_TEMPLATES);

/** Texte d'une zone de saisie → lignes (une par ligne, tirets et puces retirés). */
export const linesOf = (raw: string) =>
  raw
    .split(/\r?\n/)
    .map((l) =>
      l
        .replace(/^\s*[-•*]\s*/, "")
        .replace(/\s+/g, " ")
        .trim(),
    )
    .filter(Boolean);
