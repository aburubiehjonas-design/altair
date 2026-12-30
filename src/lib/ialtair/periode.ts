/**
 * Périodes dites en français (IA.LTAIR, v0.907) : « hier », « la semaine dernière », « du 1er au 15 novembre », « en 2025 ».
 * Règle pure sur un texte déjà passé par `normaliser`. Une période en cours s'arrête à hier (jours terminés), comme sur
 * l'accueil : une journée entamée ne se compare pas à une journée entière. Les comparaisons portent sur la même durée.
 */
import type { Period } from "@/lib/finance";
import { addDaysIso, monthOf, previousPeriod, sameYearsBack, weekOf } from "@/lib/reports/period";
import {
  AN_DERNIER,
  DATE,
  J,
  JOURS,
  M,
  MOIS,
  MOIS_FR,
  annee,
  dateDe,
  dernierJour,
  frCourt,
  lireDate,
  lundiDeSemaine,
  nbJours,
  nomJour,
  p2,
  prochainJour,
  type Lecture,
  type Nature,
  type PeriodeLue,
} from "./periode-commun";
import {
  dansQuelquesJours,
  depuisOuJusqua,
  depuisToujours,
  ilYA,
  motsVagues,
  periodeEnCours,
  prochainsOuDerniers,
} from "./periode-durees";
import { dateEcrite, jourNomme, joursDuneSemaine, joursRepetes, numeroDeSemaine, plageEcrite } from "./periode-jours";
import {
  debutOuFinDeMois,
  feteFixe,
  fetesMobiles,
  moisEnchaines,
  moisNommeSeul,
  morceauDeMois,
  saison,
  trimestreOuSemestre,
  vacancesScolaires,
} from "./periode-mois";

export { JOURS as JOURS_FR, MOIS_FR, nbJours, nomJour, rangJour, type PeriodeLue } from "./periode-commun";

/**
 * Ce qui empêche de lire la période écrite : « 31 février », « du 10 au 5 décembre ». Répondre sur une autre période, sans le
 * dire, donnerait un chiffre faux. `null` : rien à signaler.
 */
export function periodeImpossible(texte: string, today: string): string | null {
  const q = ` ${texte} `;
  for (const m of q.matchAll(new RegExp(`(?<= )${DATE}(?= )`, "g"))) {
    const g = m.slice(1, 7);
    // « 50/50 » ou « 24/24 » n'est pas une date.
    if (g[0] && (Number(g[0]) > 31 || Number(g[1]) > 31 || (g[0] === g[1] && Number(g[1]) > 12))) continue;
    if (lireDate(g, today, false)) continue;
    const mois = MOIS.indexOf(g[4] as (typeof MOIS)[number]);
    const dit = g[0] ? m[0] : `${g[3]} ${MOIS_FR[mois]}${g[5] ? ` ${g[5]}` : ""}`;
    return `Le ${dit} n'existe pas${/^29/.test(dit) && !g[5] ? ` en ${annee(today)}` : ""} : vérifiez la date.`;
  }
  const semaine =
    / semaines? (?:(?:numero |no |n |\d{1,2} (?:a|au|et) ))?53 (?:de |en )?(?:(20\d\d)|(?:l )?(?:an|annee) (?:derniere?|passee?|precedente?)|(cette annee))(?= )/.exec(
      q,
    );
  const anDit = semaine && (semaine[1] ? Number(semaine[1]) : annee(today) - (semaine[2] ? 0 : 1));
  if (anDit && !lundiDeSemaine(anDit, 53))
    return `La semaine 53 n'existe pas en ${anDit} : cette année-là a 52 semaines.`;
  const inverse = (de: string, a: string) =>
    `La fin (${a}) vient avant le début (${de}). Écrivez par exemple « du ${a} au ${de} ».`;
  let m = new RegExp(` (?:du|de|entre)(?: le)? ${DATE} (?:au|a|et)(?: le)? ${DATE}(?= )`).exec(q);
  if (m) {
    const a = lireDate(m.slice(1, 7), today, false)!,
      b = lireDate(m.slice(7, 13), today, false)!;
    const memeMois = a.slice(5, 7) === b.slice(5, 7) && a.slice(8) > b.slice(8) && !m[3] && !m[6] && !m[9] && !m[12];
    return memeMois || (a > b && (m[3] ?? m[6]) && (m[9] ?? m[12])) ? inverse(frCourt(a), frCourt(b)) : null;
  }
  m = new RegExp(` (?:du|entre)(?: le)? (1er|\\d{1,2}) (?:au|et)(?: le)? ${DATE}(?= )`).exec(q);
  const b = m && lireDate(m.slice(2, 8), today, false);
  if (!m || !b) return null;
  const debut = m[1] === "1er" ? 1 : Number(m[1]);
  const a = dateDe(annee(b), Number(b.slice(5, 7)), debut);
  if (!a) return `Le ${debut} ${MOIS_FR[Number(b.slice(5, 7)) - 1]} n'existe pas : vérifiez la date.`;
  return a > b ? inverse(frCourt(a), frCourt(b)) : null;
}

