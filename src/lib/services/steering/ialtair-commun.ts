/**
 * Outils communs aux réponses d'IA.LTAIR (v0.907). Chaque sujet appelle le service qui fait déjà foi pour sa page : même
 * chiffre, mêmes droits (`assertPermission` et contrôle d'établissement sont dans ces services).
 */
import { valeurDe } from "@/lib/format/dictionnaire";
import { findUninvoicedWarning } from "@/lib/services/purchasing/uninvoiced-deliveries";
import { majuscule, normaliser } from "@/lib/ialtair/texte";
import { nomsProches, phraseLue, remplacer, type NomLu } from "@/lib/ialtair/noms";
import type { AccessContext } from "@/lib/auth/permissions";
import { D, Money, formatEUR, toDecimal, type Figure, type Period } from "@/lib/finance";
import {
  comparaisons,
  lirePeriode,
  nbJours,
  periodeParDefaut,
  periodeTexte,
  type PeriodeLue,
} from "@/lib/ialtair/periode";
import { addDaysIso, monthOf } from "@/lib/reports/period";
import { INTENTION, type IntentionId } from "@/lib/ialtair/intentions";
import { avertissements, certitudeDe, sourcesDe, type Bloc, type Chiffre, type Lien } from "@/lib/ialtair/reponse";
import { salesSide } from "@/lib/finance/my-money";
import type { PackCode } from "@/lib/modules/packs";

/** Établissements lus un par un (HACCP, planning, stock) : au-delà, la réponse dit lesquels ont été lus. */
export const SITES_MAX = 6;
/** Lignes d'un tableau de réponse. */
export const LIGNES_MAX = 8;

export interface Demande {
  ctx: AccessContext;
  sites: { id: string; name: string }[];
  ids: string[];
  /** Nombre d'établissements accessibles : la portée n'est écrite que s'il y en a plusieurs. */
  total: number;
  today: string;
  now: Date;
  /** Question normalisée et corrigée. */
  texte: string;
  /** Question normalisée, sans correction d'orthographe : pour les noms propres. */
  ecrit: string;
  /** Période écrite dans la question (ou reprise de la question d'avant) ; null = période habituelle du sujet. */
  periode: PeriodeLue | null;
  /** Comparaison demandée en toutes lettres (« novembre par rapport à octobre »). */
  contre: PeriodeLue | null;
  /** Deux périodes à départager : la plus haute ou la plus basse. */
  classer?: "haut" | "bas";
  /** Dernier jour de ventes reçu, par établissement (jusqu'à hier). */
  ventesAu?: ReadonlyMap<string, string>;
  /** Dernier jour de ventes reçu, même ancien ("" : aucun). */
  derniereVente?: string;
  packs: readonly PackCode[];
  isDemo: boolean;
  /** Noms mal écrits repris sur ceux de l'établissement : dits dans la réponse. */
  lus?: readonly NomLu[];
  /** Personnes nommées que l'équipe ne connaît pas, à côté d'autres qu'elle connaît. */
  absents?: readonly string[];
}
/** La même demande, avec les noms de la question repris sur ceux qui existent ; `null` si aucun ne ressemble. */
export function avecNomsProches(d: Demande, mots: string, noms: readonly string[]): Demande | null {
  const lus = d.lus?.length ? [] : nomsProches(mots, noms);
  return lus.length ? { ...d, lus, texte: remplacer(d.texte, lus), ecrit: remplacer(d.ecrit, lus) } : null;
}
export type Reponseur = (d: Demande) => Promise<Bloc>;

/** « Le loyer par an », « mes ventes par an » : douze mois entiers, et non le début du mois en cours (C19-167). */
const PAR_AN = /(?<= |^)(?:par an|par annee|chaque annee|a l annee)(?= |$)/;
/** Sujets qui rapportent un montant aux ventes, ou qui comparent des ventes : ils s'arrêtent au dernier jour reçu. */
const SUIVENT_LES_VENTES = new Set<IntentionId>([
  "rentabilite",
  "ca",
  "couverts",
  "compte_rendu",
  "resultat",
  "marge",
  "matiere",
  "prime_cost",
  "personnel",
  "paiements",
  "meilleures_ventes",
]);

