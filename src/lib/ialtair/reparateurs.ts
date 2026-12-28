/**
 * Questions sur les dépanneurs et leurs devis (audit 360°, chantier 06, tour 94, C06-243 à C06-248) : ce que demande la phrase,
 * et les deux conseils qui ne dépendent d'aucune donnée. Règles pures, texte déjà normalisé.
 */
import type { TradeCode } from "@/lib/administratif/directory";
import { companyKey } from "@/lib/administratif/directory";
import { mots, type RegleDite } from "./regles-dites";

export type DemandeReparateur = "numero" | "venu" | "paye";
const PAYE = mots(
  "(?:combien|montant|total) (?:\\w+ ){0,5}(?:payee?s?|payer|depensee?s?|coutee?s?|facturee?s?|versee?s?|pris|regle|coute)",
);
const VENU = mots(
  "(?:quand|date|jour) (?:\\w+ ){0,5}(?:venue?s?|passee?s?|intervenue?s?|visite|passage|intervention)|derniere? (?:visite|passage|intervention|venue)",
);
const NUMERO = mots("numeros?|telephones?|tel|coordonnees|joindre|contacter|appeler|appelle");
/** Un virement, un colis ou une date à venir : une autre réponse s'en charge. */
const AILLEURS = mots("livr\\w*|commande\\w*|colis|salaires?|virements?|iban|siret|tva|demain|prochaine?|revien\\w*");

/** « Quand est venu… », « combien on a payé… », « le numéro de… » ; le nom de la société est cherché ensuite. */
export function demandeReparateur(t: string): DemandeReparateur | null {
  if (AILLEURS.test(t)) return null;
  if (PAYE.test(t)) return "paye";
  if (VENU.test(t)) return "venu";
  return NUMERO.test(t) ? "numero" : null;
}

/** Sociétés dont le nom entier est écrit dans la question, la plus précise d'abord. */
export function societesNommees(t: string, noms: readonly string[]): string[] {
  const vues = new Map<string, string>();
  for (const nom of noms) {
    const cle = companyKey(nom);
    if (cle.length > 2 && !vues.has(cle) && ` ${t} `.includes(` ${cle} `)) vues.set(cle, nom);
  }
  // « Froid » ne passe pas devant « Froid Fictif ».
  return [...vues].filter(([a]) => ![...vues.keys()].some((b) => b !== a && b.includes(a))).map(([, nom]) => nom);
}

const METIERS: readonly (readonly [RegExp, TradeCode])[] = [
  [mots("frigoristes?|climaticiens?"), "froid"],
  [mots("plombiers?"), "plomberie"],
  [mots("electriciens?"), "electricite"],
  [mots("serruriers?|vitriers?"), "serrurerie"],
  [mots("ramoneurs?|hottistes?"), "hotte"],
  [mots("deratiseurs?"), "nuisibles"],
];
const LEQUEL = mots(
  "qui est|quel est|c est qui|(?:il (?:me|nous) faut|(?:je|on|nous) (?:cherche|cherchons)|besoin d) (?:un|une)|(?:numero|telephone|tel|coordonnees|nom|contact) (?:de |du |d )|(?:j ai|on a|ai je|a t on) (?:un|une)",
);
/** « Quel est mon frigoriste ? » : le métier cherché dans l'annuaire. */
export function metierDemande(t: string): { code: TradeCode; dit: string } | null {
  if (!LEQUEL.test(t) || mots("prix|tarifs?|combien|salaire|facture\\w*|devis|role|c est quoi").test(t)) return null;
  const trouve = METIERS.find(([motif]) => motif.test(t));
  return trouve
    ? {
        code: trouve[1],
        dit: trouve[0]
          .exec(t)![0]
          .replace(/^electr/, "électr")
          .replace(/^deratis/, "dératis"),
      }
    : null;
}

/** « Liste des prestataires », sans rien à payer ni à acheter. */
export const prestatairesDemandes = (t: string) =>
  mots(
    "(?:liste|quels sont|qui sont|montre moi|voir|ou sont) (?:\\w+ ){0,2}(?:prestataires|depanneurs|reparateurs)|(?:mes|nos) (?:prestataires|depanneurs|reparateurs)",
  ).test(t) && !mots("pay\\w*|cout\\w*|cher\\w*|combien|factur\\w*|devis|livr\\w*|note\\w*|ajout\\w*|comment").test(t);