const JOUR_SANS_AN = new RegExp(`(?<= |^)((?:1er|\\d{1,2}) (?:${M}))(?! (?:20)?\\d\\d(?= |$))(?= |$)`, "g");

/** « Le 24 et le 31 décembre 2025 » : le premier jour prend le mois et l'année écrits après le second. */
export const completerDates = (texte: string): string =>
  /(?<= |^)entre(?= )/.test(texte)
    ? texte
    : texte.replace(
        new RegExp(`(?<= |^)(1er|\\d{1,2}) et (?:(?:du|le|celui du) )?(1er|\\d{1,2}) (${M})( 20\\d\\d)?(?= |$)`),
        (_, a: string, b: string, mois: string, an?: string) => `${a} ${mois}${an ?? ""} et le ${b} ${mois}${an ?? ""}`,
      );

/** Des jours fériés et des fêtes que l'on nomme sans donner leur date. */
const FETES: readonly (readonly [string, string])[] = [
  ["toussaint", "1er novembre"],
  ["assomption", "15 aout"],
  ["armistice", "11 novembre"],
  ["fete nationale", "14 juillet"],
  ["fete du travail", "1er mai"],
];
const NOM_DE_FETE = new RegExp(
  `(?<= |^)(?<!vacances (?:de |a )?(?:la )?)(?<!semaine (?:de |a )?(?:la |l )?)(?:la |l |le )?(${FETES.map(([nom]) => nom).join("|")})(?= |$)`,
  "g",
);
const SAISON = "noel|toussaint|fevrier|hiver|paques|printemps|ete|automne";
/** Des dates écrites, « du 1er au 21 août » : le nom de la saison ou des vacances à côté n'ajoute rien (CA15-78). */
const PLAGE_ECRITE = new RegExp(
  `(?<= |^)(?:1er|\\d{1,2})(?: (?:${M}))?(?: 20\\d\\d)? (?:au|et le|et|jusqu au)(?: (?:${J}))? (?:1er|\\d{1,2}) (?:${M})(?= |$)`,
);
const SAISON_DITE = new RegExp(
  `(?<= |^)(?:(?:vacances|conges)(?: scolaires)?(?: (?:de |d |du |des )?(?:la |l )?(?:${SAISON}))|(?:(?:de |a |en |cet |cette |pendant )?(?:l |le |la )?)(?:hiver|printemps|ete|automne))(?= |$)`,
  "g",
);

/** L'ordre compte : la première règle qui reconnaît la question donne la période. */
const REGLES: readonly ((c: Lecture) => PeriodeLue | null)[] = [
  moisEnchaines,
  vacancesScolaires,
  joursDuneSemaine,
  fetesMobiles,
  depuisOuJusqua,
  morceauDeMois,
  motsVagues,
  debutOuFinDeMois,
  saison,
  numeroDeSemaine,
  ilYA,
  joursRepetes,
  dansQuelquesJours,
  trimestreOuSemestre,
  plageEcrite,
  prochainsOuDerniers,
  dateEcrite,
  depuisToujours,
  feteFixe,
  moisNommeSeul,
  jourNomme,
  periodeEnCours,
];

