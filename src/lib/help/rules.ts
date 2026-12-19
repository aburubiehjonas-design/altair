/**
 * Aide d'une phrase au bon endroit (AUTONOMIE-005, v0.412) : chaque règle tient en une phrase (25 mots au plus) avec sa
 * source officielle, ouverte par la bulle « ? » (src/components/ui/hint.tsx). Un test vérifie la longueur et la source.
 * Sources relues le 13/12/2026 (service-public.gouv.fr, fiche HCR de la DREETS Grand Est).
 */
export type RuleHelp = { text: string; source: { label: string; url: string } };

const SP = (id: string, label: string) => ({
  label: `Service-public.gouv.fr, ${label}`,
  url: `https://www.service-public.gouv.fr/particuliers/vosdroits/${id}`,
});
/** Article du Code du travail sur le site officiel du ministère (code.travail.gouv.fr). */
const CT = (article: string) => ({
  label: `Code du travail, ${article.toUpperCase()}`,
  url: `https://code.travail.gouv.fr/code-du-travail/${article}`,
});
const HCR = {
  label: "DREETS, fiche HCR (convention IDCC 1979)",
  url: "https://grand-est.dreets.gouv.fr/sites/grand-est.dreets.gouv.fr/IMG/pdf/fiche2023_hcr.pdf",
};

export const RULE_HELP = {
  semaine_max: {
    text: "En HCR, 48 h au plus sur une semaine, et 46 h en moyenne sur 12 semaines de suite.",
    source: HCR,
  },
  jour_max: {
    text: "En HCR, par jour au plus : cuisinier 11 h, veilleur de nuit et réception 12 h, administratif 10 h, autres 11 h 30.",
    source: HCR,
  },
  repos_quotidien: {
    text: "Au moins 11 h de repos d'affilée entre deux journées de travail (Code du travail, L3131-1).",
    source: SP("F990", "repos quotidien"),
  },
  repos_hebdo: {
    text: "Au moins 35 h de repos d'affilée par semaine (24 h + 11 h) ; la convention HCR prévoit 2 jours.",
    source: SP("F2327", "repos hebdomadaire"),
  },
  temps_partiel: {
    text: "Temps partiel, sans accord : une seule coupure par jour, de 2 h au plus (Code du travail, L3123-30).",
    source: SP("F32428", "temps partiel"),
  },
  pause: {
    text: "Dès 6 h de travail d'affilée, une pause d'au moins 20 minutes (Code du travail, L3121-16).",
    source: SP("F18205", "temps de pause"),
  },
  heures_complementaires: {
    text: "Temps partiel : heures complémentaires limitées au dixième du contrat (un tiers avec accord), jamais jusqu'à 35 h (L3123-9, L3123-20).",
    source: CT("l3123-20"),
  },
  titre_travail: {
    text: "Un salarié étranger ne peut pas travailler sans titre de travail valide ce jour-là (Code du travail, L8251-1).",
    source: CT("l8251-1"),
  },
  amplitude: {
    text: "Plus de 13 h entre le début et la fin de la journée ne laissent pas 11 h de repos avant le lendemain même heure.",
    source: SP("F990", "repos quotidien"),
  },
  heures_sup: {
    text: "En HCR : +10 % de la 36e à la 39e heure, +20 % de la 40e à la 43e, +50 % dès la 44e.",
    source: HCR,
  },
} as const satisfies Record<string, RuleHelp>;

export type RuleCode = keyof typeof RULE_HELP;