/** « Quand la hotte a été dégraissée ? », « la hotte est à jour ? » ; le nettoyage du jour reste dans l'hygiène. */
export const hotteNettoyee = (t: string) =>
  mots("hottes?").test(t) &&
  mots(
    "(?:quand|derniere?|qui a|a ete|est elle|ont ete) (?:\\w+ ){0,6}(?:degraiss\\w*|ramon\\w*|nettoy\\w*)|(?:degraiss\\w*|ramon\\w*|nettoy\\w*) (?:\\w+ ){0,4}(?:quand|derniere)|hottes? (?:\\w+ ){0,3}a jour",
  ).test(t) &&
  !mots(
    "hier|aujourd hui|ce (?:matin|midi|soir)|doit|dois|faut|comment|prochaine?|filtres?|cuisine|cout\\w*|combien",
  ).test(t);

/** « Quand passe le dépanneur ? » a déjà sa réponse avec les pannes ; ici, le passage ou le rendez-vous lui-même. */
const A_VENIR = mots(
  "passages? (?:\\w+ ){0,3}(?:prevue?s?|attendue?s?)|(?:rendez vous|rdv) (?:\\w+ ){0,3}(?:reparateurs?|depanneurs?|techniciens?|frigoristes?|plombiers?|electriciens?)",
);
const FAITES = mots(
  "interventions?|(?:reparateurs?|depanneurs?|techniciens?) (?:\\w+ ){0,2}venue?s?|qui est venu (?:\\w+ ){0,2}reparer|qui (?:nous |m )?(?:a|avait) (?:deja )?(?:repare|depanne|revise|entretenu)e?s?|(?:qu est ce qui|qu a t on|on a) (?:\\w+ ){0,2}reparee?s?",
);
/** Un geste à faire, un prix ou un autre passage : une autre réponse s'en charge. */
const PAS_UN_PASSAGE = mots(
  "comment|combien|cout\\w*|prix|factur\\w*|devis|livr\\w*|fournisseurs?|clients?|reservations?|nuisibles?|deratis\\w*|medecin\\w*|laboratoires?|export\\w*|annul\\w*|ajout\\w*|supprim\\w*|note\\w*|pas|plus|jamais|obligatoires?",
);
/** « Le technicien passe quand ? » (à venir) ou « quelles interventions cette semaine ? » (faites). */
export function passagesDemandes(t: string): "a_venir" | "faits" | null {
  if (PAS_UN_PASSAGE.test(t)) return null;
  if (A_VENIR.test(t)) return "a_venir";
  return FAITES.test(t) ? "faits" : null;
}

/** Devis refusés, pannes sans devis, factures attendues après une réparation. */
export function suiviDevis(t: string): "refuses" | "sans_devis" | "sans_facture" | null {
  if (mots("clients?|groupes?|traiteurs?|assurances?|comment").test(t)) return null;
  if (mots("quels? devis (?:\\w+ ){0,3}refusee?s?|devis refuses?").test(t)) return "refuses";
  if (mots("pannes? (?:\\w+ ){0,3}(?:sans|pas (?:de|encore de|recu de)) devis").test(t)) return "sans_devis";
  // « Quelles réparations n'ont pas de facture ? » donnait les factures à payer (C06-256).
  return mots(
    "factures? (?:de |du |des |d un |d une )?(?:reparations?|depannages?|reparateurs?|depanneurs?) (?:\\w+ ){0,3}(?:pas (?:encore )?recues?|attendues?|manquent|manquantes?)|(?:attends?|attendons|manque) (?:\\w+ ){0,3}factures? (?:de |du |des |d un |d une )?(?:reparations?|depannages?|reparateurs?|depanneurs?)|factures? (?:de |du |des )?(?:reparations?|depannages?|reparateurs?|depanneurs?) (?:\\w+ ){0,3}(?:attend\\w*|manque\\w*)|(?:reparations?|depannages?) (?:\\w+ ){0,3}(?:sans|pas (?:encore )?(?:de|la|leur)) factures?|reparations? engagees?",
  ).test(t)
    ? "sans_facture"
    : null;
}

/** « Quelles attestations de vigilance manquent ? », « l'attestation URSSAF du prestataire est à jour ? » */
export const vigilanceDemandee = (t: string) =>
  mots(
    "(?:attestations?|vigilance) (?:\\w+ ){0,3}(?:vigilance|prestataires?|fournisseurs?)|attestations? urssaf (?:\\w+ ){0,3}(?:prestataires?|fournisseurs?)|(?:prestataires?|fournisseurs?) (?:\\w+ ){0,4}attestations? (?:(?:de )?vigilance|urssaf)",
  ).test(t) && !mots("c est quoi|comment|pourquoi|obligatoires?|faut|qu est ce").test(t);

