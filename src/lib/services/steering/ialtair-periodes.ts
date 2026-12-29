import { avecDates } from "@/lib/services/steering/ialtair-commun";
import { type IntentionId } from "@/lib/ialtair/intentions";
import {
  seulementPeriode,
  lirePeriode,
  type PeriodeLue,
  rangJour,
  nomJour,
  nbJours,
  comparaisons,
} from "@/lib/ialtair/periode";
import { normaliser } from "@/lib/ialtair/texte";
import { type Bloc, minuscule, type Lien } from "@/lib/ialtair/reponse";
import { addDaysIso, monthOf } from "@/lib/reports/period";

export const SALAIRE_DE = "Salaire d'une personne";

/** La même précision, donnée par la période et par le calcul, n'est dite qu'une fois. */
export const sansRedite = (b: Bloc): Bloc => (b.aSavoir ? { ...b, aSavoir: uniquesTexte(b.aSavoir) } : b);

/** « Combien la brasserie a fait hier » : « hier », la plus longue suite de mots qui ne dit qu'une période. */
/** « Premier semestre », « T2 » : aussi des mots de période, que l'on déplace en entier et jamais à moitié (C19-425). */
const RANG_DE_PERIODE =
  /(?<= |^)(?:(?:premiere?|deuxieme|seconde?|troisieme|quatrieme|\d(?:er|e|eme)) )?(?:semestre|trimestre)(?= |$)|(?<= |^)t[1-4](?= |$)/g;
/** « Il y a deux semaines » : un nombre en lettres devant une unité de temps fait partie de la période. */
const NOMBRE_DE_PERIODE =
  /(?<= |^)(?:une?|deux|trois|quatre|cinq|six) (?=(?:jours?|semaines?|mois|trimestres?|ans?|annees?)(?: |$))/g;
export const queDesMotsDePeriode = (texte: string) =>
  seulementPeriode(texte.replace(RANG_DE_PERIODE, "trimestre").replace(NOMBRE_DE_PERIODE, "2 "));
export function motsDePeriode(texte: string, today: string): string {
  // « Ont été vendus hier » : le verbe, et non l'été.
  const mots = normaliser(texte)
    .replace(
      /(?<= |^)((?:a|ont|ai|as|avons|avez|avait|avaient|aurait)(?: (?:pas|deja|jamais|bien|toujours))?) ete(?= |$)/g,
      "$1 _",
    )
    .split(" ");
  for (let n = mots.length; n > 0; n--)
    for (let i = 0; i + n <= mots.length; i++) {
      const bout = mots.slice(i, i + n).join(" ");
      if (queDesMotsDePeriode(bout) && lirePeriode(bout, today)) return bout;
    }
  return "";
}
/** Période de la réponse d'avant. Un jour nommé y est remplacé par sa date. */
export function periodeEcrite(texte: string, p: PeriodeLue | null): string {
  // « Hier » et « demain » restent relus à la date du jour.
  return p?.nature === "jour" && !/(?<= |^)(?:hier|aujourd|demain|veille)(?= |$)/.test(texte)
    ? p.entiere.from.split("-").reverse().join("/")
    : texte;
}

