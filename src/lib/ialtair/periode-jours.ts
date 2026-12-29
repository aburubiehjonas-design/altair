/** Règles de lecture : jours, semaines numérotées et dates écrites. */
import { addDaysIso, monthOf, weekOf } from "@/lib/reports/period";
import {
  PASSE,
  JOURS,
  J,
  NB,
  nombre,
  annee,
  COMPTE,
  rangJour,
  dateDe,
  DATE,
  lireDate,
  lundiDeSemaine,
  frCourt,
  dernierJour,
  prochainJour,
  type Lecture,
  type PeriodeLue,
} from "./periode-commun";

/** Des jours, ou un seul, dans une semaine dite. */
export function joursDuneSemaine({ today, has, jour, plage }: Lecture): PeriodeLue | null {
  let m: RegExpExecArray | null;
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
  return null;
}

/** Les semaines dites par leur numéro. */
export function numeroDeSemaine({ today, futur, has, faire, plage }: Lecture): PeriodeLue | null {
  let m: RegExpExecArray | null;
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
    const n = Number(m[1]);
    // « La semaine 50 de l'an dernier » : l'année est dite en mots, et non la dernière semaine 50 passée.
    const enMots = has(
      `semaine (?:numero |no |n )?${m[1]} (?:de |en )?(?:(?:l )?(?:an|annee) (dernier|derniere|passee?|precedente?|d avant)|(cette annee))`,
    );
    const dite = m[2] ? Number(m[2]) : enMots ? annee(today) - (enMots[1] ? 1 : 0) : null;
    let y = dite ?? annee(today);
    // « Prévision semaine 2 » en décembre : celle de janvier prochain. « La semaine 53 » : la dernière qui a existé.
    // Fin décembre, la semaine 53 de l'année en cours est à quelques jours : celle-là, et non celle d'il y a six ans.
    const convient = (lundi: string | null) =>
      lundi !== null && (futur ? addDaysIso(lundi, 6) >= today : lundi <= today || n === 53);
    for (let essai = 0; !dite && essai < 8 && !convient(lundiDeSemaine(y, n)); essai++) y += futur ? 1 : -1;
    const lundi = lundiDeSemaine(y, n);
    return lundi ? faire("semaine", weekOf(lundi), `la semaine ${m[1]} de ${y}`) : null;
  }
  return null;
}

/** Un week-end daté, les derniers samedis, du 1 au 15. */
export function joursRepetes({ today, futur, has, hier, jour, plage }: Lecture): PeriodeLue | null {
  let m: RegExpExecArray | null;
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
  return null;
}

/**
 * « Du 16 au 31 décembre », demandé le 24 : la période en cours, et non celle de l'an dernier. La fin, encore à venir,
 * faisait reculer toute la plage d'un an. `null` : la plage n'est pas en cours cette année.
 */
function cetteAnnee(a: string | null, b: string | null, today: string) {
  if (!a || !b) return null;
  const from = `${today.slice(0, 4)}${a.slice(4)}`,
    to = `${today.slice(0, 4)}${b.slice(4)}`;
  return from < today && to >= today ? { from, to } : null;
}

/** Deux dates écrites, ou depuis une date. */
export function plageEcrite({ today, futur, has, faire }: Lecture): PeriodeLue | null {
  let m: RegExpExecArray | null;
  // Plages : « du 1er au 15 novembre », « entre le 01/11 et le 15/11 », « depuis le 3 décembre ».
  // « 1/12 au 15/12 », « 01/12 15/12 » : les deux dates sans « du » ni « entre » aussi.
  m = has(`(?:(?:du|de|entre)(?: le)? )?${DATE}(?: (?:au|a|et|jusqu au))?(?: le)? ${DATE}`);
  if (m) {
    const a = lireDate(m.slice(1, 7), today, futur),
      b = lireDate(m.slice(7, 13), today, futur);
    const ici = !m[3] && !m[6] && !m[9] && !m[12] && cetteAnnee(a, b, today);
    if (ici) return faire("plage", ici, `du ${frCourt(ici.from)} au ${frCourt(ici.to)}`);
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
    const ici = !m[4] && !m[7] && cetteAnnee(a, b, today);
    if (ici) return faire("plage", ici, `du ${frCourt(ici.from)} au ${frCourt(ici.to)}`);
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
  return null;
}

/** Avant-hier, une date écrite, ou le jour du mois seul. */
export function dateEcrite({ today, futur, has, faire, jour, fr }: Lecture): PeriodeLue | null {
  let m: RegExpExecArray | null;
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
  return null;
}

/** Un week-end, un ou deux jours nommés, hier, demain. */
export function jourNomme({ today, futur, has, hier, faire, jour, fr }: Lecture): PeriodeLue | null {
  let m: RegExpExecArray | null;
  // « Le week-end le mois dernier » : le mois est la période, et le week-end dit quels jours y compter.
  const longue = has(
    "mois (?:dernier|passe|precedent|ci)|ce mois|cette annee|an (?:dernier|passe)|annee (?:derniere|passee|precedente)|ce trimestre|trimestre (?:dernier|passe|precedent)",
  );
  if (
    longue &&
    has(`(?:le|les|du|des) (?:week end|${J})s?(?! (?:dernier|passe|precedent|prochain|1er|\\d))`) &&
    !has(`(?:premiere?|1ere?|deuxieme|seconde?|troisieme|quatrieme|derniere?) (?:week end|${J})`)
  )
    return null;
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
  return null;
}