/** De quoi lire une question : le texte débarrassé de ce qui n'est pas une période, et l'écriture des périodes. */
function ouvrir(texte: string, today: string, futur: boolean): Lecture {
  // « De lundi 14 à vendredi 18 décembre » : le nom du jour n'ajoute rien à la date.
  const dates = texte.replace(new RegExp(`(?<= |^)(?:${J}) (?=(?:1er|\\d{1,2})(?: |$))`, "g"), "");
  // « Le plat du jour » est un produit, pas aujourd'hui.
  const q = ` ${dates.replace(/(?<= |^)(plats?|formules?|menus?) du jour(?= |$)/g, "$1")} `;
  const has = (re: string) => new RegExp(` (?:${re})(?= )`).exec(q);
  const hier = addDaysIso(today, -1);
  const faire = (nature: Nature, entiere: Period, dit: string): PeriodeLue => {
    const enCours = entiere.from <= today && entiere.to >= today;
    const to = enCours && entiere.from < today ? hier : entiere.to;
    return { nature, entiere, period: { from: entiere.from, to }, enCours, dit, parDefaut: false };
  };
  const jour = (d: string, dit: string) => faire("jour", { from: d, to: d }, dit);
  const fr = (d: string) => `le ${nomJour(d)} ${d.split("-").reverse().join("/")}`;
  const plage = (from: string, to: string) => faire("plage", { from, to }, `du ${frCourt(from)} au ${frCourt(to)}`);
  /** Le mois nommé, déjà commencé pour un bilan, à venir pour une prévision. */
  const moisNomme = (nom: string, y?: string): Period => {
    const n = MOIS.indexOf(nom as (typeof MOIS)[number]) + 1,
      ici = Number(today.slice(5, 7));
    const an = y ? Number(y) : annee(today) + (futur ? (n < ici ? 1 : 0) : n > ici ? -1 : 0);
    return monthOf(`${an}-${p2(n)}-01`);
  };
  const relire = (morceau: string) => lirePeriode(morceau, today);
  return { texte, today, futur, has, hier, faire, jour, fr, plage, moisNomme, relire };
}

/** « La semaine d'avant celle du 7 décembre », « le mois d'après octobre » : la période voisine de celle qui est dite. */
const VOISINE_DE = new RegExp(
  `(?<= |^)(semaine|mois|annee|trimestre|jour) (d avant|avant|precedant|qui precede|d apres|apres|suivant|qui suit) (?:(?:celle|celui|la semaine|le mois|le trimestre|l annee|le jour) (?:du |de la |de l |de |d )?|(?=(?:${M})(?: |$)))(.+)$`,
);

const EN_SEMAINE_SEUL =
  /(?<= |^)(?:en|(?:les |des )?jours de) semaine(?= |$)(?! (?:\d|du \d|derniere|passee|precedente|prochaine|suivante|d avant|d apres|un|deux|trois))/;
const EN_LETTRES =
  "deux,trois,quatre,cinq,six,sept,huit,neuf,dix,onze,douze,treize,quatorze,quinze,seize,dix sept,dix huit,dix neuf,vingt,vingt et un,vingt deux,vingt trois,vingt quatre,vingt cinq,vingt six,vingt sept,vingt huit,vingt neuf,trente,trente et un".split(
    ",",
  );
const LETTRES = [...EN_LETTRES].sort((a, b) => b.length - a.length).join("|");
/** « Le quinze novembre », « du premier au quinze novembre » : les mêmes dates en chiffres. */
function enChiffres(texte: string): string {
  const n = (mot: string) => (mot === "premier" ? "1er" : String(EN_LETTRES.indexOf(mot) + 2));
  return texte
    .replace(
      new RegExp(
        `(?<=(?: |^)(?:du|entre le|entre) )(premier|${LETTRES})(?= (?:au|et le|et) (?:${LETTRES}|\\d{1,2}) (?:${M})(?: |$))`,
      ),
      n,
    )
    .replace(new RegExp(`(?<=(?: |^)(?:le|du|au|${J}) )(premier|${LETTRES})(?= (?:${M})(?: |$))`, "g"), n)
    .replace(new RegExp(`(?<= \\d{1,2}(?:er)? et (?:le )?)(${LETTRES})(?= (?:${M})(?: |$))`), n);
}

const prochain = (_: string, mot: string) =>
  `${mot} ${mot === "semaine" || mot === "annee" ? "prochaine" : "prochain"}`;
const DUREE_DITE = `mois|semaine|annee|an|trimestre|semestre|ete|hiver|printemps|automne|${J}`;
const PROCHAIN_AVANT = new RegExp(`(?<= |^)prochaine? (${DUREE_DITE})(?= |$)`);
const A_VENIR = new RegExp(
  `(?<= |^)(?<!(?:\\d|deux|trois|quatre|cinq|six|douze) )(mois|semaine|annee|trimestre|semestre|week end) (?:a venir|qui (?:arrive|vient))(?= |$)`,
);

