/**
 * Textes officiels reproduits sur les affichages RH (v0.409, ADR-AFFICHAGES-AUTO).
 *
 * Règles :
 * - Seuls des textes relevés dans la base LEGI de la DILA (version en vigueur) sont reproduits, avec leur identifiant
 *   Légifrance et leur date d'entrée en vigueur. Relevé : paquet npm @socialgouv/legi-data 2.587.0 (base LEGI publiée le
 *   12/12/2026), lu le 13/12/2026. Aucun texte n'est réécrit de mémoire.
 * - Les articles du Code pénal (222-33, 222-33-2, 225-1 à 225-4) ne figurent pas dans ce relevé : l'affiche donne leur lien
 *   officiel Légifrance (version toujours à jour) en QR code. À faire valider par un professionnel.
 */

export const LEGAL_TEXTS_CHECKED_ON = "2026-12-13";

export interface LegalArticle { num: string; id: string; since: string; text: string }

/** Code du travail, articles L3221-1 à L3221-7 (égalité de rémunération), portés à la connaissance de tous (art. R3221-2). */
export const EQUAL_PAY_ARTICLES: readonly LegalArticle[] = [
  { num: "L3221-1", id: "LEGIARTI000006902817", since: "2008-05-01", text: "Les dispositions des articles L. 3221-2 à L. 3221-7 sont applicables, outre aux employeurs et salariés mentionnés à l'article L. 3211-1, à ceux non régis par le code du travail et, notamment, aux agents de droit public." },
  { num: "L3221-2", id: "LEGIARTI000006902818", since: "2008-05-01", text: "Tout employeur assure, pour un même travail ou pour un travail de valeur égale, l'égalité de rémunération entre les femmes et les hommes." },
  { num: "L3221-3", id: "LEGIARTI000006902819", since: "2008-05-01", text: "Constitue une rémunération au sens du présent chapitre, le salaire ou traitement ordinaire de base ou minimum et tous les autres avantages et accessoires payés, directement ou indirectement, en espèces ou en nature, par l'employeur au salarié en raison de l'emploi de ce dernier." },
  { num: "L3221-4", id: "LEGIARTI000006902820", since: "2008-05-01", text: "Sont considérés comme ayant une valeur égale, les travaux qui exigent des salariés un ensemble comparable de connaissances professionnelles consacrées par un titre, un diplôme ou une pratique professionnelle, de capacités découlant de l'expérience acquise, de responsabilités et de charge physique ou nerveuse." },
  { num: "L3221-5", id: "LEGIARTI000006902821", since: "2008-05-01", text: "Les disparités de rémunération entre les établissements d'une même entreprise ne peuvent pas, pour un même travail ou pour un travail de valeur égale, être fondées sur l'appartenance des salariés de ces établissements à l'un ou l'autre sexe." },
  { num: "L3221-6", id: "LEGIARTI000037389671", since: "2018-09-07", text: "Les différents éléments composant la rémunération sont établis selon des normes identiques pour les femmes et pour les hommes. Les catégories et les critères de classification et de promotion professionnelles ainsi que toutes les autres bases de calcul de la rémunération, notamment les modes d'évaluation des emplois, sont établis selon des règles qui assurent l'application du principe fixé à l'article L. 3221-2." },
  { num: "L3221-7", id: "LEGIARTI000006902825", since: "2008-05-01", text: "Est nulle de plein droit toute disposition figurant notamment dans un contrat de travail, une convention ou accord collectif de travail, un accord de salaires, un règlement ou barème de salaires résultant d'une décision d'un employeur ou d'un groupement d'employeurs et qui, contrairement aux articles L. 3221-2 à L. 3221-6, comporte, pour un ou des salariés de l'un des deux sexes, une rémunération inférieure à celle de salariés de l'autre sexe pour un même travail ou un travail de valeur égale. La rémunération plus élevée dont bénéficient ces derniers salariés est substituée de plein droit à celle que comportait la disposition entachée de nullité." },
];

/** Liens stables vers la version en vigueur (identifiant commun Légifrance), relevés le 13/12/2026. */
export const LEGIFRANCE = {
  harcelementSexuel: "https://www.legifrance.gouv.fr/codes/id/LEGIARTI000006417708",
  harcelementMoral: "https://www.legifrance.gouv.fr/codes/id/LEGIARTI000006417711",
  discriminations: "https://www.legifrance.gouv.fr/codes/id/LEGISCTA000006165298",
} as const;
