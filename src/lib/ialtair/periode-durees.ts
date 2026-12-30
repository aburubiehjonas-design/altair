/** Règles de lecture : durées, mots vagues et périodes en cours. */
import { addDaysIso, monthOf, sameYearsBack, weekOf } from "@/lib/reports/period";
import {
  PASSE,
  MOIS_FR,
  NB,
  nombre,
  p2,
  annee,
  dateDe,
  an,
  frCourt,
  trimestre,
  type Lecture,
  type PeriodeLue,
} from "./periode-commun";

/** Depuis un moment, ou jusqu'à un moment. */
export function depuisOuJusqua({ today, futur, has, plage, moisNomme, relire }: Lecture): PeriodeLue | null {
  let m: RegExpExecArray | null;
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
    // « Les écarts depuis hier » oubliait ceux d'aujourd'hui (C01-567).
    if (/^hier(?: (?:matin|midi|soir))?$/.test(m[1]!)) return plage(addDaysIso(today, -1), today);
    if (/^(?:la )?rentree(?: |$)/.test(m[1]!)) return plage(moisNomme("septembre").from, today);
    if (!/^(?:hier|quand|combien|toujours|l ouverture|le debut(?= |$)(?! (?:de|du|d) )|que|qu) ?/.test(m[1]!)) {
      const de = relire(m[1]!);
      if (de && de.entiere.from <= today) return plage(de.entiere.from, today);
    }
  }
  // « Jusqu'à fin novembre » : depuis le début de la même année.
  m = has("jusqu (?:a|au|en) (?:la |le |l )?(.+)");
  if (m && !futur && !has("depuis|du|entre")) {
    const a = relire(m[1]!);
    if (a && a.nature !== "jour" && a.entiere.to < today) return plage(`${annee(a.entiere.to)}-01-01`, a.entiere.to);
  }
  return null;
}

/** Des mots sans date précise. */
export function motsVagues({ today, futur, has, hier, faire, plage }: Lecture): PeriodeLue | null {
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
  return null;
}

/** Il y a quelques jours, semaines, mois ou années ; la même date un an plus tôt. */
export function ilYA({ today, has, hier, faire, jour, fr, plage }: Lecture): PeriodeLue | null {
  // « Il y a un an jour pour jour » : cette date, un an plus tôt.
  if (has("(?:il y a )?(?:un|1) an jour pour jour|jour pour jour (?:il y a )?(?:un|1) an")) {
    const x = sameYearsBack({ from: today, to: today }, 1).to;
    return jour(x, fr(x));
  }
  // « Il y a deux semaines » : cette semaine-là. « Il y a 3 jours » : ce jour-là.
  const m = has(`il y a (${NB}) (jour|semaine|mois|an)s?(?! (?:de|d|que) )`);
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
  return null;
}

/** Dans quelques jours, semaines ou mois. */
export function dansQuelquesJours({ today, has, faire, jour, fr }: Lecture): PeriodeLue | null {
  // « Dans 10 jours » : ce jour-là. « Dans 3 mois » : d'aujourd'hui jusqu'à cette date.
  const m = has("(?:dans|d ici) (\\d{1,3}|un|une|deux|trois|six) (jours?|semaines?|mois)");
  if (m && !has("(?:dans|d ici) \\w+ (?:jours?|semaines?|mois) (?:qui|dernier|passe)")) {
    const n = Number({ un: 1, une: 1, deux: 2, trois: 3, six: 6 }[m[1]!] ?? m[1]);
    const mois = m[2] === "mois";
    const fin = addDaysIso(today, n * (mois ? 30 : m[2]!.startsWith("semaine") ? 7 : 1) - (mois ? 1 : 0));
    if (n > 0 && n * (mois ? 30 : 1) <= 400)
      return mois ? faire("plage", { from: today, to: fin }, `les ${n * 30} prochains jours`) : jour(fin, fr(fin));
  }
  return null;
}

/** Les prochains ou les derniers jours, semaines ou mois. */
export function prochainsOuDerniers({ today, has, hier, faire }: Lecture): PeriodeLue | null {
  let m: RegExpExecArray | null;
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
  return null;
}