export function lirePeriode(texte: string, today: string, futur = false): PeriodeLue | null {
  // « Du premier au quinze novembre » : les nombres écrits en lettres.
  const chiffres = enChiffres(texte);
  if (chiffres !== texte) return lirePeriode(chiffres, today, futur);
  // « Entre le 5 et le 12 » se lisait « le 5 » : comme « du 5 au 12 » (C01-562).
  const entre = texte.replace(/(?<= |^)entre le (1er|\d{1,2}) et (?:le )?(1er|\d{1,2})$/, "du $1 au $2");
  if (entre !== texte) return lirePeriode(entre, today, futur);
  // « Le prochain trimestre », « le trimestre à venir » : le trimestre prochain, et non celui en cours (CA15-148).
  const apres = texte
    .replace(PROCHAIN_AVANT, prochain)
    .replace(A_VENIR, prochain)
    .replace(
      /(?<= |^)(\d+|deux|trois|quatre|six) (jours|semaines|mois) (?:a venir|qui (?:arrivent|viennent))(?= |$)/,
      "$1 prochains $2",
    );
  if (apres !== texte) return lirePeriode(apres, today, futur);
  // « Les prochains jours » : la semaine qui vient, à partir d'aujourd'hui.
  const bientot = texte.replace(
    /(?<= |^)(?:les |ces |des )?(?<!(?:\d|deux|trois|quatre|cinq|six|sept|dix|quinze|trente) )(?:prochains jours|jours (?:a venir|qui (?:viennent|arrivent)))(?= |$)(?! (?:feries?|ouvres?|ouvrables?|off|de ))/,
    "les 7 prochains jours",
  );
  if (bientot !== texte) return lirePeriode(bientot, today, futur);
  // « La prochaine quinzaine » : quinze jours, à partir d'aujourd'hui.
  const quinzaine = texte.replace(
    /(?<= |^)(?:la |les )?(?:prochaine quinzaine|quinzaine (?:prochaine|a venir|qui (?:vient|arrive)))(?= |$)/,
    "les 15 prochains jours",
  );
  if (quinzaine !== texte) return lirePeriode(quinzaine, today, futur);
  // « Le prochain week-end », « le prochain Noël » : le plus proche à venir.
  const auPlusTot = texte.replace(
    /(?<= |^)prochaine? (?=(?:week end|noel|paques|pentecote|ascension|nouvel an|jour de l an|14 juillet|8 mai|toussaint|saint valentin)(?= |$))/,
    "",
  );
  if (auPlusTot !== texte) return lirePeriode(auPlusTot, today, true);
  // « L'été prochain » : la saison qui vient.
  const sansProchain = texte.replace(/(?<= |^)(?:cet |l )?(ete|hiver|printemps|automne) prochain(?= |$)/, "l $1");
  if (sansProchain !== texte) return lirePeriode(sansProchain, today, true);
  // « Samedi soir prochain » : samedi prochain. « Décembre dernier », en décembre : celui de l'an dernier.
  const remis = texte
    .replace(new RegExp(`(?<= |^)(${J}) (midi|soir) (prochain|dernier)(?= |$)`), "$1 $3 $2")
    .replace(new RegExp(`(?<= |^)(${M}) (?:dernier|passe)(?= |$)`), (tout, mois: string) =>
      monthOf(today).from === ouvrir(mois, today, false).moisNomme(mois).from ? `${mois} ${annee(today) - 1}` : tout,
    );
  if (remis !== texte) return lirePeriode(remis, today, futur);
  // « En semaine » dit quels jours compter, du lundi au vendredi, et jamais la semaine en cours.
  const sansJours = texte.replace(EN_SEMAINE_SEUL, " ").replace(/ +/g, " ").trim();
  if (sansJours !== texte.trim()) return lirePeriode(sansJours, today, futur);
  // « Du premier trimestre au deuxième trimestre », « du premier au troisième trimestre » : toute la durée.
  const de =
    /(?<= |^)(?:du|de) (premier|deuxieme|second|troisieme|quatrieme|\d(?:er|e|eme|nd)?)(?: (?:trimestre|semestre))?( 20\d\d)? (?:au|a) (\w+) (trimestre|semestre)( 20\d\d)?(?= |$)/.exec(
      texte,
    );
  const [debut, fin] = de
    ? [
        lirePeriode(`le ${de[1]} ${de[4]}${de[2] ?? de[5] ?? ""}`, today),
        lirePeriode(`le ${de[3]} ${de[4]}${de[5] ?? ""}`, today),
      ]
    : [null, null];
  if (debut && fin && debut.entiere.from < fin.entiere.from)
    return ouvrir(texte, today, futur).plage(debut.entiere.from, fin.entiere.to);
  // « La semaine avant le 7 décembre » : les sept jours d'avant, et non le 7 décembre.
  const autour = new RegExp(
    `(?<= |^)(semaine|mois) (avant|apres) (?:le |la date du )?((?:(?:${J}) )?(?:1er|\\d{1,2}) (?:${M})(?: 20\\d\\d)?)(?= |$)`,
  ).exec(texte);
  const date = autour && lirePeriode(autour[3]!, today, futur);
  if (date?.nature === "jour") {
    const n = autour![1] === "mois" ? 30 : 7;
    const [debut, fin] = autour![2] === "avant" ? [-n, -1] : [1, n];
    return ouvrir(texte, today, futur).plage(addDaysIso(date.entiere.from, debut), addDaysIso(date.entiere.from, fin));
  }
  const v = VOISINE_DE.exec(texte);
  const base = v && lirePeriode(v[1] === "semaine" ? `semaine du ${v[3]}` : v[3]!, today, futur);
  const voisine = base && periodeRelative(`${v![1]} ${/apres|suiv|suit/.test(v![2]!) ? "d apres" : "d avant"}`, base);
  if (voisine) return lirePeriode(voisine, today, futur);
  if (AN_DERNIER.test(texte) && texte.search(JOUR_SANS_AN) >= 0 && !/(?<= |^)(?:que|qu|rapport|contre) /.test(texte))
    return lirePeriode(texte.replace(AN_DERNIER, "").replace(JOUR_SANS_AN, `$1 ${annee(today) - 1}`), today, futur);
  if (PLAGE_ECRITE.test(texte) && texte.search(SAISON_DITE) >= 0)
    return lirePeriode(texte.replace(SAISON_DITE, " ").replace(/ +/g, " ").trim(), today, futur);
  if (texte.search(NOM_DE_FETE) >= 0)
    return lirePeriode(
      texte.replace(NOM_DE_FETE, (_, nom: string) => FETES.find(([n]) => n === nom)![1]),
      today,
      futur,
    );
  const c = ouvrir(texte, today, futur);
  for (const regle of REGLES) {
    const lue = regle(c);
    if (lue) return lue;
  }
  return null;
}