/** Dernier jour de ventes reçu parmi les établissements de la question ("" : aucun ces trois derniers mois). */
const dernierRecu = (d: Demande) =>
  d.ids.reduce((m, id) => ((d.ventesAu?.get(id) ?? "") > m ? d.ventesAu!.get(id)! : m), "");

/**
 * Une période finie dont les derniers jours de ventes ne sont pas reçus (C19-472) : elle se montre, mais ne se classe pas. Un ou
 * deux jours sans vente à la fin sont une fermeture habituelle.
 */
export const ventesCoupees = (d: Demande, fin: string): string | null => {
  const au = d.derniereVente;
  return au && fin < d.today && addDaysIso(au, 2) < fin ? au : null;
};

/** « Hier », sans vente reçue : le dernier jour connu est dit, plutôt qu'un simple « rien ». */
export const dernieresVentes = (d: Demande, p: PeriodeLue): string | null => {
  const au = dernierRecu(d);
  return au && au < p.period.from && p.period.from <= d.today ? au : null;
};

const PERIODE_D_AVANT = {
  semaine: "la semaine derniere",
  mois: "le mois dernier",
  annee: "l an dernier",
} as const;
const nomDe = (p: PeriodeLue) => `${p.nature === "annee" ? "l'" : ""}${periodeTexte(p.entiere)}`;
interface PeriodeDAvant {
  repond: string;
  periode: PeriodeLue;
  phrase: string;
}
/** La semaine, le mois ou l'année d'avant une période en cours, avec la phrase qui l'annonce. */
export function periodeDAvant(d: Demande, p: PeriodeLue, rien: string): PeriodeDAvant | null {
  const ecrite = p.enCours ? valeurDe(PERIODE_D_AVANT, p.nature) : undefined;
  const avant = ecrite ? lirePeriode(ecrite, d.today) : null;
  const semaine = p.nature === "semaine";
  return avant && ecrite
    ? {
        // Écrit en toutes lettres : « et le mois d'avant ? » recule alors d'un mois de plus.
        repond: semaine ? ecrite : normaliser(periodeTexte(avant.entiere)),
        periode: { ...avant, parDefaut: false },
        phrase: `${rien} pour ${semaine ? "cette semaine" : nomDe(p)}. Voici ${semaine ? "la semaine d'avant" : nomDe(avant)}.`,
      }
    : null;
}
/**
 * Le 2 janvier, « le compte rendu du mois » ou « ma meilleure journée de l'année » : rien n'est encore reçu, la période d'avant
 * répond si elle a des ventes, et la réponse le dit (C19-497, C19-498).
 */
export function periodeVecue(d: Demande, p: PeriodeLue) {
  const au = dernieresVentes(d, p);
  const avant = au ? periodeDAvant(d, p, "Aucune vente n'est encore reçue") : null;
  return avant && au! >= avant.periode.period.from ? avant : null;
}

/** Les établissements dont les ventes s'arrêtent avant la fin d'une période qui va jusqu'à hier (CA15-25). */
export const ventesEnRetard = (d: Demande, p: PeriodeLue) =>
  d.ids.length > 1 && (p.enCours || p.arret || (nbJours(p.period) > 1 && p.period.to === addDaysIso(d.today, -1)))
    ? d.sites.filter((s) => {
        const au = d.ventesAu?.get(s.id);
        return au && au < p.period.to && au >= addDaysIso(p.period.to, -30);
      })
    : [];

/** « Bilan de l'année », les tout premiers jours de janvier : l'année qui vient de finir, et non deux jours sans vente (C19-418). */
const anneeFinie = (d: Demande): PeriodeLue | null =>
  d.periode?.nature === "annee" &&
  d.periode.enCours &&
  d.today.slice(5) < "01-08" &&
  /(?<= |^)(?:de|dans|sur|par|toute) l annee(?= |$)(?! en cours| 20\d\d| prochaine)/.test(d.texte) &&
  !/(?<= |^)(?:cette annee|debut|depuis|objectifs?|budgets?|previsions?|prevus?|prevoir)(?= |$)/.test(d.texte)
    ? lirePeriode("l an dernier", d.today)
    : null;

/**
 * La période du sujet. Quand elle va jusqu'à hier, elle s'arrête au dernier jour de ventes reçu : le matin, avant l'import de
 * la veille, trois jours de ventes comparés à quatre annonçaient une baisse qui n'existait pas.
 */