/** Depuis toujours, ou le même jour l'an dernier. */
export function depuisToujours({ today, has, faire, jour }: Lecture): PeriodeLue | null {
  // « De tous les temps », « depuis l'ouverture » : trois ans et l'année en cours, et la réponse écrit cette période.
  if (has("tous les temps|depuis (?:toujours|l ouverture|le debut(?! (?:de|du|d)(?= )))"))
    return faire(
      "plage",
      { from: `${annee(today) - 3}-01-01`, to: today },
      `depuis le 1er janvier ${annee(today) - 3}`,
    );
  // « Le même jour de l'an dernier » : le même jour de la semaine, 52 semaines avant.
  if (has("meme jour (?:(?:de )?(?:l )?(?:an|annee) (?:dernier|derniere|passe|passee|d avant)|il y a (?:un|1) an)"))
    return jour(addDaysIso(today, -364), "le même jour de la semaine, un an avant");
  return null;
}

/** La semaine, le mois, le trimestre ou l'année. */
export function periodeEnCours({ today, has, faire, jour }: Lecture): PeriodeLue | null {
  // Semaine, mois, trimestre, année.
  if (has(`semaine (?:${PASSE})`) || has("s 1"))
    return faire("semaine", weekOf(addDaysIso(today, -7)), "la semaine dernière");
  if (has("semaine (?:prochaine|suivante|qui vient|d apres)"))
    return faire("semaine", weekOf(addDaysIso(today, 7)), "la semaine prochaine");
  if (has(`mois (?:${PASSE})`)) return faire("mois", monthOf(addDaysIso(monthOf(today).from, -1)), "le mois dernier");
  if (has("mois (?:prochain|suivant|qui vient)"))
    return faire("mois", monthOf(addDaysIso(monthOf(today).to, 1)), "le mois prochain");
  // « Le dernier trimestre » : celui qui est fini ; « le dernier trimestre de 2026 » a déjà été lu par son rang (C19-417).
  if (
    has(`trimestre (?:${PASSE})|(?:le |du |au |ce )?dernier trimestre(?! (?:de |d )?(?:l annee|cette annee|20\\d\\d))`)
  )
    return faire("plage", trimestre(addDaysIso(trimestre(today).from, -1)), "le trimestre dernier");
  // « Le trimestre prochain », « l'année prochaine » : ceux qui viennent, et non ceux en cours (C15-890).
  if (has("trimestre (?:prochain|suivant|qui vient)"))
    return faire("plage", trimestre(addDaysIso(trimestre(today).to, 1)), "le trimestre prochain");
  if (has(`semestre (?:${PASSE}|prochain|suivant|qui vient)`)) {
    // Le semestre d'avant ou d'après celui en cours, nommé par son rang.
    const second = Number(today.slice(5, 7)) > 6;
    const y = annee(today) + (has(`semestre (?:${PASSE})`) ? (second ? 0 : -1) : second ? 1 : 0);
    return second
      ? faire("plage", { from: `${y}-01-01`, to: `${y}-06-30` }, `le 1er semestre ${y}`)
      : faire("plage", { from: `${y}-07-01`, to: `${y}-12-31` }, `le 2e semestre ${y}`);
  }
  if (has("(?:annee|an) (?:prochaine?|suivante?|qui vient)"))
    return faire("annee", an(annee(today) + 1), `l'année ${annee(today) + 1}`);
  // « Ventes par trimestre en 2025 » : l'année dite, et non le trimestre en cours (C19-337).
  const parTrimestre = has("(?:par|chaque|quel|meilleur|pire) trimestre") && has("20\\d\\d|annees?|12 mois|douze mois");
  // « CA du trimestre 2025 » : l'année dite, faute de savoir lequel, et non le trimestre en cours.
  const autreAnnee = has("(?:tri|se)mestre (?:de |d |en )?(20\\d\\d)");
  const sansRang = !autreAnnee || Number(autreAnnee[1]) === annee(today);
  if (has("trimestre") && !parTrimestre && sansRang) return faire("plage", trimestre(today), "ce trimestre");
  // « CA du semestre » : celui en cours, et non le mois (C19-470).
  if (has("semestre") && sansRang && !has("(?:par|chaque|quel|meilleur|pire) semestre")) {
    const y = annee(today);
    const entier =
      Number(today.slice(5, 7)) > 6
        ? { from: `${y}-07-01`, to: `${y}-12-31` }
        : { from: `${y}-01-01`, to: `${y}-06-30` };
    return faire("plage", entier, "ce semestre");
  }
  if (has(`(?:annee|an) (?:${PASSE})`)) return faire("annee", an(annee(today) - 1), `l'année ${annee(today) - 1}`);
  const m =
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