export const MOTS_DE_PERIODE = new Set([
  ...MOIS,
  ...JOURS,
  ..."sylvestre pareille epoque stade et puis pour en a au aux sur dans le la les l ce cet cette ci du de d des semaine semaines mois jour jours an annee trimestre week end hier avant apres demain veille lendemain aujourd hui celle celui dernier derniere derniers dernieres prochain prochaine passe passee precedent precedente suivant suivante qui vient meme debut fin 1er entre depuis premiere deuxieme seconde quinzaine mi il y ete hiver printemps automne rentree premiers premieres troisieme quatrieme paques ascension pentecote noel toussaint fete meres mere peres pere".split(
    " ",
  ),
]);
/** « Et la semaine prochaine ? » : rien d'autre qu'une période, donc la même question que juste avant. */
export const seulementPeriode = (texte: string): boolean =>
  texte.split(" ").every((w) => MOTS_DE_PERIODE.has(w) || /^\d{1,4}$/.test(w));

/** « Le mois d'après », « celui d'avant », « le lendemain » : des mots qui n'ont de sens qu'à côté d'une autre période. */
export const PERIODE_VOISINE = new RegExp(
  `^(?:(?:le|la|l|au|a|du|de) )*(?:(?:mois|semaine|trimestre|annee|an|week end|${JOURS.join("|")}) (?:d apres|suivante?)|(?:celui|celle) (?:d avant|d apres|precedente?|suivante?)|lendemain|precedente?|suivante?)$`,
);

/** « Et les 7 d'avant ? » : la même durée, en jours ou en mois entiers, juste avant. */
function memeDureeAvant(autant: number, base: PeriodeLue): string | null {
  const { from, to } = base.entiere;
  const entiers = monthOf(from).from === from && monthOf(to).to === to;
  const n =
    (Number(to.slice(0, 4)) - Number(from.slice(0, 4))) * 12 + Number(to.slice(5, 7)) - Number(from.slice(5, 7)) + 1;
  if (autant !== (entiers ? n : nbJours(base.entiere))) return null;
  let debut = from;
  if (entiers) for (let i = 0; i < n; i++) debut = monthOf(addDaysIso(debut, -1)).from;
  else debut = addDaysIso(from, -nbJours(base.entiere));
  const dite = (d: string) => `${Number(d.slice(8))} ${MOIS[Number(d.slice(5, 7)) - 1]} ${d.slice(0, 4)}`;
  return `du ${dite(debut)} au ${dite(addDaysIso(from, -1))}`;
}

