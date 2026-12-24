/**
 * Périodes dites en français (IA.LTAIR, v0.907) : « hier », « la semaine dernière », « du 1er au 15 novembre », « en 2025 ».
 * Règle pure sur un texte déjà passé par `normaliser`. Une période en cours s'arrête à hier (jours terminés), comme sur
 * l'accueil : une journée entamée ne se compare pas à une journée entière. Les comparaisons portent sur la même durée.
 */
import type { Period } from "@/lib/finance";
import { addDaysIso, monthOf, previousPeriod, sameYearsBack, weekOf } from "@/lib/reports/period";

export type Nature = "jour" | "semaine" | "mois" | "annee" | "plage";
export interface PeriodeLue {
  nature: Nature;
  /** Bornes calculées : limitées à hier quand la période est en cours. */
  period: Period;
  /** Bornes entières (la semaine complète, le mois complet) : planning, prévisions, objectifs. */
  entiere: Period;
  enCours: boolean;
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
  douze: 12,
  quinze: 15,
  trente: 30,
};
const NB = `\\d{1,3}|${Object.keys(NOMBRES).join("|")}`;
const nombre = (s: string) => NOMBRES[s] ?? Number(s);

const p2 = (n: number) => String(n).padStart(2, "0");
const annee = (d: string) => Number(d.slice(0, 4));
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

export function lirePeriode(texte: string, today: string, futur = false): PeriodeLue | null {
  if (AN_DERNIER.test(texte) && texte.search(JOUR_SANS_AN) >= 0 && !/(?<= |^)(?:que|qu|rapport|contre) /.test(texte))
    return lirePeriode(texte.replace(AN_DERNIER, "").replace(JOUR_SANS_AN, `$1 ${annee(today) - 1}`), today, futur);
  // « Le plat du jour » est un produit, pas aujourd'hui.
  const q = ` ${texte.replace(/(?<= |^)(plats?|formules?|menus?) du jour(?= |$)/g, "$1")} `;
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
  m = has(`(?:du|de|entre)(?: le)? ${DATE} (?:au|a|et)(?: le)? ${DATE}`);
  if (m) {
    const a = lireDate(m.slice(1, 7), today, futur),
      b = lireDate(m.slice(7, 13), today, futur);
    if (a && b) {
      // « du 20 décembre au 5 janvier » : le début est l'année d'avant quand il tomberait après la fin.
      const from = a > b && !m[3] && !m[6] ? dateDe(annee(a) - 1, Number(a.slice(5, 7)), Number(a.slice(8))) : a;
      if (from && from <= b) return faire("plage", { from, to: b }, `du ${frCourt(from)} au ${frCourt(b)}`);
    }
  }
  m = has(`(?:du|entre)(?: le)? (1er|\\d{1,2}) (?:au|et)(?: le)? ${DATE}`);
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
  // « Depuis septembre » : jusqu'à aujourd'hui, et non ce seul mois.
  m = has(`depuis (?:le (?:mois|debut|1er) (?:de |d )?)?(${M})(?: (20\\d\\d))?`);
  if (m) {
    const mois = MOIS.indexOf(m[1] as (typeof MOIS)[number]) + 1;
    const y = m[2] ? Number(m[2]) : annee(today) - (mois > Number(today.slice(5, 7)) ? 1 : 0);
    const a = dateDe(y, mois, 1);
    if (a && a <= today) return faire("plage", { from: a, to: today }, `depuis le ${frCourt(a)}`);
  }
  m = has(`depuis (${J})`);
  if (m) {
    const a = dernierJour(m[1]!, today);
    return faire("plage", { from: a, to: today }, `depuis ${m[1]}`);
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
  m = has(`(${J})(?: (dernier|passe|prochain))?`);
  if (m) {
    const nom = m[1]!;
    if (m[2] === "prochain" || (!m[2] && futur)) {
      const d = prochainJour(nom, today, m[2] === "prochain");
      return jour(d, fr(d));
    }
    const d = dernierJour(nom, m[2] ? hier : today);
    return jour(d, fr(d));
  }
  if (has("hier")) return jour(hier, "hier");
  if (has("demain")) return jour(addDaysIso(today, 1), "demain");

  // Semaine, mois, trimestre, année.
  const PASSE = "dernier|derniere|passe|passee|precedent|precedente|d avant";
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
  m = has("(?:en |annee |de |sur )?(20\\d\\d)");
  if (m) return faire("annee", an(Number(m[1])), `l'année ${m[1]}`);
  if (has("cette annee|annee en cours|debut de l annee|debut d annee|l annee|annuel|annuelle|sur un an"))
    return faire("annee", an(annee(today)), "cette année");
  if (has("aujourd hui|ce jour|ce matin|ce midi|ce soir|ce service|du jour|en ce moment|maintenant|la journee"))
    return jour(today, "aujourd'hui");
  if (has("cette semaine|semaine en cours|la semaine|de semaine|hebdo|hebdomadaire|semaine"))
    return faire("semaine", weekOf(today), "cette semaine");
  if (has("ce mois(?: ci)?|mois en cours|le mois|du mois|au mois|debut du mois|debut de mois|mensuel|mensuelle|mois"))
    return faire("mois", monthOf(today), "ce mois-ci");
  return null;
}

const MOTS_DE_PERIODE = new Set([
  ...MOIS,
  ...JOURS,
  ..."et puis pour en a au aux sur dans le la les l ce cet cette ci du de d des semaine semaines mois jour jours an annee trimestre week end hier avant apres demain veille lendemain aujourd hui celle celui dernier derniere derniers dernieres prochain prochaine passe passee precedent precedente suivant suivante qui vient meme debut fin 1er entre depuis".split(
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
  const pareil = m[1] === "celle" || m[1] === "celui" ? base.nature : m[1];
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
      avant: p.enCours ? { from: m.from, to: fin < m.to ? fin : m.to } : m,
      avantDit: "Mois d'avant",
      an: sameYearsBack(p.period, 1),
      anDit: "Un an avant",
    };
  }
  if (p.nature === "annee")
    return {
      avant: sameYearsBack(p.period, 1),
      avantDit: "L'année d'avant",
      an: sameYearsBack(p.period, 2),
      anDit: "Deux ans avant",
    };
  return {
    avant: previousPeriod(p.period),
    avantDit: "Période d'avant",
    an: sameYearsBack(p.period, 1),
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
