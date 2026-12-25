/**
 * Règles du travail demandées en mots de tous les jours (audit 360°, tour 36) : « je dois payer les pauses ? », « un temps
 * plein, c'est combien d'heures ? », « le planning s'affiche combien de temps avant ? ». La règle, jamais un chiffre du restaurant.
 */
import type { Definition } from "./savoir";

const mots = (re: string) => new RegExp(`(?<= |^)(?:${re})(?= |$)`);

const USAGES: readonly { si: readonly RegExp[]; sauf?: RegExp; dit: Definition }[] = [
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