/** La période de la réponse, décalée d'un jour, d'une semaine, d'un mois ou d'un an. */
function decalee(unite: string, sens: 1 | -1, base: PeriodeLue): string | null {
  const { from } = base.entiere;
  const jourDit = (d: string) => `${Number(d.slice(8))} ${MOIS[Number(d.slice(5, 7)) - 1]} ${d.slice(0, 4)}`;
  const semaineDite = (d: string) => `semaine du ${jourDit(weekOf(d).from)}`;
  const moisDit = (d: string) => `${MOIS[Number(d.slice(5, 7)) - 1]} ${d.slice(0, 4)}`;
  if (unite === "annee") {
    const y = String(Number(from.slice(0, 4)) + sens);
    if (base.nature === "annee") return y;
    if (base.nature === "mois") return moisDit(`${y}${from.slice(4)}`);
    if (base.nature === "semaine") return semaineDite(addDaysIso(from, sens * 364));
    // « De janvier à mars », puis « et l'an dernier ? » : les mêmes dates, un an plus tôt (C19-287).
    if (base.nature === "plage" && nbJours(base.entiere) < 366) {
      const decale = (d: string) => jourDit(`${Number(d.slice(0, 4)) + sens}${d.slice(4).replace("02-29", "02-28")}`);
      return `du ${decale(from)} au ${decale(base.entiere.to)}`;
    }
    return base.nature === "jour" && from.slice(5) !== "02-29" ? jourDit(`${y}${from.slice(4)}`) : null;
  }
  if (unite === "jour") return base.nature === "jour" ? jourDit(addDaysIso(from, sens)) : null;
  // « De lundi à mercredi », puis « et la semaine d'avant ? » : les mêmes jours, sept jours plus tôt.
  if (unite === "semaine" && base.nature === "plage" && addDaysIso(from, 6) >= base.entiere.to)
    return `du ${jourDit(addDaysIso(from, sens * 7))} au ${jourDit(addDaysIso(base.entiere.to, sens * 7))}`;
  if (unite === "semaine")
    return base.nature === "jour" || base.nature === "semaine" ? semaineDite(addDaysIso(from, sens * 7)) : null;
  if (unite !== "mois" || base.nature === "annee" || base.nature === "plage") return null;
  return moisDit(addDaysIso(sens < 0 ? monthOf(from).from : monthOf(from).to, sens));
}

/**
 * « Et la semaine d'avant ? », « et l'an dernier ? » après une réponse : le décalage part de la période de cette réponse, pas
 * d'aujourd'hui. Rend une période écrite en toutes lettres, relisible plus tard ; `null` si la phrase n'est pas un décalage.
 */
