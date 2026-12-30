/** Règles de lecture : mois, vacances, fêtes, saisons et trimestres. */
import { SCHOOL_HOLIDAYS, easterSunday } from "@/lib/forecast/calendar";
import type { Period } from "@/lib/finance";
import { addDaysIso, monthOf, weekOf } from "@/lib/reports/period";
import {
  MOIS,
  MOIS_FR,
  M,
  J,
  NB,
  nombre,
  p2,
  annee,
  rangJour,
  lireDate,
  AN_DERNIER,
  frCourt,
  dernierJour,
  prochainJour,
  type Lecture,
  type PeriodeLue,
} from "./periode-commun";

/** Plusieurs mois de suite, ou d'un mois à aujourd'hui. */
export function moisEnchaines({ today, futur, has, plage, moisNomme }: Lecture): PeriodeLue | null {
  let m: RegExpExecArray | null;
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
  return null;
}

/** Les vacances scolaires, aux dates officielles. */
export function vacancesScolaires({ today, futur, has, plage }: Lecture): PeriodeLue | null {
  // « Les prochaines vacances scolaires » : les premières qui commencent après aujourd'hui, toutes zones réunies.
  if (has("(?:prochaines vacances(?: scolaires)?|vacances (?:scolaires )?prochaines)")) {
    const suivantes = SCHOOL_HOLIDAYS.filter((v) => v.from > today).sort((a, b) => a.from.localeCompare(b.from));
    const tete = suivantes[0];
    if (tete) {
      const memes = suivantes.filter((v) => v.label === tete.label && v.from.slice(0, 4) === tete.from.slice(0, 4));
      return plage(
        tete.from,
        memes
          .map((v) => v.to)
          .sort()
          .at(-1)!,
      );
    }
  }
  // « Pendant les vacances de Noël » : les dates officielles, celles des trois zones réunies quand elles diffèrent.
  const m = has(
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
  return null;
}

/** Noël et les fêtes dont la date change chaque année. */
export function fetesMobiles({ texte, today, futur, has, faire, jour, fr, plage }: Lecture): PeriodeLue | null {
  let m: RegExpExecArray | null;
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
  return null;
}

/** Un morceau de mois : semaine, quinzaine, premiers ou derniers jours, un samedi. */
export function morceauDeMois({ texte, today, has, jour, fr, plage, moisNomme }: Lecture): PeriodeLue | null {
  let m: RegExpExecArray | null;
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
  // « Le dernier jour de novembre », « le premier jour du mois » : ce jour-là, et non le mois entier (C19-511).
  m = has(`(premier|1er|1|dernier) jour ${DU_MOIS}(?! (?:ou|a|au|avec|sans)(?= ))`);
  if (m) {
    const { from, to } = leMois(m[2], m[3], m[4]);
    const d = m[1] === "dernier" ? to : from;
    return jour(d, fr(d));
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
  return null;
}

/** Le début, le milieu ou la fin d'un mois. */
export function debutOuFinDeMois({ today, futur, has, plage, moisNomme }: Lecture): PeriodeLue | null {
  const m = has(`(debut|mi|fin|milieu)(?: du mois)?(?: de| d)? (${M})(?: (20\\d\\d))?`);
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
    // « Fin décembre » le 31 : jusqu'à aujourd'hui, et non tout le mois (C01-619).
    if (de <= today) return plage(de, today);
  }
  return null;
}

/** Une saison. */
export function saison({ texte, today, futur, has, plage }: Lecture): PeriodeLue | null {
  // Une saison : la plus récente déjà commencée, ou la prochaine pour une prévision.
  // « Été 2026 contre été 2025 » : la saison écrite en premier, sans petit mot devant.
  const seule = /^(ete|hiver|printemps|automne)(?: (20\d\d))?(?! (?:prochain|meteo))(?= |$)/.exec(texte);
  const m =
    seule ??
    has(
      "(?:l |cet |cette |au |le |ce |en |d |de |du |ca |ventes |couverts |clients |moyens? |charges |achats |salaires |salariale |marge |resultat |benefice )(ete|hiver|printemps|automne)(?: (20\\d\\d))?(?! (?:prochain|meteo))",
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
      if (futur)
        y +=
          de1(y).to < today &&
          !(
            m[0].startsWith(" cet") &&
            addDaysIso(de1(y).to, 183) >= today &&
            !has("(?:je|j|on|nous) (?!vrai)\\w{2,}(?:rai|ra|rons)|(?:ca|chiffre|ventes) prevue?s?|previsions?")
          )
            ? 1
            : 0;
      else y -= de1(y).from > today ? 1 : 0;
      // « L'été dernier » en juillet, « l'hiver dernier » en décembre : celui d'avant, pas celui qui commence.
      if (!futur && has("(?:ete|hiver|printemps|automne) (?:dernier|passe|precedent)") && de1(y).to >= today) y -= 1;
    }
    const { from, to } = de1(y);
    // « Début de l'été », « fin de l'hiver » : le premier ou le dernier mois, et non toute la saison.
    const bout = has("(debut|fin) (?:de |d )?(?:l |cet |du )?(?:ete|hiver|printemps|automne)")?.[1];
    return bout === "debut"
      ? plage(from, addDaysIso(from, 29))
      : bout
        ? plage(addDaysIso(to, -29), to)
        : plage(from, to);
  }
  return null;
}

/** Un trimestre ou un semestre dit par son rang. */
export function trimestreOuSemestre({ today, futur, has, faire }: Lecture): PeriodeLue | null {
  // « Le premier trimestre », « le T2 2025 », « le second semestre » : le plus récent déjà commencé, ou l'année dite.
  const RANGS: readonly (readonly [string, number])[] = [
    ["premier|1er|1ere|1", 1],
    ["deuxieme|second|seconde|2e|2eme|2nd|2", 2],
    ["troisieme|3e|3eme|3", 3],
    [
      "quatrieme|4e|4eme|4|dernier(?= trimestre (?:de |d )?(?:l annee|l an dernier|l an passe|cette annee|20\\d\\d))",
      4,
    ],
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
  return null;
}

/** Les fêtes à date fixe. */
export function feteFixe({ today, futur, has, jour, fr }: Lecture): PeriodeLue | null {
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
  return null;
}

/** Un mois nommé. */
export function moisNommeSeul({ today, futur, has, faire }: Lecture): PeriodeLue | null {
  // Mois nommé, avec ou sans année : le plus récent, ou le prochain pour une prévision.
  const m = has(`(${M})(?: (20\\d\\d))?(?: (dernier|prochain))?`);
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
  return null;
}
