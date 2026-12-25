/**
 * Règles demandées en mots de tous les jours (audit 360°, tour 36) : « je dois payer les pauses ? », « un temps
 * plein, c'est combien d'heures ? », « le planning s'affiche combien de temps avant ? ». La règle, jamais un chiffre du restaurant.
 */
import type { Definition } from "./savoir";

const mots = (re: string) => new RegExp(`(?<= |^)(?:${re})(?= |$)`);

const USAGES: readonly { si: readonly RegExp[]; sauf?: RegExp; dit: Definition }[] = [
  {
    si: [
      mots("clients?|clientes?|personnes?|table"),
      mots("malades?|intoxi\\w*|intoxication|tiac|vomi\\w*"),
      mots("quoi|que faire|comment|dois|grave"),
    ],
    sauf: mots("equipe|salarie\\w*|arrets?|combien|maladie"),
    dit: {
      titre: "Un client a été malade",
      texte:
        "Notez la date, la table, les plats servis et les signes. Gardez au froid ce qui reste de ces plats, avec les étiquettes et les bons de livraison. Vérifiez les relevés de température de ces jours. Si deux personnes ou plus sont malades après le même repas, prévenez sans attendre l'agence régionale de santé ou les services vétérinaires (DDPP) : la déclaration est obligatoire.",
      page: { href: "/haccp/historique", label: "Voir l'historique HACCP" },
    },
  },
  {
    si: [mots("inspect\\w*|ddpp|controle"), mots("montrer|presenter")],
    dit: {
      titre: "Lors d'un contrôle d'hygiène",
      texte:
        "Montrez le plan de maîtrise sanitaire, les relevés de température, la traçabilité des produits, le plan de nettoyage signé, les contrôles d'huile, l'attestation de formation à l'hygiène et la liste des allergènes. ALTAIR les réunit dans un seul dossier.",
      page: { href: "/administratif/controles", label: "Préparer le contrôle" },
    },
  },
  {
    si: [mots("extras?"), mots("payer|paye|regler|declarer|declare"), mots("comment")],
    sauf: mots("combien|factures?"),
    dit: {
      titre: "Payer un extra",
      texte:
        "Un extra est un salarié : déclaration avant l'embauche (DPAE), contrat écrit, puis bulletin de paie et virement ou chèque. Ses heures doivent être pointées ou au planning pour que votre cabinet de paie fasse le bulletin.",
      page: { href: "/equipe", label: "Ouvrir l'équipe" },
    },
  },
  {
    si: [
      mots("conges?|vacances"),
      mots("a l avance|delais?|combien de temps avant"),
      mots("demander?|poser?|prevenir|valider|refuser|accorder"),
    ],
    sauf: mots("scolaires?"),
    dit: {
      titre: "Délai pour les congés",
      texte:
        "La loi ne fixe pas de délai au salarié pour demander : c'est l'accord ou l'usage de l'entreprise. L'employeur, lui, annonce la période des congés deux mois avant et ne change plus les dates moins d'un mois avant le départ. Source : Code du travail, L3141-16 et D3141-5.",
      page: { href: "/equipe/conges", label: "Voir les congés" },
      source: {
        label: "Code du travail, article L3141-16",
        url: "https://code.travail.gouv.fr/code-du-travail/l3141-16",
      },
    },
  },
  {
    si: [mots("refroid\\w*|refroidissement"), mots("temps|heures?|minutes?|vite|duree|combien|regle|comment")],
    sauf: mots("panne|climatisation|note\\w*|hier|aujourd|fait"),
    dit: {
      titre: "Refroidir un plat",
      texte:
        "Un plat cuit passe de 63 °C à moins de 10 °C en moins de deux heures, puis se garde entre 0 et 3 °C. Notez l'heure de début, l'heure de fin et les deux températures. Source : arrêté du 21 décembre 2009.",
      page: { href: "/haccp/refroidissement", label: "Noter un refroidissement" },
    },
  },
  {
    si: [mots("recongel\\w*|(?:re|de nouveau) ?congeler")],
    dit: {
      titre: "Recongeler un produit",
      texte:
        "Non : un produit décongelé ne se recongèle jamais. Il se garde au froid et s'utilise vite, selon la durée prévue par votre plan de maîtrise sanitaire.",
      page: { href: "/haccp/etiquettes", label: "Ouvrir les étiquettes" },
    },
  },
  {
    si: [mots("marge"), mots("veut dire|signifie")],
    dit: {
      titre: "Marge",
      texte:
        "Ce qui reste d'une vente une fois les marchandises payées. Un plat vendu 20 € HT avec 6 € de produits laisse 14 € de marge, soit 70 %. Avec cette marge, vous payez l'équipe, le loyer et les charges. La marge nette est ce qui reste après tout.",
      formule: "marge = prix de vente HT − coût des marchandises",
    },
  },
  {
    si: [
      mots("mes|nos|donnees|conversations?|questions?"),
      mots("donnees|conversations?|questions?"),
      mots("privees?|confidentielles?|protegees?|securisees?|partagees?|qui (?:voit|lit|peut (?:voir|lire))"),
    ],
    dit: {
      titre: "Vos données",
      texte:
        "Vos conversations avec IA.LTAIR ne sont visibles que par vous. Vos questions restent dans ALTAIR : aucun service d'intelligence artificielle extérieur ne les reçoit. Chaque membre ne voit que ce que ses droits lui ouvrent. Une conversation s'efface quand vous le voulez, et seule après un an.",
      page: { href: "/confidentialite", label: "Lire la page Confidentialité" },
    },
  },
  {
    si: [mots("tu|vous|te|es tu"), mots("tromper?|trompes?|trompez|erreurs?|fiable|confiance")],
    sauf: mots("ca|chiffre|caisse|facture|stock|planning"),
    dit: {
      titre: "Fiabilité de mes réponses",
      texte:
        "Oui, cela peut arriver, surtout si je lis mal votre question. Chaque réponse montre son calcul, sa période, ses sources et son niveau de fiabilité : regardez-les avant une décision importante. Si une donnée manque, je le dis. Pennylane reste votre comptabilité officielle.",
    },
  },
  {
    si: [mots("pauses?"), mots("pay\\w*|remuner\\w*|decompt\\w*|deduire|deduites?|compt\\w*")],
    sauf: mots("combien d heures?|qui|a (?:pris|fait)"),
    dit: {
      titre: "Pauses et paie",
      texte:
        "Une pause n'est pas payée quand la personne est libre de faire ce qu'elle veut. Elle l'est si elle doit rester à votre disposition, ou si le contrat le prévoit. Source : Code du travail, L3121-1 et L3121-2.",
      source: {
        label: "Code du travail, article L3121-2",
        url: "https://code.travail.gouv.fr/code-du-travail/l3121-2",
      },
    },
  },
  {
    si: [
      mots("mineure?s?|1[67] ans"),
      mots("alcools?|vins?|bieres?|bar|cocktails?"),
      mots("peut|peuvent|droit|servir|serve|sert|autorise\\w*|interdit"),
    ],
    sauf: mots("combien|vend\\w*|vente|boire|acheter|client\\w*"),
    dit: {
      titre: "Mineur et alcool",
      texte:
        "Non : un salarié mineur ne sert pas d'alcool et n'est pas affecté au bar. Une exception existe à partir de 16 ans pour certaines formations, avec un agrément : demandez à votre école ou à l'inspection du travail. Source : Code du travail, L4153-6.",
      source: {
        label: "Code du travail, article L4153-6",
        url: "https://code.travail.gouv.fr/code-du-travail/l4153-6",
      },
    },
  },
  {
    si: [
      mots("permis|licences?|autorisation"),
      mots("alcools?|vins?|bieres?|exploitation|boissons?"),
      mots("faut|besoin|dois|doit|obligatoire|quelle?|c est quoi|necessaire|avoir"),
    ],
    sauf: mots("expire\\w*|date|echeance|mon permis|combien"),
    dit: {
      titre: "Vendre de l'alcool",
      texte:
        "Oui, il faut deux choses : une licence (« petite restauration » ou « restauration » si l'alcool accompagne les repas, sinon une licence de débit de boissons) et un permis d'exploitation, obtenu après une formation. La licence se déclare en mairie, ou à la préfecture de police à Paris. Source : Service-Public Entreprendre.",
      source: {
        label: "Service-Public Entreprendre, licences de débits de boissons",
        url: "https://entreprendre.service-public.gouv.fr/vosdroits/F22379",
      },
    },
  },
  {
    si: [
      mots("(?:tickets?|titres?|cheques?) (?:resto|restos|restaurants?)"),
      mots("jusqu a|plafond|limite|maximum|max|accept\\w*"),
      mots("combien|plafond|limite|maximum|max|quel"),
    ],
    sauf: mots("encaiss\\w*|recu\\w*|hier|semaine|mois|j ai|on a"),
    dit: {
      titre: "Titres-restaurant",
      texte:
        "25 € au plus par jour et par client. Le reste se paie autrement. Ce plafond est celui de 2026, annoncé inchangé pour 2027 : vérifiez-le si la règle change.",
    },
  },
  {
    si: [mots("temps (?:plein|complet)"), mots("heures?|duree"), mots("combien|c est quoi|quelle|quel")],
    sauf: mots("equipe|salarie\\w*|personnes?|j ai|on a|smic|mois|coute\\w*"),
    dit: {
      titre: "Temps plein",
      texte:
        "La durée légale est de 35 heures par semaine. Beaucoup de restaurants font des contrats de 39 heures : les heures de la 36e à la 39e sont alors payées 10 % de plus. Le contrat de chacun fait foi. Sources : Code du travail, L3121-27, et convention des hôtels, cafés et restaurants.",
      source: {
        label: "Code du travail, article L3121-27",
        url: "https://code.travail.gouv.fr/code-du-travail/l3121-27",
      },
    },
  },
  {
    si: [
      mots("planning|horaires?"),
      mots("a l avance|avant|delais?|prevenance|prevenir|combien de (?:temps|jours)"),
      mots("affich\\w*|publi\\w*|donner|prevenir|prevenance|chang\\w*|modifi\\w*|communiquer|envoyer"),
    ],
    sauf: mots("comment|ou|hier|qui"),
    dit: {
      titre: "Prévenir l'équipe de ses horaires",
      texte:
        "À temps partiel, un changement d'horaire se dit au moins 7 jours ouvrés avant, sauf accord qui prévoit un autre délai. À temps plein, cela dépend de l'accord ou du contrat : demandez à votre cabinet de paie. En pratique, publiez une à deux semaines avant. Source : Code du travail, L3123-11 et L3123-31.",
      source: {
        label: "Code du travail, article L3123-31",
        url: "https://code.travail.gouv.fr/code-du-travail/l3123-31",
      },
    },
  },
];

/** La règle demandée, ou rien : la question porte alors sur les données du restaurant. */
export function usageDemande(texte: string): Definition | null {
  return USAGES.find((u) => u.si.every((re) => re.test(texte)) && !u.sauf?.test(texte))?.dit ?? null;
}