export const periodeDe = (d: Demande, sujet: IntentionId): PeriodeLue => {
  const p =
    anneeFinie(d) ??
    d.periode ??
    (PAR_AN.test(d.texte) ? lirePeriode("les 12 derniers mois", d.today) : null) ??
    periodeParDefaut(INTENTION[sujet].defaut ?? "mois", d.today);
  const au = dernierRecu(d);
  const jusquaHier = p.enCours || p.period.to === addDaysIso(d.today, -1);
  // Un mois ou une année qui vient de finir, sans ses derniers jours de ventes : la comparaison garde la même durée. Les charges,
  // elles, courent jusqu'au bout : seules les ventes s'arrêtent là (C19-419).
  const viensDeFinir =
    (sujet === "ca" || sujet === "couverts") && p.period.to < d.today && au >= addDaysIso(d.today, -31);
  if (
    !(jusquaHier || viensDeFinir) ||
    p.nature === "jour" ||
    !SUIVENT_LES_VENTES.has(sujet) ||
    au < p.period.from ||
    au >= p.period.to
  )
    return p;
  return { ...p, period: { from: p.period.from, to: au }, arret: nbJours({ from: au, to: p.period.to }) - 1 };
};

const LOYER_SEUL =
  /^(?:(?:c est )?(?:quel est |combien (?:est |coute |fait |vaut )?))?(?:le montant (?:du |de ))?(?:mon |le |notre )?loyer(?: (?:il |c )?(?:est|coute|fait) (?:de )?combien)?$/;
/** « Combien me coûte le loyer par mois ? » : un mois entier, et non le début du mois en cours (C19-159, C19-167). */
export function moisEntierDe(d: Demande, sujet: IntentionId): PeriodeLue {
  const lue = periodeDe(d, sujet);
  return lue.enCours &&
    lue.nature === "mois" &&
    // « Quel est mon loyer ? » : celui d'un mois, et non sa part depuis le 1er.
    (/(?<= |^)(?:par mois|chaque mois|mensuel\w*)(?= |$)/.test(d.texte) || (!d.periode && LOYER_SEUL.test(d.texte))) &&
    !/(?<= |^)(?:ce mois|mois en cours)(?= |$)/.test(d.texte)
    ? (lirePeriode("le mois dernier", d.today) ?? lue)
    : lue;
}

const sitesTexte = (d: Demande) =>
  d.total <= 1 ? null : d.sites.length === d.total ? "tous les établissements" : d.sites.map((s) => s.name).join(", ");

export const portee = (d: Demande, p: PeriodeLue | null, entiere = false): string | null =>
  [p ? periodeTexte(entiere ? p.entiere : p.period) : null, sitesTexte(d)].filter(Boolean).join(" · ") || null;

/** Lien vers la page du sujet, avec la même période et le même établissement. */
export function lienPeriode(d: Demande, href: string, label: string, p: PeriodeLue | null): Lien {
  const q = new URLSearchParams();
  if (d.sites.length === 1 && d.total > 1) q.set("e", d.sites[0]!.id);
  if (p) {
    q.set("from", p.period.from);
    q.set("to", p.period.to < d.today || p.period.to === p.period.from ? p.period.to : d.today);
  }
  return { href: q.size ? `${href}${href.includes("?") ? "&" : "?"}${q}` : href, label };
}
export const lienSite = (d: Demande, href: string, label: string): Lien => lienPeriode(d, href, label, null);

/** « Par trimestre » ou « par semestre » (C19-471) : la durée de chaque part, son nom et le titre des ventes. */
export const decoupage = (d: Demande) =>
  /(?<= |^)semestres?(?= |$)/.test(d.texte)
    ? { mois: 6, nom: "semestre", titre: "Ventes par semestre" }
    : { mois: 3, nom: "trimestre", titre: "Ventes par trimestre" };
/** L'année en cours, ou depuis janvier de l'an dernier tant que deux parts ne sont pas finies cette année (C19-471). */
export function anneeDecoupee(texte: string, today: string, mois: number): PeriodeLue {
  const y = Number(today.slice(0, 4));
  const finies = Math.floor((Number(today.slice(5, 7)) - 1) / mois);
  return finies > 1 || /(?<= |^)cette annee(?= |$)/.test(texte)
    ? lirePeriode("cette annee", today)!
    : lirePeriode(`du 01/01/${mois === 6 && !finies ? y - 2 : y - 1} au ${frDate(addDaysIso(today, -1))}`, today)!;
}