export function periodeRelative(texte: string, base: PeriodeLue): string | null {
  // « Et le samedi d'avant ? » : le samedi juste avant (ou après) le jour de la réponse.
  // « Et la suivante ? » : celle qui suit, dans la même unité que la période d'avant.
  texte = texte.replace(/^(?:et )?(?:pour )?(?:l[ae]|du|au) (suivante?|precedente?)$/, "celle $1");
  // « Le week-end dernier », puis « et le week-end d'avant ? » : les mêmes jours, sept jours plus tôt.
  if (base.nature === "plage" && addDaysIso(base.entiere.from, 1) === base.entiere.to)
    texte = texte.replace(/(?<= |^)week end (d avant|precedent|d apres|suivant)$/, "celui $1");
  const nomme = new RegExp(`(?<= |^)(${JOURS.join("|")}) (d avant|precedent|d apres|suivant)(?= |$)`).exec(texte);
  if (nomme) {
    const jour = /apres|suivant/.test(nomme[2]!)
      ? prochainJour(nomme[1]!, base.entiere.to, true)
      : dernierJour(nomme[1]!, addDaysIso(base.entiere.from, -1));
    return `${Number(jour.slice(8))} ${MOIS[Number(jour.slice(5, 7)) - 1]} ${jour.slice(0, 4)}`;
  }
  // « Le 12 novembre », puis « et le 13 ? » : le 13 novembre, et non celui du mois en cours (C19-287).
  const n = /^(?:et |puis )?(?:pour )?(?:le |du |au )(1er|\d{1,2})$/.exec(texte)?.[1];
  if (n && base.nature === "jour") {
    const meme = dateDe(annee(base.entiere.from), Number(base.entiere.from.slice(5, 7)), parseInt(n, 10));
    return meme && `${Number(meme.slice(8))} ${MOIS[Number(meme.slice(5, 7)) - 1]} ${meme.slice(0, 4)}`;
  }
  // « Les 7 derniers jours », « les 3 derniers mois », puis « et les 7 d'avant ? » : la même durée, juste avant (C19-367).
  const autant =
    /^(?:et |puis )?(?:pour |sur )?(?:les |des )?(\d{1,3}) (?:jours? |mois )?(?:d avant|precedents?)$/.exec(texte)?.[1];
  if (autant && base.nature === "plage") return memeDureeAvant(Number(autant), base);
  if (/(?<= |^)trimestre (?:d apres|suivant)(?= |$)/.test(texte) && base.nature === "plage") {
    const debut = addDaysIso(base.entiere.to, 1);
    const fin = monthOf(addDaysIso(monthOf(addDaysIso(monthOf(debut).to, 1)).to, 1)).to;
    const dite = (d: string) => `${Number(d.slice(8))} ${MOIS[Number(d.slice(5, 7)) - 1]} ${d.slice(0, 4)}`;
    return base.entiere.from.slice(8) === "01" && nbJours(base.entiere) > 85 && nbJours(base.entiere) < 95
      ? `du ${dite(debut)} au ${dite(fin)}`
      : null;
  }
  const m =
    /(?<= |^)(?:(jour|semaine|mois|trimestre|semestre|annee|an|celle|celui) (d avant|precedente?|d apres|suivante?)|(veille|lendemain)|(annee derniere|an dernier|annee passee|an passe))(?= |$)/.exec(
      texte,
    );
  if (!m) return null;
  const sens = /apres|suivant|lendemain/.test(m[0]) ? 1 : -1;
  const pareil =
    m[1] === "celle" || m[1] === "celui"
      ? // « Le week-end dernier », puis « et celui d'avant ? » : les mêmes jours, sept jours plus tôt.
        base.nature === "plage" && addDaysIso(base.entiere.from, 6) >= base.entiere.to
        ? "semaine"
        : base.nature
      : m[1];
  // « CA du trimestre dernier », puis « et celui d'avant ? » : le même nombre de mois entiers, juste avant (C19-444).
  const { from: du, to: au } = base.entiere;
  const longueur =
    (Number(au.slice(0, 4)) - Number(du.slice(0, 4))) * 12 + Number(au.slice(5, 7)) - Number(du.slice(5, 7)) + 1;
  const entiere =
    pareil === "plage" || (pareil === "trimestre" && longueur === 3) || (pareil === "semestre" && longueur === 6);
  if (
    entiere &&
    base.nature === "plage" &&
    sens < 0 &&
    monthOf(du).from === du &&
    monthOf(au).to === au &&
    longueur < 12
  )
    return periodeRelative(`les ${longueur} d avant`, base);
  const unite = m[3] ? "jour" : m[4] || pareil === "an" ? "annee" : pareil!;
  return decalee(unite, sens, base);
}

/**
 * Période prise quand la question n'en donne pas. Les 5 premiers jours du mois : le mois précédent entier (un mois à peine
 * commencé ne dit rien), comme l'accueil (`closedDaysPeriod`).
 */
export function periodeParDefaut(nature: "jour" | "semaine" | "mois", today: string): PeriodeLue {
  const lue = lirePeriode(
    nature === "jour"
      ? "aujourd hui"
      : nature === "semaine"
        ? "cette semaine"
        : Number(today.slice(8)) <= 5
          ? "mois dernier"
          : "ce mois",
    today,
  )!;
  return { ...lue, parDefaut: true };
}

/** Même règle que Mon argent et Budget (C19-176) : mois entiers aux mêmes dates, sinon mêmes jours de la semaine. */
function unAnAvant(p: Period): Period {
  const entiers = p.from.endsWith("-01") && addDaysIso(p.to, 1).endsWith("-01");
  return entiers ? sameYearsBack(p, 1) : { from: addDaysIso(p.from, -364), to: addDaysIso(p.to, -364) };
}