const PANNES = { href: "/administratif/pannes", label: "Pannes et entretien" };
const REPARATEUR = "(?:reparateur|depanneur|technicien|frigoriste|plombier|electricien)";
const RANGER = "depos\\w*|mettre|mets|met|rang\\w*|ajout\\w*|rattach\\w*|joindre|scann\\w*|enregistr\\w*|saisi\\w*";
const REGLES: readonly RegleDite[] = [
  {
    si: [
      mots(
        `${REPARATEUR} (?:\\w+ ){0,3}(?:vient pas|venu pas|pas venu|vient jamais|jamais venu|repond pas|repond plus|rappelle pas|pose un lapin)`,
      ),
    ],
    sauf: mots("fournisseurs?|combien"),
    dit: {
      titre: "Le réparateur ne vient pas",
      texte:
        "Rappelez-le et demandez un jour précis, puis notez ce jour sur la panne, dans « Jour du passage ». Sans réponse, ouvrez la panne et regardez « Qui appeler » pour joindre une autre société, et demandez-lui un devis. En attendant, mettez l'appareil à l'arrêt s'il est dangereux ; pour un appareil froid, déplacez les denrées et relevez les températures.",
      page: PANNES,
    },
  },
  {
    si: [
      mots(`${REPARATEUR}s?|reparations?|depannages?`),
      mots("factures?|devis"),
      mots("trop (?:chere?s?|elevee?s?)|plus (?:chere?s?|elevee?s?) que|abuse\\w*|pas d accord|contester|gonflee?s?"),
    ],
    sauf: mots("fournisseurs?|combien"),
    dit: {
      titre: "Une facture de réparation trop élevée",
      texte:
        "Comparez-la d'abord au devis que vous avez validé : il est sur la fiche de la panne, avec son montant. Si la facture le dépasse, demandez par écrit le détail des heures, des pièces et du déplacement avant de payer, et gardez la réponse. Sans devis validé, demandez le même détail. Pour la prochaine panne, faites ajouter un devis dans ALTAIR et validez-le avant les travaux.",
      page: PANNES,
    },
  },
  // Ces trois questions donnaient les charges, ou la liste des devis à valider (C06-306).
  {
    si: [mots(`${REPARATEUR}s?|reparations?|depannages?|pannes?`), mots("factures?"), mots("ou|comment"), mots(RANGER)],
    sauf: mots("fournisseurs?|combien|detach\\w*|pas la bonne|mauvaise"),
    dit: {
      titre: "Ajouter la facture d'une réparation",
      texte:
        "Ouvrez la panne et, dans « Facture », touchez « Déposer ou saisir la facture ». Choisissez le PDF ou la photo, puis touchez « Rattacher la facture » : ALTAIR lit les montants d'un PDF, ceux d'une photo se tapent. Si Pennylane est relié, la facture y est peut-être déjà proposée : touchez « Rattacher ». Pour un entretien sans panne, passez par la fiche de l'équipement.",
      page: PANNES,
    },
  },
  {
    si: [
      mots("factures?"),
      mots("detach\\w*|(?:pas la bonne|mauvaise) facture|facture (?:\\w+ ){0,4}(?:pas la bonne|mauvaise)"),
      mots(`detach\\w*|${REPARATEUR}s?|reparations?|depannages?|pannes?`),
    ],
    sauf: mots("fournisseurs?|clients?|banque|combien"),
    dit: {
      titre: "Une facture rattachée à la mauvaise panne",
      texte:
        "Ouvrez la panne et sa carte « Facture », touchez « Ce n'est pas la bonne facture », écrivez pourquoi, puis touchez « Détacher ». Son montant ne compte plus dans les coûts et ALTAIR ne la rattachera plus toute seule. Ajoutez ensuite la bonne facture au même endroit. Rien ne change dans Pennylane.",
      page: PANNES,
    },
  },
  {
    si: [
      mots("devis"),
      mots(
        "(?:valide|accepte)\\w* (?:\\w+ ){0,3}(?:mauvais|erreur|trompe\\w*)|mauvais devis|(?:annuler|abandonner|revenir sur|retirer) (?:\\w+ ){0,3}devis (?:\\w+ ){0,2}(?:valide|accepte)",
      ),
    ],
    sauf: mots("fournisseurs?|clients?|groupes?|traiteurs?|combien"),
    dit: {
      titre: "Un devis de réparation validé par erreur",
      texte:
        "La direction ouvre la panne, touche « Ce devis ne tient plus » sous le devis validé, écrit pourquoi, puis touche « Abandonner ce devis ». Les autres devis écartés à cause de lui redeviennent à valider. Si une facture est déjà rattachée, détachez-la d'abord. Appelez aussi le réparateur : ALTAIR ne lui écrit pas.",
      page: PANNES,
    },
  },
];
export const regleReparateur = (t: string) =>
  REGLES.find((r) => r.si.every((m) => m.test(t)) && !r.sauf?.test(t))?.dit ?? null;