/**
 * Une période qui commence demain ou plus tard, ou « les 6 prochains mois » qui partent d'aujourd'hui (CA15-152).
 * Elle n'a pas de réalisé : le sujet « prévision » répond à sa place. « Ce trimestre », le jour où il commence, est en cours,
 * comme « ce mois-ci » (C19-469).
 */
export const aVenir = (d: Demande, p: PeriodeLue) =>
  p.period.from > d.today ||
  (p.nature === "plage" &&
    p.entiere.from === d.today &&
    p.entiere.to > d.today &&
    !/^(?:ce|le \S+) (?:tri|se)mestre(?: \d{4})?$/.test(p.dit));

/** Les deux périodes de comparaison ; celle écrite dans la question passe devant. */
export function references(d: Demande, p: PeriodeLue) {
  const c = comparaisons(p);
  if (!d.contre) return { ...c, avantDit: majuscule(c.avantDit) };
  // « Par rapport à la semaine dernière » : les mêmes jours, quand ceux d'hier ne sont pas reçus.
  const { period: q } = d.contre;
  const avant =
    p.arret && nbJours(q) === nbJours(p.period) + p.arret ? { from: q.from, to: addDaysIso(q.to, -p.arret) } : q;
  return {
    avant,
    avantDit: majuscule(p.enCours ? avecDates(d.contre.dit, avant) : d.contre.dit),
    an: c.an,
    anDit: c.anDit,
  };
}

/** Période finie comparée à une période encore en cours, sur un nombre de jours différent. */
const contreInacheve = (d: Demande, p: PeriodeLue | null): boolean =>
  Boolean(
    p &&
    d.contre?.enCours &&
    !p.enCours &&
    nbJours(d.contre.entiere) > 1 &&
    nbJours(d.contre.period) !== nbJours(p.period),
  );

/** Leurs charges et leurs salaires courent jusqu'au bout de la période : sans les dernières ventes, le chiffre paraît trop mauvais. */
const FACE_AUX_CHARGES = new Set<IntentionId>(["resultat", "marge", "prime_cost", "personnel", "rentabilite"]);
/** Un mois fini depuis quelques jours, dont les dernières ventes manquent : dit avant le chiffre (C19-473). */
function ventesIncompletes(sujet: IntentionId, d: Demande, p: PeriodeLue | null, certitude: Bloc["certitude"]): string {
  const au =
    p && certitude !== "absente" && nbJours(p.period) > 1 && FACE_AUX_CHARGES.has(sujet)
      ? ventesCoupees(d, p.period.to)
      : null;
  return au && au >= p!.period.from ? `Ventes reçues jusqu'au ${frDate(au)} seulement. ` : "";
}