/** Les deux périodes de comparaison d'une période : la précédente de même durée, et la même un an plus tôt. */
const decaleMois = (premier: string, n: number): string => {
  const rang = Number(premier.slice(0, 4)) * 12 + Number(premier.slice(5, 7)) - 1 + n;
  return `${Math.floor(rang / 12)}-${String((rang % 12) + 1).padStart(2, "0")}-01`;
};
/** Nombre de mois civils d'une plage qui va du 1er d'un mois à la fin d'un autre ; 0 sinon. */
function moisEntiers(p: Period): number {
  if (!p.from.endsWith("-01") || monthOf(p.to).to !== p.to) return 0;
  const rang = (d: string) => Number(d.slice(0, 4)) * 12 + Number(d.slice(5, 7));
  return rang(p.to) - rang(p.from) + 1;
}
export function comparaisons(p: PeriodeLue): { avant: Period; avantDit: string; an: Period; anDit: string } {
  const decale = (n: number): Period => ({ from: addDaysIso(p.period.from, n), to: addDaysIso(p.period.to, n) });
  if (p.nature === "jour")
    return {
      avant: decale(-7),
      avantDit: `${nomJour(p.period.from)} d'avant`,
      an: decale(-364),
      anDit: `Même ${nomJour(p.period.from)}, un an avant`,
    };
  if (p.nature === "semaine")
    return { avant: decale(-7), avantDit: "Semaine d'avant", an: decale(-364), anDit: "Même semaine, un an avant" };
  if (p.nature === "mois") {
    const m = monthOf(addDaysIso(p.entiere.from, -1));
    const fin = addDaysIso(m.from, nbJours(p.period) - 1);
    return {
      // Mois en cours : les mêmes premiers jours du mois d'avant (jamais au-delà de sa fin).
      avant: p.enCours || p.arret ? { from: m.from, to: fin < m.to ? fin : m.to } : m,
      avantDit: "Mois d'avant",
      an: unAnAvant(p.period),
      anDit: "Un an avant",
    };
  }
  if (p.nature === "annee")
    return {
      avant: unAnAvant(p.period),
      avantDit: "L'année d'avant",
      an: unAnAvant(unAnAvant(p.period)),
      anDit: "Deux ans avant",
    };
  // « Le week-end dernier », « de jeudi à samedi » : les mêmes jours de la semaine, jamais un jeudi face à un samedi (C19-171).
  if (nbJours(p.period) < 7)
    return {
      avant: decale(-7),
      avantDit: "Mêmes jours, la semaine d'avant",
      an: decale(-364),
      anDit: "Mêmes jours, un an avant",
    };
  // « Le troisième trimestre » : le deuxième, et non 92 jours comptés en arrière.
  const mois = moisEntiers(p.entiere);
  if (mois > 1) {
    const from = decaleMois(p.entiere.from, -mois),
      fin = addDaysIso(p.entiere.from, -1),
      to = p.enCours || p.arret ? addDaysIso(from, nbJours(p.period) - 1) : fin;
    return {
      avant: { from, to: to < fin ? to : fin },
      avantDit: mois === 3 ? "Trimestre d'avant" : "Période d'avant",
      an: unAnAvant(p.period),
      anDit: "Un an avant",
    };
  }
  return {
    avant: previousPeriod(p.period),
    avantDit: "Période d'avant",
    an: unAnAvant(p.period),
    anDit: "Un an avant",
  };
}

/** « du 1er au 22 décembre 2026 (jours terminés) » : la période réellement calculée, toujours écrite dans la réponse. */
export function periodeTexte(p: Period): string {
  const long = (d: string, avecAn = true) =>
    `${d.slice(8) === "01" ? "1er" : String(Number(d.slice(8)))} ${MOIS_FR[Number(d.slice(5, 7)) - 1]}${avecAn ? ` ${d.slice(0, 4)}` : ""}`;
  if (p.from === p.to) return `${nomJour(p.from)} ${long(p.from)}`;
  const m = monthOf(p.from);
  if (m.from === p.from && m.to === p.to) return `${MOIS_FR[Number(p.from.slice(5, 7)) - 1]} ${p.from.slice(0, 4)}`;
  if (p.from.slice(5) === "01-01" && p.to.slice(5) === "12-31" && p.from.slice(0, 4) === p.to.slice(0, 4))
    return `année ${p.from.slice(0, 4)}`;
  if (p.from.slice(0, 7) === p.to.slice(0, 7))
    return `du ${p.from.slice(8) === "01" ? "1er" : Number(p.from.slice(8))} au ${long(p.to)}`;
  return `du ${long(p.from, p.from.slice(0, 4) !== p.to.slice(0, 4))} au ${long(p.to)}`;
}
