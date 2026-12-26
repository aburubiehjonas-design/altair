/**
 * Périodes dites en français (IA.LTAIR, v0.907) : « hier », « la semaine dernière », « du 1er au 15 novembre », « en 2025 ».
 * Règle pure sur un texte déjà passé par `normaliser`. Une période en cours s'arrête à hier (jours terminés), comme sur
 * l'accueil : une journée entamée ne se compare pas à une journée entière. Les comparaisons portent sur la même durée.
 */
import { SCHOOL_HOLIDAYS, easterSunday } from "@/lib/forecast/calendar";
import type { Period } from "@/lib/finance";
import { addDaysIso, monthOf, previousPeriod, sameYearsBack, weekOf } from "@/lib/reports/period";

const PASSE = "dernier|derniere|passe|passee|precedent|precedente|d avant";
export type Nature = "jour" | "semaine" | "mois" | "annee" | "plage";
export interface PeriodeLue {
  nature: Nature;
  /** Bornes calculées : limitées à hier quand la période est en cours. */
  period: Period;
  /** Bornes entières (la semaine complète, le mois complet) : planning, prévisions, objectifs. */
  entiere: Period;
  enCours: boolean;
  /** Jours retirés à la fin d'une période qui va jusqu'à hier : leurs ventes ne sont pas reçues. */
  arret?: number;
  /** « hier », « le mois dernier »… : ce que la personne a écrit, repris dans la réponse. */
  dit: string;
  /** Aucune période écrite : la période habituelle a été prise, et la réponse le dit. */
  parDefaut: boolean;
}

const MOIS = [
  "janvier",
  "fevrier",
  "mars",
  "avril",
  "mai",
  "juin",
  "juillet",
  "aout",
  "septembre",
  "octobre",
  "novembre",
  "decembre",
] as const;
export const MOIS_FR = [
  "janvier",
  "février",
  "mars",
  "avril",
  "mai",
  "juin",
  "juillet",
  "août",
  "septembre",
  "octobre",
  "novembre",
  "décembre",
] as const;
const JOURS = ["lundi", "mardi", "mercredi", "jeudi", "vendredi", "samedi", "dimanche"] as const;
export const JOURS_FR = JOURS;
const M = MOIS.join("|"),
  J = JOURS.join("|");
const NOMBRES: Record<string, number> = {
  un: 1,
  une: 1,
  deux: 2,
  trois: 3,
  quatre: 4,
  cinq: 5,
  six: 6,
  sept: 7,
  huit: 8,
  dix: 10,
  onze: 11,
  douze: 12,
  treize: 13,
  quatorze: 14,
  quinze: 15,
  seize: 16,
  vingt: 20,
  trente: 30,
};
const NB = `\\d{1,3}|${Object.keys(NOMBRES).join("|")}`;
const nombre = (s: string) => NOMBRES[s] ?? Number(s);

const p2 = (n: number) => String(n).padStart(2, "0");
const annee = (d: string) => Number(d.slice(0, 4));
/** « Semaine 3 jours » : le nombre compte autre chose, ce n'est pas un numéro de semaine. */
const COMPTE =
  "(?:\\d|jours?|heures?|h|fois|couverts?|clients?|personnes?|salariee?s?|serveu\\w+|services?|%|€|euros?|kg|litres?|janvier|fevrier|mars|avril|mai|juin|juillet|aout|septembre|octobre|novembre|decembre)";
/** Rang du jour dans la semaine : 0 = lundi. */
export const rangJour = (d: string) => (new Date(`${d}T00:00:00Z`).getUTCDay() + 6) % 7;
export const nomJour = (d: string) => JOURS[rangJour(d)]!;

/** Date réelle ou null (31 février). */
function dateDe(y: number, m: number, d: number): string | null {
  const s = `${String(y).padStart(4, "0")}-${p2(m)}-${p2(d)}`;
  const x = new Date(`${s}T00:00:00Z`);
  return Number.isNaN(x.getTime()) || x.toISOString().slice(0, 10) !== s ? null : s;
}

export const nbJours = (p: Period) =>
  Math.round((Date.parse(`${p.to}T00:00:00Z`) - Date.parse(`${p.from}T00:00:00Z`)) / 86_400_000) + 1;

/** Date écrite : « 15/11 », « 15/11/2026 », « 15 novembre », « 1er novembre 2025 », « 15 ». */
const DATE = `(?:(\\d{1,2})/(\\d{1,2})(?:/(\\d{2,4}))?|(1er|\\d{1,2}) (${M})(?: (20\\d\\d))?)`;

/** Sans année écrite : la date la plus proche dans le sens demandé (passé pour un bilan, futur pour une prévision). */
function lireDate(g: readonly (string | undefined)[], today: string, futur: boolean): string | null {
  const [d1, m1, y1, d2, m2, y2] = g;
  const day = d1 ? Number(d1) : d2 === "1er" ? 1 : Number(d2);
  const month = m1 ? Number(m1) : MOIS.indexOf(m2 as (typeof MOIS)[number]) + 1;
  const y = y1 ?? y2;
  if (y) return dateDe(y.length === 2 ? 2000 + Number(y) : Number(y), month, day);
  const ici = dateDe(annee(today), month, day);
  if (!ici) return null;
  if (futur) return ici < today ? dateDe(annee(today) + 1, month, day) : ici;
  return ici > today ? dateDe(annee(today) - 1, month, day) : ici;
}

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

/** « Le 24 décembre de l'an dernier » : la date sans année prend celle de l'an dernier. */
const AN_DERNIER = / (?:(?:de |d )?l )?(?:an|annee) (?:dernier|derniere|passe|passee|precedente?)(?= |$)/;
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