export function blocChiffres(
  sujet: IntentionId,
  d: Demande,
  p: PeriodeLue | null,
  lu: { texte: string; chiffres: Chiffre[] } & Partial<Bloc>,
): Bloc {
  const manque = ventesIncompletes(sujet, d, p, lu.certitude ?? certitudeDe(lu.chiffres.map((c) => c.figure)));
  const b = manque ? { ...lu, texte: `${manque}${lu.texte}` } : lu;
  const figures = b.chiffres.map((c) => c.figure);
  const lue = b.certitude ?? certitudeDe(figures);
  const certitude = lue === "sure" && (manque || contreInacheve(d, p)) ? "partielle" : lue;
  // « Les congés de Karim » sans Karim dans l'équipe : dit d'abord, et la réponse de toute l'équipe n'est plus « sûre ».
  const introuvables = (d.absents ?? []).filter(() => !b.texte.startsWith("Je ne trouve personne"));
  return {
    sujet,
    titre: INTENTION[sujet].label,
    portee: portee(d, p),
    // « Bilan de l'année » en janvier, puis « et l'année d'avant ? » : celle d'avant l'année montrée (C19-501).
    ...(p?.nature === "annee" && !p.enCours && anneeFinie(d) ? { repond: p.entiere.from.slice(0, 4) } : {}),
    sources: sourcesDe(figures),
    ...b,
    certitude,
    ...(introuvables.length
      ? {
          texte: `${introuvables.map((n) => `Je ne trouve personne du nom de « ${majuscule(n)} » dans votre équipe.`).join(" ")} ${b.texte}`,
          certitude: certitude === "sure" ? ("partielle" as const) : certitude,
        }
      : {}),
    aSavoir: [
      ...(d.lus ?? []).map(phraseLue),
      ...(p?.parDefaut ? [`Pas de période dans votre question : j'ai pris ${p.dit}.`] : []),
      ...(p && (p.enCours || p.arret) && nbJours(p.entiere) > 1 && p.period.to < d.today
        ? [
            p.arret
              ? `Aucune vente reçue après le ${frDate(p.period.to)} (fermeture, ou caisse pas encore importée) : calcul arrêté à cette date, comparé à la même durée.`
              : "Période en cours : calcul arrêté à hier soir, comparé à la même durée.",
          ]
        : []),
      // « Compare novembre et décembre » le 24 décembre : un mois fini face à un mois qui ne l'est pas.
      ...(contreInacheve(d, p)
        ? [
            `Attention : ${d.contre!.dit === "ce mois-ci" || d.contre!.dit === "cette semaine" || d.contre!.dit === "cette année" ? `« ${d.contre!.dit} »` : d.contre!.dit} n'est pas fini. Je compte ${nbJours(d.contre!.period)} jours d'un côté et ${nbJours(p!.period)} de l'autre : l'écart changera d'ici la fin.`,
          ]
        : []),
      ...(p && SUIVENT_LES_VENTES.has(sujet)
        ? ventesEnRetard(d, p).map(
            (s) => `${s.name} : ventes reçues jusqu'au ${frDate(d.ventesAu!.get(s.id)!)} seulement.`,
          )
        : []),
      ...(b.aSavoir ?? avertissements(figures)),
    ],
  };
}

/**
 * Marchandises (nourriture et boissons) sous 12 % du CA : aucun restaurant ne tourne ainsi, des factures d'achat ne sont pas
 * encore saisies. Sans ce contrôle, un mois en cours paraîtrait excellent alors qu'il est seulement incomplet.
 */
export const MARCHANDISES_PLANCHER = new D(12);
export const ACHATS_INCOMPLETS =
  "Le coût des marchandises est trop bas pour être vrai : des factures d'achat de la période ne sont sans doute pas encore enregistrées.";
/** Début de phrase quand un résultat dépend d'achats incomplets : la mise en garde passe avant le chiffre. */
export const TROP_BEAU = "Chiffre trop beau, des achats manquent.";
export const partMarchandises = (r: { costOfGoods: Figure; revenueHt: Figure }): D | null => {
  if (r.revenueHt.value === null || r.costOfGoods.value === null) return null;
  const ca = toDecimal(r.revenueHt.value);
  return ca.gt(0) ? toDecimal(r.costOfGoods.value).div(ca).times(100) : null;
};
export const achatsIncomplets = (r: { costOfGoods: Figure; revenueHt: Figure }) =>
  partMarchandises(r)?.lt(MARCHANDISES_PLANCHER) ?? false;

/** Avant un résultat : des achats manquent, en partie ou tous (« bénéfice d'hier » sans une seule facture, C19-445). */
export const miseEnGarde = (r: { costOfGoods: Figure; revenueHt: Figure }) =>
  achatsIncomplets(r) ? `${TROP_BEAU} ` : absent(r.costOfGoods) ? "Chiffre trop beau, aucun achat n'est connu. " : "";

/** Livraisons reçues sans facture (C19-220) : la même phrase que la page Résultat, `null` s'il n'y en a pas. */
export const sansFacture = (r: { operatingResult: Figure }) => findUninvoicedWarning(r.operatingResult.warnings);

/** « 14,7 % », une décimale. */
export const pct1 = (d: D) => `${d.toDecimalPlaces(1, D.ROUND_HALF_UP).toFixed(1).replace(".", ",")} %`;
/** « 12,5 » : deux décimales au plus, sans zéro inutile. */
export const nombreFr = (d: D | string) =>
  toDecimal(d).toDecimalPlaces(2, D.ROUND_HALF_UP).toString().replace(".", ",");