const PERIODE_D_AVANT = /(?<= |^)periode (?:d avant|precedente|passee)(?= |$)/;
/** Période de comparaison écrite, ramenée à la même durée quand la première est en cours. */
export function reference(p: PeriodeLue, contre: string | null, today: string): PeriodeLue | null {
  const r = contre && !PERIODE_D_AVANT.test(contre) ? lirePeriode(contre, today) : null;
  // « Novembre par rapport au mois d'avant » en décembre : octobre, et non novembre comparé à lui-même.
  if (
    contre &&
    (r ? r.entiere.from === p.entiere.from && r.entiere.to === p.entiere.to : PERIODE_D_AVANT.test(contre))
  ) {
    const { avant, avantDit } = comparaisons(p);
    return {
      ...p,
      period: avant,
      entiere: avant,
      enCours: false,
      arret: 0,
      dit: avecDates(minuscule(avantDit), avant),
    };
  }
  // « novembre par rapport à l'an dernier » : la comparaison à un an est déjà dans chaque réponse.
  if (!r || (r.nature !== p.nature && r.nature === "annee")) return null;
  // « Le mois, c'est mieux que samedi ? » : un mois face à un seul jour ne dit rien.
  if (p.nature !== "jour" && r.nature === "jour") return null;
  // « Hier par rapport à la semaine dernière » : le même jour de la semaine, et non un jour face à sept.
  if (p.nature === "jour" && r.nature !== "jour") {
    const jour =
      r.nature === "semaine"
        ? addDaysIso(r.entiere.from, rangJour(p.period.from))
        : r.nature === "mois" && r.entiere.to === addDaysIso(monthOf(p.period.from).from, -1)
          ? addDaysIso(p.period.from, -28)
          : null;
    if (!jour || jour >= p.period.from) return null;
    const un = { from: jour, to: jour };
    return {
      ...r,
      nature: "jour",
      period: un,
      entiere: un,
      enCours: false,
      dit: `${nomJour(jour)} ${jour.split("-").reverse().join("/")}`,
    };
  }
  if (!p.enCours) return r;
  const to = addDaysIso(r.entiere.from, nbJours(p.period) - 1);
  return { ...r, period: { from: r.entiere.from, to: to < r.entiere.to ? to : r.entiere.to } };
}

/** Sujets qui disent eux-mêmes l'écart demandé, quand les deux chiffres sont complets. */
export const SE_COMPARENT = new Set<IntentionId>(["matiere", "resultat", "marge", "charges", "couverts"]);
/** Sujets sans écart calculé : une comparaison demandée donne une réponse pour chaque période. */
export const SUR_DEUX_PERIODES = new Set<IntentionId>([
  "achats",
  "tva",
  "prime_cost",
  "retards",
  "absences",
  "personnel",
  "meilleures_ventes",
  "ventes_detail",
  "paiements",
  "reservations",
]);
export const COMPARE = /(?:par rapport|, contre|Rien à comparer :) /;
/** « Masse salariale d'octobre par rapport à l'an dernier » : octobre un an plus tôt, et non le mois d'avant. */
export function unAnPlusTot(p: PeriodeLue, contre: string | null, today: string): PeriodeLue | null {
  if (!contre || p.period.from > today) return null;
  const r = lirePeriode(contre, today);
  if (r?.nature !== "annee" || r.entiere.from.slice(0, 4) !== String(Number(p.period.from.slice(0, 4)) - 1))
    return null;
  const { an, anDit } = comparaisons(p);
  return { ...p, period: an, entiere: an, enCours: false, arret: 0, dit: avecDates(minuscule(anDit), an) };
}

/** Mots qui portent le sens d'une recherche de page : « comment ajouter un salarié » cherche « salarie ». */
const VIDES = new Set(
  "brancher installer configurer parametrer activer desactiver enlever retirer remplir inscrire lancer ou est sont se trouve trouvent trouver je tu on nous vous puis peut peux voir comment faire pour ajouter creer modifier supprimer supprime changer imprimer envoyer envoie saisir importer relier connecter commander exporter telecharger inviter valider enregistrer declarer publier repondre ouvre ouvrir affiche montre va sur aller a dans cherche recherche moi me le la les l un une des du de d mon ma mes mon au aux page pages cette ce ces svp stp merci en et est que qui quoi avec".split(
    " ",
  ),
);
export const motsUtiles = (texte: string) =>
  texte
    .split(" ")
    .filter((w) => w.length > 1 && !VIDES.has(w) && !/^\d/.test(w))
    .join(" ");
export const uniques = (xs: Lien[]) => [...new Map(xs.map((x) => [x.href.split("?")[0], x])).values()];
export const uniquesTexte = (xs: string[]) => [...new Set(xs)];