export function lirePeriode(texte: string, today: string, futur = false): PeriodeLue | null {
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
  let m: RegExpExecArray | null;
  const plage = (from: string, to: string) => faire("plage", { from, to }, `du ${frCourt(from)} au ${frCourt(to)}`);
  /** Le mois nommé, déjà commencé pour un bilan, à venir pour une prévision. */
  const moisNomme = (nom: string, y?: string): Period => {
    const n = MOIS.indexOf(nom as (typeof MOIS)[number]) + 1,
      ici = Number(today.slice(5, 7));
    const an = y ? Number(y) : annee(today) + (futur ? (n < ici ? 1 : 0) : n > ici ? -1 : 0);
    return monthOf(`${an}-${p2(n)}-01`);
  };

  // « De septembre à novembre », « entre janvier et mars », « juillet août » : tous ces mois, et non le premier.
  m =
    has(
      `(?:de |d |du mois de |du mois d |entre |depuis )(?:debut |fin )?(${M})(?: (20\\d\\d))? (?:a|et|au mois de|jusqu a|jusqu en) (?:fin |debut )?(${M})(?: (20\\d\\d))?`,
    ) ?? has(`(${M})(?: (20\\d\\d))?(?: (?:${M}))? (?:a |au |jusqu a |jusqu en )?(${M})(?: (20\\d\\d))?`);
  if (m && m[1] !== m[3]) {
    const fin = moisNomme(m[3]!, m[4]);
    let debut = moisNomme(m[1]!, m[2] ?? m[4]);
    if (debut.from > fin.from && !m[2]) debut = monthOf(`${annee(fin.from) - 1}${debut.from.slice(4)}`);
    if (debut.from < fin.from) return plage(debut.from, fin.to);
  }
  // « D'octobre à aujourd'hui », « septembre jusqu'à maintenant ».
  m = has(`(${M})(?: (20\\d\\d))? (?:jusqu )?a (?:aujourd hui|maintenant|ce jour|hier)`);
  if (m && !futur && moisNomme(m[1]!, m[2]).from <= today) return plage(moisNomme(m[1]!, m[2]).from, today);
  // « Pendant les vacances de Noël » : les dates officielles, celles des trois zones réunies quand elles diffèrent.
  m = has(
    "vacances (?:de |d |du |des |de la |de l )?(noel|toussaint|fevrier|hiver|paques|printemps|ete)(?: (20\\d\\d|dernieres?|passees?|l an dernier|l annee derniere))?",
  );
  if (m) {
    const nom = { fevrier: "hiver", paques: "printemps" }[m[1]!] ?? m[1]!;
    const an = /^20/.test(m[2] ?? "") ? m[2]! : null;
    const parAnnee = new Map<string, Period>();
    for (const v of SCHOOL_HOLIDAYS) {
      if (
        !v.label
          .normalize("NFD")
          .replace(/[^a-zA-Z ']/g, "")
          .toLowerCase()
          .endsWith(nom)
      )
        continue;
      const cle = v.from.slice(0, 4),
        deja = parAnnee.get(cle);
      parAnnee.set(cle, {
        from: deja && deja.from < v.from ? deja.from : v.from,
        to: deja && deja.to > v.to ? deja.to : v.to,
      });
    }
    const toutes = [...parAnnee.values()].sort((a, b) => a.from.localeCompare(b.from));
    const passees = toutes.filter((v) => v.from < today);
    const lues = an
      ? toutes.find((v) => v.from.startsWith(an))
      : futur
        ? toutes.find((v) => v.to >= today)
        : // « L'an dernier » pendant ces vacances : celles d'avant.
          passees.at(m[2] && passees.at(-1)!.to >= today ? -2 : -1);
    if (lues) return plage(lues.from, lues.to);
  }
  // « Entre Noël et le jour de l'an » : la dernière fois, ou la prochaine pour une prévision.
  if (
    has(
      "(?:entre|de) (?:le )?noel (?:et|a|au) (?:le |la )?(?:nouvel an|jour de l an|reveillon|saint sylvestre|1er janvier)",
    )
  ) {
    const y = annee(today) - (futur || `${annee(today)}-12-25` <= today ? 0 : 1);
    return plage(`${y}-12-25`, `${y + 1}-01-01`);
  }
  // « Du mardi au jeudi de la semaine dernière » : ces jours-là, et non le seul jeudi.
  const SEMAINE_DITE = `(?:la semaine (?:(${PASSE})|(prochaine|suivante|qui vient|d apres))|cette semaine)`;
  m = has(
    `(?:(?:de|du|le|entre) )?(${J})s? (?:au|a|et|jusqu au|jusqu a)(?: le)? (${J})s? (?:de |pour )?${SEMAINE_DITE}`,
  );
  if (m && JOURS.indexOf(m[1] as (typeof JOURS)[number]) < JOURS.indexOf(m[2] as (typeof JOURS)[number])) {
    const lundi = weekOf(addDaysIso(today, m[3] ? -7 : m[4] ? 7 : 0)).from;
    const le = (nom: string) => addDaysIso(lundi, (JOURS as readonly string[]).indexOf(nom));
    return plage(le(m[1]!), le(m[2]!));
  }
  // « Le lundi de la semaine dernière » : ce lundi-là, et non le dernier lundi passé.
  m = has(
    `(${JOURS.join("|")}) (?:de )?(?:la semaine (?:(${PASSE})|(prochaine|suivante|qui vient|d apres))|cette semaine)`,
  );
  if (m) {
    const lundi = weekOf(addDaysIso(today, m[2] ? -7 : m[3] ? 7 : 0)).from;
    return jour(
      addDaysIso(lundi, (JOURS as readonly string[]).indexOf(m[1]!)),
      `le ${m[1]} de ${m[2] ? "la semaine dernière" : m[3] ? "la semaine prochaine" : "cette semaine"}`,
    );
  }
  // « La semaine de Noël », « la semaine avant Noël ».
  m = has("semaine (?:de |d )?(avant |apres )?noel(?: (20\\d\\d))?");
  if (m) {
    const y = m[2]
      ? Number(m[2])
      : annee(today) - (futur || (weekOf(`${annee(today)}-12-25`).from <= today && !AN_DERNIER.test(texte)) ? 0 : 1);
    const s = weekOf(addDaysIso(`${y}-12-25`, m[1] === "avant " ? -7 : m[1] ? 7 : 0));
    return faire("semaine", s, `la semaine du ${frCourt(s.from)}`);
  }
  // La fête des mères : dernier dimanche de mai, ou premier de juin si c'est la Pentecôte. Celle des pères : 3e de juin.
  m = has("fete des (meres?|peres?)(?: (20\\d\\d))?");
  if (m) {
    const dimanche = (d: string) => addDaysIso(d, -((rangJour(d) + 1) % 7));
    const le = (y: number) => {
      if (m![1]!.startsWith("p")) return dimanche(`${y}-06-21`);
      const mai = dimanche(`${y}-05-31`);
      return mai === addDaysIso(easterSunday(y), 49) ? addDaysIso(mai, 7) : mai;
    };
    let y = m[2] ? Number(m[2]) : annee(today);
    if (!m[2]) {
      if (AN_DERNIER.test(texte)) y -= 1;
      else if (futur) y += le(y) < today ? 1 : 0;
      else y -= le(y) > today ? 1 : 0;
    }
    return jour(le(y), fr(le(y)));
  }
  // Pâques, l'Ascension et la Pentecôte changent de date chaque année.
  m = has("(paques|ascension|pentecote)(?: (20\\d\\d))?");
  if (m) {
    const lundi = has("lundi de (?:paques|pentecote)") ? 1 : 0;
    const le = (y: number) => addDaysIso(easterSunday(y), { paques: 0, ascension: 39, pentecote: 49 }[m![1]!]! + lundi);
    let y = m[2] ? Number(m[2]) : annee(today);
    if (!m[2]) {
      if (AN_DERNIER.test(texte)) y -= 1;
      else if (futur) y += le(y) < today ? 1 : 0;
      else y -= le(y) > today ? 1 : 0;
    }
    // Le pont de l'Ascension : du jeudi au dimanche.
    if (has("pont") && m[1] === "ascension") return plage(le(y), addDaysIso(le(y), 3));
    return jour(le(y), fr(le(y)));
  }
  // « Depuis la rentrée », « depuis un mois », « depuis Noël dernier » : de là jusqu'à aujourd'hui.
  m = has("depuis (.+)");
  if (m && !futur) {
    const n = new RegExp(`^(${NB}) (jour|semaine|mois|an)s?(?: |$)`).exec(m[1]!);
    if (n && nombre(n[1]!) >= 1 && nombre(n[1]!) <= 366) {
      const x = nombre(n[1]!);
      let from = addDaysIso(today, -x * (n[2] === "semaine" ? 7 : 1));
      if (n[2] === "mois" || n[2] === "an") {
        const rang = annee(today) * 12 + Number(today.slice(5, 7)) - 1 - x * (n[2] === "an" ? 12 : 1);
        const debut = `${Math.floor(rang / 12)}-${p2((rang % 12) + 1)}-01`;
        // Le 31 mars, « depuis un mois » part du 28 février.
        from = dateDe(annee(debut), (rang % 12) + 1, Number(today.slice(8))) ?? monthOf(debut).to;
      }
      return plage(from, today);
    }
    if (/^(?:la )?rentree(?: |$)/.test(m[1]!)) return plage(moisNomme("septembre").from, today);
    if (!/^(?:hier|quand|combien|toujours|l ouverture|le debut(?= |$)(?! (?:de|du|d) )|que|qu) ?/.test(m[1]!)) {
      const de = lirePeriode(m[1]!, today);
      if (de && de.entiere.from <= today) return plage(de.entiere.from, today);
    }
  }
  // « Jusqu'à fin novembre » : depuis le début de la même année.
  m = has("jusqu (?:a|au|en) (?:la |le |l )?(.+)");
  if (m && !futur && !has("depuis|du|entre")) {
    const a = lirePeriode(m[1]!, today);
    if (a && a.nature !== "jour" && a.entiere.to < today) return plage(`${annee(a.entiere.to)}-01-01`, a.entiere.to);
  }
  // « La première semaine de décembre », « la deuxième quinzaine de novembre », « mi-novembre ».
  const DU_MOIS = `(?:(?:de |du mois de |d |du mois d )?(${M})(?: (20\\d\\d))?|du (mois dernier|mois))`;
  const leMois = (nom?: string, y?: string, dit?: string) =>
    nom ? moisNomme(nom, y) : monthOf(dit === "mois" ? today : addDaysIso(monthOf(today).from, -1));
  m = has(
    `(premiere|1ere|deuxieme|seconde|2e|2eme|troisieme|3e|3eme|quatrieme|4e|4eme|derniere) (semaine|quinzaine) ${DU_MOIS}`,
  );
  if (m) {
    const { from, to } = leMois(m[3], m[4], m[5]);
    const rang = { p: 0, "1": 0, d: 1, s: 1, "2": 1, t: 2, "3": 2, q: 3, "4": 3 }[m[1]![0]!]!;
    const fin = m[1] === "derniere";
    if (m[2] === "quinzaine")
      return fin || rang > 0 ? plage(addDaysIso(from, 15), to) : plage(from, addDaysIso(from, 14));
    return fin ? plage(addDaysIso(to, -6), to) : plage(addDaysIso(from, rang * 7), addDaysIso(from, rang * 7 + 6));
  }
  // « Les 10 premiers jours de décembre », « les trois premiers mois de l'année ».
  m = has(`(${NB}) premiere?s (jour|semaine)s? ${DU_MOIS}`);
  if (m && nombre(m[1]!) >= 1) {
    const { from, to } = leMois(m[3], m[4], m[5]);
    const n = nombre(m[1]!) * (m[2] === "semaine" ? 7 : 1);
    return plage(from, addDaysIso(from, n - 1) < to ? addDaysIso(from, n - 1) : to);
  }
  m = has(`(${NB}) premiere?s mois (?:de |d )(?:l |cette )?(?:annee|(20\\d\\d))`);
  if (m && nombre(m[1]!) >= 1 && nombre(m[1]!) <= 12) {
    const y = m[2] ? Number(m[2]) : annee(today) - (AN_DERNIER.test(texte) ? 1 : 0);
    return plage(`${y}-01-01`, monthOf(`${y}-${p2(nombre(m[1]!))}-01`).to);
  }
  // « Les 10 derniers jours de novembre » : la fin de ce mois, et non les 10 jours avant aujourd'hui.
  m = has(`(${NB}) derniere?s (jour|semaine)s? ${DU_MOIS}`) ?? has(`derniere?s (${NB}) (jour|semaine)s? ${DU_MOIS}`);
  if (m && nombre(m[1]!) >= 1) {
    const { from, to } = leMois(m[3], m[4], m[5]);
    const debut = addDaysIso(to, 1 - nombre(m[1]!) * (m[2] === "semaine" ? 7 : 1));
    return plage(debut > from ? debut : from, to);
  }
  // « Le premier week-end de décembre » : celui dont le samedi est dans le mois.
  m = has(`(premier|1er|deuxieme|2e|2eme|troisieme|3e|3eme|quatrieme|4e|4eme|dernier) week end ${DU_MOIS}`);
  if (m) {
    const { from, to } = leMois(m[2], m[3], m[4]);
    const rang = { p: 0, "1": 0, d: 1, "2": 1, t: 2, "3": 2, q: 3, "4": 3 }[m[1]![0]!]!;
    const samedi =
      m[1] === "dernier" ? dernierJour("samedi", to) : addDaysIso(prochainJour("samedi", from, false), 7 * rang);
    return plage(samedi, addDaysIso(samedi, 1));
  }
  // « Le premier samedi de décembre », « le dernier dimanche de novembre ».
  m = has(`(premier|deuxieme|troisieme|quatrieme|dernier) (${J}) ${DU_MOIS}`);
  if (m) {
    const { from, to } = leMois(m[3], m[4], m[5]);
    const rang = ["premier", "deuxieme", "troisieme", "quatrieme"].indexOf(m[1]!);
    const d = rang < 0 ? dernierJour(m[2]!, to) : addDaysIso(prochainJour(m[2]!, from, false), 7 * rang);
    return jour(d, fr(d));
  }
  if (has("avant derniere semaine")) {
    const s = weekOf(addDaysIso(today, -14));
    return faire("semaine", s, `la semaine du ${frCourt(s.from)}`);
  }
  // Des mots vagues : la réponse écrit les dates retenues.
  if (!futur) {
    if (has("(?:la |cette )?derniere quinzaine"))
      return faire("plage", { from: addDaysIso(today, -15), to: hier }, "les 15 derniers jours");
    if (has("(?:ces |les )derniers jours"))
      return faire("plage", { from: addDaysIso(today, -7), to: hier }, "les 7 derniers jours");
    if (has("(?:ces |les )dernieres semaines"))
      return faire("plage", { from: addDaysIso(today, -28), to: hier }, "les 28 derniers jours");
    if (has("(?:ces |les )derniers mois"))
      return faire(
        "plage",
        { from: monthOf(addDaysIso(monthOf(today).from, -62)).from, to: addDaysIso(monthOf(today).from, -1) },
        "les derniers mois entiers",
      );
    if (has("fin du mois dernier")) {
      const x = monthOf(addDaysIso(monthOf(today).from, -1));
      return plage(addDaysIso(x.from, 20), x.to);
    }
  }
  m = has(`(debut|mi|fin|milieu)(?: du mois)?(?: de| d)? (${M})(?: (20\\d\\d))?`);
  if (m && !futur) {
    const { from, to } = moisNomme(m[2]!, m[3]);
    const [de, a] =
      m[1] === "debut"
        ? [from, addDaysIso(from, 9)]
        : m[1] === "fin"
          ? [addDaysIso(from, 20), to]
          : [addDaysIso(from, 10), addDaysIso(from, 19)];
    // « Mi-décembre » le 24 décembre : ces dix jours sont déjà passés, même si le mois ne l'est pas.
    if (a < today) return plage(de, a);
  }
  // Une saison : la plus récente déjà commencée, ou la prochaine pour une prévision.
  m = has(
    "(?:l |cet |cette |au |le |ce |en |d |du |ca |ventes |couverts )(ete|hiver|printemps|automne)(?: (20\\d\\d))?(?! (?:prochain|meteo))",
  );
  if (m && !has("(?:a|ont|avait|avoir|aurait) ete")) {
    const [de, a] = {
      printemps: ["03-20", "06-20"],
      ete: ["06-21", "09-21"],
      automne: ["09-22", "12-20"],
      hiver: ["12-21", "03-19"],
    }[m[1] as "ete" | "hiver" | "printemps" | "automne"] as [string, string];
    const de1 = (y: number): Period => ({ from: `${y}-${de}`, to: `${a < de ? y + 1 : y}-${a}` });
    let y = m[2] ? Number(m[2]) : annee(today);
    if (!m[2]) {
      // « Cet été », quelques mois après : celui qui vient de passer, même pour des absences.
      if (futur) y += de1(y).to < today && !(m[0].startsWith(" cet") && addDaysIso(de1(y).to, 183) >= today) ? 1 : 0;
      else y -= de1(y).from > today ? 1 : 0;
      // « L'été dernier » en juillet, « l'hiver dernier » en décembre : celui d'avant, pas celui qui commence.
      if (!futur && has("(?:ete|hiver|printemps|automne) (?:dernier|passe|precedent)") && de1(y).to >= today) y -= 1;
    }
    return plage(de1(y).from, de1(y).to);
  }
  // « Semaines 47 et 48 », « S47 à S49 » : toutes ces semaines, et non la dernière nommée.
  m = has(
    "semaines? (\\d{1,2})(?: (20\\d\\d))?(?: (?:a|au|et|jusqu a))?(?: la)?(?: semaine)? (\\d{1,2})(?: (?:de |en )?(20\\d\\d))?(?= $)",
  );
  // « Entre les semaines 40 et 44 on a fait combien » : le numéro est lu au milieu de la phrase aussi.
  m ??= has(
    `semaines? (\\d{1,2})(?: (20\\d\\d))? (?:a|au|et|jusqu a)(?: la)?(?: semaine)? (\\d{1,2})(?: (?:de |en )?(20\\d\\d))?(?! ${COMPTE})`,
  );
  if (m && [m[1], m[3]].every((n) => Number(n) >= 1 && Number(n) <= 53) && Number(m[1]) < Number(m[3])) {
    const du = (y: number, n: string) => addDaysIso(weekOf(`${y}-01-04`).from, (Number(n) - 1) * 7);
    const dite = m[4] ?? m[2];
    let y = dite ? Number(dite) : annee(today);
    if (!dite && !futur && du(y, m[1]!) > today) y -= 1;
    if (!dite && futur && addDaysIso(du(y, m[3]!), 6) < today) y += 1;
    return plage(du(y, m[1]!), addDaysIso(du(y, m[3]!), 6));
  }
  // « La semaine 48 » : numéro de semaine du calendrier.
  // Écrite au milieu de la phrase aussi (« en semaine 47 on a fait combien ») ; « semaine 3 jours » compte des jours.
  m =
    has(
      `(?<!(?:cette|une|par|chaque|\\d) )semaine (?:numero |no |n )?(\\d{1,2})(?: (?:de |en )?(20\\d\\d))?(?! ${COMPTE})`,
    ) ?? has("semaine (?:numero |no |n )?(\\d{1,2})(?: (?:de |en )?(20\\d\\d))?(?= $)");
  if (m && Number(m[1]) >= 1 && Number(m[1]) <= 53) {
    const lundi = (y: number) => addDaysIso(weekOf(`${y}-01-04`).from, (Number(m![1]) - 1) * 7);
    // « La semaine 50 de l'an dernier » : l'année est dite en mots, et non la dernière semaine 50 passée.
    const enMots = has(
      `semaine (?:numero |no |n )?${m[1]} (?:de |en )?(?:(?:l )?(?:an|annee) (dernier|derniere|passee?|precedente?|d avant)|(cette annee))`,
    );
    const dite = m[2] ? Number(m[2]) : enMots ? annee(today) - (enMots[1] ? 1 : 0) : null;
    let y = dite ?? annee(today);
    if (!dite && !futur && lundi(y) > today) y -= 1;
    // « Prévision semaine 2 » en décembre : celle de janvier prochain.
    if (!dite && futur && addDaysIso(lundi(y), 6) < today) y += 1;
    return faire("semaine", weekOf(lundi(y)), `la semaine ${m[1]} de ${y}`);
  }
  // « Il y a un an jour pour jour » : cette date, un an plus tôt.
  if (has("(?:il y a )?(?:un|1) an jour pour jour|jour pour jour (?:il y a )?(?:un|1) an")) {
    const x = sameYearsBack({ from: today, to: today }, 1).to;
    return jour(x, fr(x));
  }
  // « Il y a deux semaines » : cette semaine-là. « Il y a 3 jours » : ce jour-là.
  m = has(`il y a (${NB}) (jour|semaine|mois|an)s?(?! (?:de|d|que) )`);
  if (m && nombre(m[1]!) >= 1 && nombre(m[1]!) <= 366) {
    const n = nombre(m[1]!);
    if (m[2] === "jour") return jour(addDaysIso(today, -n), fr(addDaysIso(today, -n)));
    if (m[2] === "semaine") {
      const s = weekOf(addDaysIso(today, -7 * n));
      return faire("semaine", s, `la semaine du ${frCourt(s.from)}`);
    }
    const rang = annee(today) * 12 + Number(today.slice(5, 7)) - 1 - n * (m[2] === "an" ? 12 : 1);
    const mois = monthOf(`${Math.floor(rang / 12)}-${p2((rang % 12) + 1)}-01`);
    return faire("mois", mois, `${MOIS_FR[rang % 12]} ${Math.floor(rang / 12)}`);
  }
  // « Le même mois l'an dernier ».
  if (has("meme mois (?:de |que )?(?:l )?(?:an|annee) (?:dernier|derniere|passe|passee|d avant|precedente?)")) {
    const x = monthOf(`${annee(today) - 1}${today.slice(4, 8)}01`);
    return faire("mois", x, `${MOIS_FR[Number(today.slice(5, 7)) - 1]} ${annee(today) - 1}`);
  }
  // « L'année dernière à la même date » (CA15-50) : du 1er janvier à hier, un an plus tôt, et non l'année entière.
  if (
    has(
      "(?:an|annee) (?:dernier|derniere|passe|passee|d avant|precedente?) (?:a |au )?(?:(?:la |cette |une )?(?:meme|pareille) (?:date|epoque|periode|moment)|meme moment|ce stade|ce jour)",
    )
  )
    return plage(`${annee(hier) - 1}-01-01`, sameYearsBack({ from: hier, to: hier }, 1).to);
  // « La même période l'an dernier » : le mois en cours jusqu'à hier, un an plus tôt.
  if (
    has(
      "meme (?:periode|epoque|date)s? (?:de |que )?(?:l )?(?:an|annee) (?:dernier|derniere|passe|passee|d avant|precedente?)",
    )
  ) {
    const debut = monthOf(hier).from;
    return plage(`${annee(debut) - 1}${debut.slice(4)}`, sameYearsBack({ from: debut, to: hier }, 1).to);
  }
  if (has("meme semaine (?:de |que )?(?:l )?(?:an|annee) (?:dernier|derniere|passe|passee|d avant|precedente?)")) {
    const s = weekOf(addDaysIso(today, -364));
    return faire("semaine", s, `la semaine du ${frCourt(s.from)}`);
  }
  // « Le week-end du 12 décembre » : le samedi et le dimanche.
  m = has(`week end du(?: samedi| dimanche)? ${DATE}`);
  if (m) {
    const d = lireDate(m.slice(1, 7), today, futur);
    if (d) return plage(addDaysIso(weekOf(d).from, 5), weekOf(d).to);
  }
  // « Les trois derniers samedis » : du premier au dernier de ces jours.
  m = has(`(${NB}) derniers (${J})s`);
  if (m && nombre(m[1]!) >= 1 && nombre(m[1]!) <= 52) {
    const d = dernierJour(m[2]!, hier);
    return plage(addDaysIso(d, -7 * (nombre(m[1]!) - 1)), d);
  }
  // « Du 1 au 15 » : les jours du mois en cours, ou du mois d'avant s'ils sont encore à venir.
  m = has("du (1er|[12]?\\d|3[01]) au ([12]?\\d|3[01])(?= $)");
  if (m) {
    const [a, b] = [m[1] === "1er" ? 1 : Number(m[1]), Number(m[2])];
    let mois = monthOf(today).from;
    if (!futur && Number(today.slice(8)) < a) mois = monthOf(addDaysIso(mois, -1)).from;
    const de = dateDe(annee(mois), Number(mois.slice(5, 7)), a),
      au = dateDe(annee(mois), Number(mois.slice(5, 7)), b);
    if (de && au && a < b) return plage(de, au);
  }
  if (has("nuit derniere")) return jour(hier, "hier");

  // « Dans 10 jours » : ce jour-là. « Dans 3 mois » : d'aujourd'hui jusqu'à cette date.
  m = has("(?:dans|d ici) (\\d{1,3}|un|une|deux|trois|six) (jours?|semaines?|mois)");
  if (m && !has("(?:dans|d ici) \\w+ (?:jours?|semaines?|mois) (?:qui|dernier|passe)")) {
    const n = Number({ un: 1, une: 1, deux: 2, trois: 3, six: 6 }[m[1]!] ?? m[1]);
    const mois = m[2] === "mois";
    const fin = addDaysIso(today, n * (mois ? 30 : m[2]!.startsWith("semaine") ? 7 : 1) - (mois ? 1 : 0));
    if (n > 0 && n * (mois ? 30 : 1) <= 400)
      return mois ? faire("plage", { from: today, to: fin }, `les ${n * 30} prochains jours`) : jour(fin, fr(fin));
  }

  // « Le premier trimestre », « le T2 2025 », « le second semestre » : le plus récent déjà commencé, ou l'année dite.
  const RANGS: readonly (readonly [string, number])[] = [
    ["premier|1er|1ere|1", 1],
    ["deuxieme|second|seconde|2e|2eme|2nd|2", 2],
    ["troisieme|3e|3eme|3", 3],
    ["quatrieme|4e|4eme|4", 4],
  ];
  for (const [mots, n] of RANGS) {
    const t = has(`(?:${mots}) trimestre|trimestre ${n}|t${n}|q${n}`),
      s = n < 3 && has(`(?:${mots}) semestre|semestre ${n}|s${n} 20\\d\\d`);
    if (!t && !s) continue;
    const debut = (y: number) => `${y}-${p2(t ? n * 3 - 2 : n * 6 - 5)}-01`;
    const dite = has("(20\\d\\d)");
    let y = dite ? Number(dite[1]) : annee(today);
    if (!dite) {
      if (has("(?:annee|an) (?:derniere|dernier|passee|passe|precedente)")) y -= 1;
      else if (futur && monthOf(addDaysIso(debut(y), t ? 80 : 170)).to < today) y += 1;
      else if (!futur && debut(y) > today) y -= 1;
    }
    const nom = n === 1 ? "1er" : `${n}e`;
    return faire(
      "plage",
      { from: debut(y), to: monthOf(addDaysIso(debut(y), t ? 80 : 170)).to },
      `le ${nom} ${t ? "trimestre" : "semestre"} ${y}`,
    );
  }

  // Plages : « du 1er au 15 novembre », « entre le 01/11 et le 15/11 », « depuis le 3 décembre ».
  // « 1/12 au 15/12 », « 01/12 15/12 » : les deux dates sans « du » ni « entre » aussi.
  m = has(`(?:(?:du|de|entre)(?: le)? )?${DATE}(?: (?:au|a|et|jusqu au))?(?: le)? ${DATE}`);
  if (m) {
    const a = lireDate(m.slice(1, 7), today, futur),
      b = lireDate(m.slice(7, 13), today, futur);
    if (a && b) {
      // « du 20 décembre au 5 janvier » : le début est l'année d'avant quand il tomberait après la fin.
      const from = a > b && !m[3] && !m[6] ? dateDe(annee(a) - 1, Number(a.slice(5, 7)), Number(a.slice(8))) : a;
      if (from && from <= b) return faire("plage", { from, to: b }, `du ${frCourt(from)} au ${frCourt(b)}`);
    }
  }
  m = has(`(?:du|de|entre)(?: le)? (1er|\\d{1,2}) (?:au|a|et)(?: le)? ${DATE}`);
  if (m) {
    const b = lireDate(m.slice(2, 8), today, futur);
    const a = b && dateDe(annee(b), Number(b.slice(5, 7)), m[1] === "1er" ? 1 : Number(m[1]));
    if (a && b && a <= b) return faire("plage", { from: a, to: b }, `du ${frCourt(a)} au ${frCourt(b)}`);
  }
  m = has(`depuis(?: le)? ${DATE}`);
  if (m) {
    const a = lireDate(m.slice(1, 7), today, false);
    if (a && a <= today) return faire("plage", { from: a, to: today }, `depuis le ${frCourt(a)}`);
  }
  m = has(`depuis (${J})`);
  if (m) {
    const a = dernierJour(m[1]!, today);
    return faire("plage", { from: a, to: today }, `depuis ${m[1]}`);
  }

  // « Les 15 prochains jours », « 3 prochains mois » : à partir d'aujourd'hui.
  m = has(`(${NB}) (?:prochaine?s?) (jour|semaine|mois)s?`) ?? has(`(?:prochaine?s?) (${NB}) (jour|semaine|mois)s?`);
  if (m) {
    const n = nombre(m[1]!);
    const jours = n * (m[2] === "mois" ? 30 : m[2] === "semaine" ? 7 : 1);
    if (n >= 1 && jours <= 400)
      return faire("plage", { from: today, to: addDaysIso(today, jours - 1) }, `les ${jours} prochains jours`);
  }

  // « 7 derniers jours », « les 3 derniers mois », « deux dernières semaines ».
  m = has(`(${NB}) (?:dernier|derniere|derniers|dernieres) (jour|semaine|mois)s?`);
  if (!m) m = has(`(?:dernier|derniere|derniers|dernieres) (${NB}) (jour|semaine|mois)s?`);
  // « Sur 6 mois », « en trois semaines » : les derniers, comme « les 6 derniers mois ».
  if (!m) m = has(`(?:sur|depuis) (?:les )?(${NB}) (jour|semaine|mois)s?`);
  if (m) {
    const n = nombre(m[1]!);
    if (n >= 1 && n <= 366) {
      if (m[2] === "jour") return faire("plage", { from: addDaysIso(today, -n), to: hier }, `les ${n} derniers jours`);
      if (m[2] === "semaine" && n <= 52) {
        const lundi = weekOf(today).from;
        return faire(
          "plage",
          { from: addDaysIso(lundi, -7 * n), to: addDaysIso(lundi, -1) },
          n === 1 ? "la semaine dernière" : `les ${n} dernières semaines entières`,
        );
      }
      if (m[2] === "mois" && n <= 36) {
        let from = monthOf(today).from;
        const to = addDaysIso(from, -1);
        for (let i = 0; i < n; i++) from = monthOf(addDaysIso(from, -1)).from;
        return faire(
          n === 1 ? "mois" : "plage",
          { from, to },
          n === 1 ? "le mois dernier" : `les ${n} derniers mois entiers`,
        );
      }
    }
  }

  // Jour nommé ou relatif.
  if (has("avant hier")) return jour(addDaysIso(today, -2), "avant-hier");
  if (has("apres demain")) return jour(addDaysIso(today, 2), "après-demain");
  m = has(`semaine du(?: lundi)? ${DATE}`);
  if (m) {
    const d = lireDate(m.slice(1, 7), today, futur);
    if (d) return faire("semaine", weekOf(d), `la semaine du ${frCourt(weekOf(d).from)}`);
  }
  m = has(`(?:le )?${DATE}`);
  if (m) {
    const d = lireDate(m.slice(1, 7), today, futur);
    if (d) return jour(d, fr(d));
  }

  // « Combien on fera le 31 » : le jour du mois seul, le plus proche dans le sens demandé.
  m = has(
    "(?:le|du) (1er|[12]?\\d|3[01])(?! (?:heures?|h|mois|jours?|semaines?|ans?|euros?|dernier\\w*|premier\\w*)(?= ))",
  );
  if (m) {
    const n = m[1] === "1er" ? 1 : Number(m[1]);
    let debut = monthOf(today).from;
    for (let i = 0; i < 3; i++) {
      const d = dateDe(annee(debut), Number(debut.slice(5, 7)), n);
      if (d && (futur ? d >= today : d <= today)) return jour(d, fr(d));
      debut = futur ? addDaysIso(monthOf(debut).to, 1) : monthOf(addDaysIso(debut, -1)).from;
    }
  }

  // « De tous les temps », « depuis l'ouverture » : trois ans et l'année en cours, et la réponse écrit cette période.
  if (has("tous les temps|depuis (?:toujours|l ouverture|le debut(?! (?:de|du|d)(?= )))"))
    return faire(
      "plage",
      { from: `${annee(today) - 3}-01-01`, to: today },
      `depuis le 1er janvier ${annee(today) - 3}`,
    );
  // « Le même jour de l'an dernier » : le même jour de la semaine, 52 semaines avant.
  if (has("meme jour (?:de )?(?:l )?(?:an|annee) (?:dernier|derniere|passe|passee)"))
    return jour(addDaysIso(today, -364), "le même jour de la semaine, un an avant");

  const fete = has("reveillon de noel")
    ? "24 decembre"
    : has("noel")
      ? "25 decembre"
      : has("saint sylvestre|reveillons?")
        ? "31 decembre"
        : has("saint valentin")
          ? "14 fevrier"
          : has("fete de la musique")
            ? "21 juin"
            : has("halloween")
              ? "31 octobre"
              : has("nouvel an|(?<!(?:meilleur|pire|meme) )jour de l an(?! (?:dernier|passe|precedent))")
                ? "1er janvier"
                : null;
  if (fete) {
    const [d, mois] = fete.split(" ");
    // « Noël 2025 », « le réveillon l'an dernier ».
    const an = has("(?:noel|reveillon|sylvestre|an|valentin|musique|halloween) (?:de )?(20\\d\\d)")?.[1];
    const passe = has("(?:l )?(?:annee|an) (?:derniere|dernier|passee|passe)")
      ? String(annee(today) - 1)
      : has("cette annee")
        ? String(annee(today))
        : undefined;
    const x = lireDate([undefined, undefined, undefined, d, mois, an ?? passe], today, futur);
    if (x) return jour(x, fr(x));
  }

  // Mois nommé, avec ou sans année : le plus récent, ou le prochain pour une prévision.
  m = has(`(${M})(?: (20\\d\\d))?(?: (dernier|prochain))?`);
  if (m) {
    const idx = MOIS.indexOf(m[1] as (typeof MOIS)[number]) + 1;
    let y = m[2] ? Number(m[2]) : annee(today);
    const anPasse = !m[2] && has("(?:de |en |sur )?(?:l )?(?:annee|an) (?:derniere|dernier|passee|passe|precedente)");
    if (anPasse) y = annee(today) - 1;
    else if (!m[2]) {
      const mois = Number(today.slice(5, 7));
      if (futur || m[3] === "prochain") y += idx < mois ? 1 : 0;
      else y -= idx > mois ? 1 : 0;
    }
    return faire("mois", monthOf(`${y}-${p2(idx)}-01`), `${MOIS_FR[idx - 1]} ${y}`);
  }

  if (has("(?:ce |le |du |au |les )?week end(?:s)?")) {
    const lundi = weekOf(today).from;
    const dernier = has("week end (?:dernier|passe|precedent)");
    const prochain = has("week end prochain");
    // Du lundi au vendredi, « ce week-end » d'un bilan est celui qui vient de passer.
    const decale = prochain ? 7 : dernier || (!futur && rangJour(today) < 5) ? -7 : 0;
    const sam = addDaysIso(lundi, 5 + decale);
    return faire(
      "plage",
      { from: sam, to: addDaysIso(sam, 1) },
      prochain ? "le week-end prochain" : decale < 0 ? "le week-end dernier" : "ce week-end",
    );
  }
  // « De lundi à mercredi », « du vendredi au dimanche ».
  m = has(`(?:de|du) (${J}) (?:a|au) (${J})`);
  if (m && m[1] !== m[2]) {
    const debut = futur ? prochainJour(m[1]!, today, false) : dernierJour(m[1]!, dernierJour(m[2]!, today));
    const fin = futur ? prochainJour(m[2]!, debut, false) : dernierJour(m[2]!, today);
    return faire("plage", { from: debut, to: fin }, `du ${m[1]} au ${m[2]}`);
  }
  // « Lundi mardi », « samedi et dimanche » : deux jours qui se suivent.
  m = has(`(${J})(?: dernier| prochain)?(?: et)? (${J})(?: (?:dernier|passe|prochain))?`);
  if (m && (JOURS.indexOf(m[1] as never) + 1) % 7 === JOURS.indexOf(m[2] as never)) {
    const b = futur ? addDaysIso(prochainJour(m[1]!, today, false), 1) : dernierJour(m[2]!, today);
    return faire("plage", { from: addDaysIso(b, -1), to: b }, `${m[1]} et ${m[2]}`);
  }
  m = has(`(${J})(?: (dernier|passe|prochain))?`);
  if (m) {
    const nom = m[1]!;
    if (m[2] === "prochain" || (!m[2] && futur)) {
      const d = prochainJour(nom, today, m[2] === "prochain");
      return jour(d, fr(d));
    }
    // « CA du vendredi », demandé un vendredi : le dernier vendredi fini, sauf « ce vendredi ».
    const d = dernierJour(nom, m[2] || !has(`ce ${nom}`) ? hier : today);
    return jour(d, fr(d));
  }
  if (has("hier")) return jour(hier, "hier");
  if (has("demain")) return jour(addDaysIso(today, 1), "demain");

  // Semaine, mois, trimestre, année.
  if (has(`semaine (?:${PASSE})`) || has("s 1"))
    return faire("semaine", weekOf(addDaysIso(today, -7)), "la semaine dernière");
  if (has("semaine (?:prochaine|suivante|qui vient|d apres)"))
    return faire("semaine", weekOf(addDaysIso(today, 7)), "la semaine prochaine");
  if (has(`mois (?:${PASSE})`)) return faire("mois", monthOf(addDaysIso(monthOf(today).from, -1)), "le mois dernier");
  if (has("mois (?:prochain|suivant|qui vient)"))
    return faire("mois", monthOf(addDaysIso(monthOf(today).to, 1)), "le mois prochain");
  if (has(`trimestre (?:${PASSE})`))
    return faire("plage", trimestre(addDaysIso(trimestre(today).from, -1)), "le trimestre dernier");
  if (has("trimestre")) return faire("plage", trimestre(today), "ce trimestre");
  if (has(`(?:annee|an) (?:${PASSE})`)) return faire("annee", an(annee(today) - 1), `l'année ${annee(today) - 1}`);
  m =
    has("(?:en |annee |de |sur )?(20\\d\\d)(?! (?:net|brut|euros?|€|couverts?|clients?))") ??
    has("(?:en|annee) (2\\d)(?= $)");
  if (m) return faire("annee", an(Number(m[1]!.padStart(4, "20"))), `l'année ${m[1]!.padStart(4, "20")}`);
  if (has("cette annee|annee en cours|exercice|debut de l annee|debut d annee|l annee|annuels?|annuelles?|sur un an"))
    return faire("annee", an(annee(today)), "cette année");
  if (has("aujourd hui|ce jour|ce matin|ce midi|ce soir|ce service|du jour|en ce moment|maintenant|la journee"))
    return jour(today, "aujourd'hui");
  if (has("cette semaine|semaine en cours|la semaine|de semaine|hebdo|hebdomadaire|semaine"))
    return faire("semaine", weekOf(today), "cette semaine");
  if (has("ce mois(?: ci)?|mois en cours|le mois|du mois|au mois|debut du mois|debut de mois|mensuel|mensuelle|mois"))
    return faire("mois", monthOf(today), "ce mois-ci");
  return null;
}

export const MOTS_DE_PERIODE = new Set([
  ...MOIS,
  ...JOURS,
  ..."pareille epoque stade et puis pour en a au aux sur dans le la les l ce cet cette ci du de d des semaine semaines mois jour jours an annee trimestre week end hier avant apres demain veille lendemain aujourd hui celle celui dernier derniere derniers dernieres prochain prochaine passe passee precedent precedente suivant suivante qui vient meme debut fin 1er entre depuis premiere deuxieme seconde quinzaine mi il y ete hiver printemps automne rentree premiers premieres troisieme quatrieme paques ascension pentecote noel toussaint fete meres mere peres pere".split(
    " ",
  ),
]);
/** « Et la semaine prochaine ? » : rien d'autre qu'une période, donc la même question que juste avant. */
export const seulementPeriode = (texte: string): boolean =>
  texte.split(" ").every((w) => MOTS_DE_PERIODE.has(w) || /^\d{1,4}$/.test(w));

/**
 * « Et la semaine d'avant ? », « et l'an dernier ? » après une réponse : le décalage part de la période de cette réponse, pas
 * d'aujourd'hui. Rend une période écrite en toutes lettres, relisible plus tard ; `null` si la phrase n'est pas un décalage.
 */
export function periodeRelative(texte: string, base: PeriodeLue): string | null {
  // « Et le samedi d'avant ? » : le samedi juste avant (ou après) le jour de la réponse.
  // « Et la suivante ? » : celle qui suit, dans la même unité que la période d'avant.
  texte = texte.replace(/^(?:et )?(?:pour )?l[ae] (suivante?|precedente?)$/, "celle $1");
  const nomme = new RegExp(`(?<= |^)(${JOURS.join("|")}) (d avant|precedent|d apres|suivant)(?= |$)`).exec(texte);
  if (nomme) {
    const jour = /apres|suivant/.test(nomme[2]!)
      ? prochainJour(nomme[1]!, base.entiere.to, true)
      : dernierJour(nomme[1]!, addDaysIso(base.entiere.from, -1));
    return `${Number(jour.slice(8))} ${MOIS[Number(jour.slice(5, 7)) - 1]} ${jour.slice(0, 4)}`;
  }
  const m =
    /(?<= |^)(?:(jour|semaine|mois|annee|an|celle|celui) (d avant|precedente?|d apres|suivante?)|(veille|lendemain)|(annee derniere|an dernier|annee passee|an passe))(?= |$)/.exec(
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
  const unite = m[3] ? "jour" : m[4] || pareil === "an" ? "annee" : pareil!;
  const { from } = base.entiere;
  const jourDit = (d: string) => `${Number(d.slice(8))} ${MOIS[Number(d.slice(5, 7)) - 1]} ${d.slice(0, 4)}`;
  const semaineDite = (d: string) => `semaine du ${jourDit(weekOf(d).from)}`;
  const moisDit = (d: string) => `${MOIS[Number(d.slice(5, 7)) - 1]} ${d.slice(0, 4)}`;
  if (unite === "annee") {
    const y = String(Number(from.slice(0, 4)) + sens);
    if (base.nature === "annee") return y;
    if (base.nature === "mois") return moisDit(`${y}${from.slice(4)}`);
    if (base.nature === "semaine") return semaineDite(addDaysIso(from, sens * 364));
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

const an = (y: number): Period => ({ from: `${y}-01-01`, to: `${y}-12-31` });
const frCourt = (d: string) => d.split("-").reverse().join("/");

function trimestre(d: string): Period {
  const t = Math.floor((Number(d.slice(5, 7)) - 1) / 3);
  return { from: `${d.slice(0, 4)}-${p2(t * 3 + 1)}-01`, to: monthOf(`${d.slice(0, 4)}-${p2(t * 3 + 3)}-01`).to };
}
function dernierJour(nom: string, jusqua: string): string {
  const ecart = (rangJour(jusqua) - JOURS.indexOf(nom as (typeof JOURS)[number]) + 7) % 7;
  return addDaysIso(jusqua, -ecart);
}
function prochainJour(nom: string, today: string, strict: boolean): string {
  const ecart = (JOURS.indexOf(nom as (typeof JOURS)[number]) - rangJour(today) + 7) % 7;
  return addDaysIso(today, ecart === 0 && strict ? 7 : ecart);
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