/** « 90 pièces », « 5 kg » : l'unité écrite en toutes lettres prend son pluriel. */
export const quantiteFr = (d: D | string, unite: string) =>
  `${nombreFr(d)} ${unite}${/^[a-zàâéèêîôû]{4,}[^sx]$/.test(unite) && toDecimal(d).abs().gte(2) ? "s" : ""}`;
/** « le mois d'avant (novembre 2026) », sans répéter une période que le libellé dit déjà. */
export const avecDates = (dit: string, p: Period) => {
  if (p.from === p.to || dit.endsWith(")")) return dit;
  const dates = periodeTexte(p);
  // « Du 1er au 23 novembre 2026 » pour « novembre 2026 » : un mois coupé se dit, sinon on le croit entier.
  if (dates.startsWith("du ") && dates.endsWith(` ${dit}`)) return `${dit} (${dates.slice(0, -dit.length - 1)})`;
  return normaliser(dates).endsWith(normaliser(dit)) || normaliser(dit).endsWith(normaliser(dates))
    ? dit
    : `${dit} (${dates})`;
};

/** Une famille de la caisse qui est de l'alcool : « Vins », « Bières », jamais « Boissons sans alcool ». */
export const estAlcool = (famille: string | null): boolean => {
  const n = normaliser(famille ?? "");
  return (
    salesSide(famille) === "drinks" &&
    /(?<= |^)(?:alcool\w*|vins?|bieres?|cocktails?|champagnes?|spiritueux|digestifs?|aperitifs?)(?= |$)/.test(n) &&
    !/(?<= |^)(?:sans|non) alcool/.test(n)
  );
};

/** Une limite lue dans la question : « plus de 500 € », « entre 200 et 500 € » (bornes comprises). */
type Borne = { de?: string; a?: string; compris?: true };
export const dansLaBorne = (x: D, { de, a, compris }: Borne): boolean =>
  (!de || (a || compris ? x.gte(toDecimal(de)) : x.gt(toDecimal(de)))) &&
  (!a || (de ? x.lte(toDecimal(a)) : x.lt(toDecimal(a))));
export const borneDite = ({ de, a, compris }: Borne): string => {
  const eur = (n: string) => formatEUR(Money.of(n));
  return de && a
    ? `entre ${eur(de)} et ${eur(a)}`
    : de
      ? `${compris ? "d'au moins" : "de plus de"} ${eur(de)}`
      : `de moins de ${eur(a!)}`;
};

export const absent = (f: Figure) => f.value === null;

/** « Brasserie : Hotte » dès que plusieurs établissements sont lus. */
export const avecSite = (d: Demande, nom: string, texte: string) => (d.sites.length > 1 ? `${nom} : ${texte}` : texte);

const frDate = (d: string) => d.split("-").reverse().join("/");
/** « 02/11 au 08/11/26 » : tient dans une colonne de téléphone. */
export const semaineCourte = (lundi: string) => {
  const [de, a] = [frDate(lundi), frDate(addDaysIso(lundi, 6))];
  return `${de.slice(0, 5)} au ${a.slice(0, 6)}${a.slice(8)}`;
};
export const nomMois = (j: string) =>
  new Date(`${j}T12:00:00Z`).toLocaleDateString("fr-FR", { month: "long", year: "numeric" });
/** Une année glissante, jusqu'à hier. */
export const douzeMois = (d: Demande): PeriodeLue => {
  const an = { from: addDaysIso(d.today, -365), to: addDaysIso(d.today, -1) };
  return { nature: "plage", period: an, entiere: an, enCours: false, dit: "les douze derniers mois", parDefaut: true };
};

/** Les mois de la période, le premier et le dernier coupés à ses dates. */
export function moisDe({ from: debut, to }: Period): Period[] {
  const out: Period[] = [];
  for (let from = debut; from <= to; from = addDaysIso(monthOf(from).to, 1)) {
    const fin = monthOf(from).to;
    out.push({ from, to: fin < to ? fin : to });
  }
  return out;
}

/** Le mois fini le plus récent : dans le mois en cours, des factures d'achat manquent souvent. */
export function moisFini(d: Demande): PeriodeLue {
  const m = monthOf(addDaysIso(monthOf(d.today).from, -1));
  return {
    ...periodeParDefaut("mois", d.today),
    period: m,
    entiere: m,
    enCours: false,
    dit: nomMois(m.from),
    parDefaut: false,
  };
}
