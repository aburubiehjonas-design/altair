import { deuxSortesDeJours } from "@/lib/ialtair/sortes-de-jours";
import { daysInPeriod, formatEUR, toDecimal, D, Money } from "@/lib/finance";
import { pluriel } from "@/lib/format/pluriel";
import { publicHolidays } from "@/lib/forecast/calendar";
import { lirePeriode, nbJours, type PeriodeLue, JOURS_FR, rangJour, nomJour } from "@/lib/ialtair/periode";
import { cesJoursLa, demandeJoursDeCouverts, demandeTicketParJour, joursHabituels } from "@/lib/ialtair/precision";
import { majuscule } from "@/lib/ialtair/texte";
import { type Bloc, valeur, evolution, type Chiffre, minuscule } from "@/lib/ialtair/reponse";
import {
  type Demande,
  blocChiffres,
  absent,
  douzeMois,
  lienPeriode,
  type Reponseur,
  periodeDe,
  references,
} from "@/lib/services/steering/ialtair-commun";
import { prevision, sortesComparees, ventes } from "@/lib/services/steering/ialtair-ventes";
import { moisDe, nomMois, frDate, classement, parRestaurant } from "@/lib/services/steering/ialtair-finance-commun";

/** « Mon panier moyen le week-end » : la moyenne des 8 dernières semaines sur ces jours, et non le dernier week-end seul. */
async function ticketHabituel(d: Demande, { dit, rangs }: { dit: string; rangs: readonly number[] }): Promise<Bloc> {
  const longue = d.periode && (cesJoursLa(d.texte) || daysInPeriod(d.periode.period) >= 28) ? d.periode : null;
  const p = longue ?? lirePeriode("8 dernieres semaines", d.today)!;
  const [v, tout] = await Promise.all([ventes(d, p.period, rangs), ventes(d, p.period)]);
  const n = v.parJour.size;
  // « Couverts des samedis de novembre contre ceux d'octobre » : les mêmes jours de l'autre période.
  const autre = longue && d.contre ? await ventes(d, d.contre.period, rangs) : null;
  const nAutre = autre?.parJour.size ?? 0;
  const contreCouverts =
    autre && nAutre && !absent(autre.couverts)
      ? ` Contre ${toDecimal(autre.couverts.value!).div(nAutre).toDecimalPlaces(0, D.ROUND_HALF_UP).toString()} (${d.contre!.dit}, ${pluriel(nAutre, "jour")} de vente).`
      : "";
  const contreTicket =
    autre && nAutre && !absent(autre.ticket)
      ? ` Contre ${valeur(autre.ticket)} (${d.contre!.dit}, ${pluriel(nAutre, "jour")} de vente).`
      : "";
  return blocChiffres("couverts", d, p, {
    titre: `Couverts et ticket moyen ${dit}`,
    texte: absent(v.couverts)
      ? "Je ne peux pas compter les couverts : des ventes ou des couverts manquent sur ces jours."
      : n && /(?<= |^)(?:couverts?|clients?|personnes?)(?= |$)/.test(d.texte) && !/ticket|panier|depens/.test(d.texte)
        ? `${Math.round(Number(v.couverts.value) / n)} couverts en moyenne ${dit}.${contreCouverts}`
        : absent(v.ticket)
          ? "Je ne peux pas calculer ce ticket moyen : des ventes ou des couverts manquent sur ces jours."
          : `${valeur(v.ticket)} TTC par couvert en moyenne ${dit}, contre ${valeur(tout.ticket)} tous jours confondus.${contreTicket}`,
    points: n && !absent(v.couverts) ? [`${valeur(v.couverts)} couverts servis en ${pluriel(n, "jour")}.`] : [],
    chiffres: absent(v.ticket) ? [] : [{ figure: v.ticket, avant: tout.ticket, avantDit: "Tous les jours" }],
    certitude: absent(v.ticket) ? "absente" : "sure",
    aSavoir: longue ? [] : ["Calculé sur les 8 dernières semaines entières."],
    liens: [lienPeriode(d, "/ventes", "Voir les ventes", p)],
  });
}

/** « L'évolution du ticket moyen sur 6 mois » : une ligne par mois, et non un seul total. */
async function couvertsParMois(d: Demande, p: PeriodeLue): Promise<Bloc> {
  const mois = moisDe(p).slice(-12);
  const xs = [];
  for (const m of mois) xs.push({ m, v: await ventes(d, m) });
  const connus = xs.filter((x) => !absent(x.v.ticket));
  const premier = connus[0],
    dernier = connus.at(-1);
  const e =
    premier && dernier && premier !== dernier
      ? evolution(dernier.v.ticket, premier.v.ticket, nomMois(premier.m.from))
      : null;
  return blocChiffres("couverts", d, p, {
    titre: "Ticket moyen, mois par mois",
    texte: dernier
      ? `${valeur(dernier.v.ticket)} TTC par couvert en ${nomMois(dernier.m.from)}${e ? `, ${e}` : ""}.`
      : "Votre caisse ne transmet pas les couverts sur ces mois : je ne peux pas suivre le ticket moyen.",
    chiffres: [],
    certitude: connus.length === xs.length ? "sure" : connus.length ? "partielle" : "absente",
    sources: xs.at(-1)!.v.ca.sources,
    tableau: {
      colonnes: ["Mois", "Couverts", "Ticket moyen TTC"],
      nombres: [1, 2],
      lignes: xs.map((x) => [nomMois(x.m.from), valeur(x.v.couverts), valeur(x.v.ticket)]),
    },
    liens: [lienPeriode(d, "/ventes", "Voir les ventes", p)],
  });
}

/** « Quel jour j'ai eu le plus de couverts ? » : la date record, puis la moyenne de chaque jour de la semaine. */
async function joursDeCouverts(d: Demande): Promise<Bloc | null> {
  const texte = d.texte.replace(/(?:jours?|par jour) (?:de |dans )?(?:la )?semaine/g, "jour");
  const p = lirePeriode(texte, d.today) ?? d.periode ?? lirePeriode("8 dernieres semaines", d.today)!;
  const v = await ventes(d, p.period);
  const comptes = [...v.couvertsParJour].filter((x): x is [string, number] => x[1] !== null && x[1] > 0);
  if (comptes.length < 2) return null;
  const pire = /(?<= |^)(?:pire|moins|faibles?|calmes?|mauvaise?|creux)(?= |$)/.test(texte);
  const jours = comptes.sort((a, b) => (pire ? a[1] - b[1] : b[1] - a[1]) || a[0].localeCompare(b[0]));
  const [date, record] = jours[0]!;
  const types = JOURS_FR.map((nom, i) => {
    const xs = jours.filter(([j]) => rangJour(j) === i).map(([, n]) => n);
    const total = xs.reduce((n, x) => n + x, 0);
    return {
      nom,
      n: xs.length,
      moyenne: xs.length ? toDecimal(total).div(xs.length).toDecimalPlaces(0, D.ROUND_HALF_UP).toNumber() : null,
    };
  });
  const connus = types
    .filter((t): t is typeof t & { moyenne: number } => t.moyenne !== null)
    .sort((a, b) => (pire ? a.moyenne - b.moyenne : b.moyenne - a.moyenne));
  // Moins de deux semaines : une moyenne par jour de la semaine ne reposerait que sur une seule date.
  const moyennes = comptes.length >= 14 && connus.length > 1;
  const manquants = v.couvertsParJour.size - comptes.length;
  return blocChiffres("couverts", d, p, {
    titre: "Couverts par jour",
    texte: `Votre journée avec le ${pire ? "moins" : "plus"} de couverts : ${nomJour(date)} ${frDate(date)}, ${pluriel(record, "couvert")}.${
      moyennes
        ? ` En moyenne, le ${connus[0]!.nom} est le jour le ${pire ? "plus calme" : "plus chargé"} (${pluriel(connus[0]!.moyenne, "couvert")}), le ${connus.at(-1)!.nom} le ${pire ? "plus chargé" : "plus calme"} (${connus.at(-1)!.moyenne}).`
        : ""
    }`,
    chiffres: [],
    certitude: manquants ? "partielle" : "sure",
    sources: v.couverts.sources,
    aSavoir: manquants
      ? [
          `${pluriel(manquants, "jour")} sans nombre de couverts complet : ${manquants > 1 ? "ils ne sont pas comptés" : "il n'est pas compté"}.`,
        ]
      : [],
    tableau: moyennes
      ? {
          colonnes: ["Jour", "Couverts en moyenne", "Jours comptés"],
          nombres: [1, 2],
          lignes: types.map((t) => [
            majuscule(t.nom),
            t.moyenne === null ? "Donnée manquante" : String(t.moyenne),
            String(t.n),
          ]),
        }
      : {
          colonnes: ["Jour", "Couverts"],
          nombres: [1],
          lignes: jours.slice(0, 7).map(([j, n]) => [`${nomJour(j)} ${frDate(j)}`, String(n)]),
        },
    liens: [lienPeriode(d, "/ventes/analyse", "Analyser les ventes", p)],
  });
}

/** « Ticket moyen des jours fériés », « couverts les jours fériés » : ces jours-là, et non tout le mois (C19-460). */
const DES_FERIES = /(?<= |^)(?:jours? )?feries?(?= |$)/;
async function couvertsFeries(d: Demande): Promise<Bloc> {
  const p = d.periode && nbJours(d.periode.period) >= 28 ? d.periode : douzeMois(d);
  const { from, to } = p.period;
  const v = await ventes(d, p.period);
  const vendus = [...new Set([from.slice(0, 4), to.slice(0, 4)])]
    .flatMap((a) => publicHolidays(Number(a)))
    .filter((x) => x.date >= from && x.date <= to && x.date < d.today && v.parJour.has(x.date));
  const lus = vendus.flatMap((x) => {
    const table = v.assisParJour.get(x.date);
    return table && table.n > 0 ? [{ ...x, ...table }] : [];
  });
  const n = lus.reduce((s, x) => s + x.n, 0);
  const manquants = vendus.length - lus.length;
  return blocChiffres("couverts", d, p, {
    titre: "Couverts et ticket moyen des jours fériés",
    texte: !vendus.length
      ? "Aucune vente n'est importée un jour férié sur cette période."
      : !n
        ? "Votre caisse ne transmet pas les couverts de ces jours : je ne peux pas calculer de ticket moyen."
        : `${formatEUR(
            Money.sum(lus.map((x) => x.ttc))
              .div(n)
              .round(),
          )} TTC par couvert en moyenne, ${pluriel(n, "couvert")} en ${pluriel(lus.length, "jour férié", "jours fériés")}.${absent(v.ticket) ? "" : ` Tous les jours ensemble : ${valeur(v.ticket)}.`}`,
    chiffres: [],
    certitude: !n ? "absente" : manquants ? "partielle" : "sure",
    sources: v.ca.sources,
    aSavoir: [
      ...(n && manquants ? [`${pluriel(manquants, "jour férié", "jours fériés")} de vente sans couvert connu.`] : []),
      "Jours fériés de métropole.",
    ],
    ...(n
      ? {
          tableau: {
            colonnes: ["Jour férié", "Date", "Couverts", "Ticket moyen TTC"],
            nombres: [2, 3],
            lignes: lus.map((x) => [x.label, frDate(x.date), String(x.n), formatEUR(x.ttc.div(x.n).round())]),
          },
        }
      : {}),
    liens: [lienPeriode(d, "/ventes/analyse", "Analyser les ventes", p)],
  });
}

/** « Quel jour j'ai le meilleur ticket moyen ? » : le ticket de chaque jour de la semaine, sur les tables assises (C19-449). */
async function ticketsParJour(d: Demande): Promise<Bloc | null> {
  const texte = d.texte.replace(/(?:jours?|par jour) (?:de |dans )?(?:la )?semaine(?! (?:derniere|passee))/g, "jour");
  // « Quel jour de la semaine » : la semaine y nomme les jours, et non une période.
  const dite = lirePeriode(texte, d.today) ?? (texte === d.texte ? d.periode : null);
  const p = dite ?? lirePeriode("8 dernieres semaines", d.today)!;
  const v = await ventes(d, p.period);
  const jours = [...v.assisParJour].filter(([, x]) => x.n > 0).sort(([a], [b]) => a.localeCompare(b));
  if (jours.length < 2) return null;
  // Moins de deux semaines : un jour de la semaine ne reposerait que sur une seule date.
  const semaine = jours.length >= 14;
  const parts = semaine
    ? JOURS_FR.map((nom, i) => ({ nom, dates: jours.filter(([j]) => rangJour(j) === i) }))
    : jours.map((x) => ({ nom: `${nomJour(x[0])} ${frDate(x[0])}`, dates: [x] }));
  const lignes = parts.map(({ nom, dates }) => {
    const n = dates.reduce((s, [, x]) => s + x.n, 0);
    return {
      nom,
      jours: dates.length,
      n,
      ticket: n
        ? Money.sum(dates.map(([, x]) => x.ttc))
            .div(n)
            .round()
        : null,
    };
  });
  const connus = lignes
    .flatMap((x) => (x.ticket ? [{ ...x, ticket: x.ticket }] : []))
    .sort((a, b) => b.ticket.compare(a.ticket));
  const haut = connus[0],
    bas = connus.at(-1);
  if (!haut || !bas || haut === bas) return null;
  const pire = /(?<= |^)(?:pire|moins|bas|basse|faibles?|mauvais)(?= |$)/.test(texte);
  const dire = (x: typeof haut) => `le ${x.nom}, ${formatEUR(x.ticket)} TTC par couvert`;
  const [un, deux] = pire ? [bas, haut] : [haut, bas];
  const sans = v.parJour.size - jours.length;
  return blocChiffres("couverts", d, p, {
    titre: semaine ? "Ticket moyen par jour de la semaine" : "Ticket moyen, jour par jour",
    texte: `Votre ticket moyen le plus ${pire ? "bas" : "haut"} : ${dire(un)}. Le plus ${pire ? "haut" : "bas"} : ${dire(deux)}.${absent(v.ticket) ? "" : ` En tout : ${valeur(v.ticket)}.`}`,
    chiffres: [],
    certitude: sans ? "partielle" : "sure",
    sources: v.ca.sources,
    aSavoir: [
      ...(!dite ? ["Calculé sur les 8 dernières semaines entières."] : []),
      ...(sans ? [`${pluriel(sans, "jour")} de vente sans couvert connu : non compté${sans > 1 ? "s" : ""}.`] : []),
    ],
    tableau: {
      colonnes: ["Jour", "Ticket moyen TTC", semaine ? "Jours comptés" : "Couverts"],
      nombres: [1, 2],
      lignes: lignes.map((x) => [
        majuscule(x.nom),
        x.ticket ? formatEUR(x.ticket) : "Donnée manquante",
        String(semaine ? x.jours : x.n),
      ]),
    },
    liens: [lienPeriode(d, "/ventes/analyse", "Analyser les ventes", p)],
  });
}

export const couverts: Reponseur = async (d) => {
  if (DES_FERIES.test(d.texte) && !/(?<= |^)(?:hors|sans|sauf|hormis|prochains?)(?= |$)/.test(d.texte))
    return couvertsFeries(d);
  const auTicketDuJour = demandeTicketParJour(d.texte) ? await ticketsParJour(d) : null;
  if (auTicketDuJour) return auTicketDuJour;
  const enCouverts = demandeJoursDeCouverts(d.texte) ? await joursDeCouverts(d) : null;
  if (enCouverts) return enCouverts;
  const sortes = deuxSortesDeJours(d.texte);
  if (sortes) return sortesComparees(d, sortes, "couverts");
  const habituels = joursHabituels(d.texte);
  if (habituels) return ticketHabituel(d, habituels);
  const p = periodeDe(d, "couverts");
  if (/(?<= |^)(?:evolution|evolue\w*|par mois|mois par mois)(?= |$)/.test(d.texte) && moisDe(p).length > 1)
    return couvertsParMois(d, p);
  const c = references(d, p);
  const [v, avant, an] = await Promise.all([ventes(d, p.period), ventes(d, c.avant), ventes(d, c.an)]);
  // « Combien de clients je vais avoir en janvier ? », le 4 janvier, sans vente reçue : la prévision (C19-488).
  if (p.enCours && absent(v.ca) && /(?<= |^)(?:aurai|aura|aurons|(?:vais|va|allons) avoir)(?= |$)/.test(d.texte))
    return prevision(d);
  const k = (x: "couverts" | "ticket"): Chiffre => ({
    figure: v[x],
    avant: avant[x],
    avantDit: c.avantDit,
    an: an[x],
    anDit: c.anDit,
  });
  // « Combien de clients par jour en moyenne ? » : la moyenne d'abord, le total ensuite.
  const parJour =
    /(?<= |^)(?:par jour|chaque jour|moyenne)(?= |$)/.test(d.texte) &&
    /(?<= |^)(?:clients?|couverts?|personnes?|monde)(?= |$)/.test(d.texte) &&
    !/(?<= |^)(?:ticket|panier|depens\w*)(?= |$)/.test(d.texte) &&
    v.parJour.size > 1 &&
    !absent(v.couverts)
      ? `${toDecimal(v.couverts.value!).div(v.parJour.size).toDecimalPlaces(0, D.ROUND_HALF_UP).toString()} couverts par jour de vente en moyenne (${v.parJour.size} jours). En tout : `
      : "";
  let texte = `${parJour}${valeur(v.couverts)} couverts, ${valeur(v.ticket)} TTC par couvert.`;
  if (absent(v.couverts))
    texte = absent(v.ca)
      ? "Je n'ai aucune vente sur cette période."
      : "Votre caisse ne transmet pas les couverts : je ne peux pas calculer de ticket moyen par personne.";
  else if (absent(v.ticket))
    texte = `${valeur(v.couverts)} couverts au moins. Des couverts manquent : je ne donne pas de ticket moyen.`;
  const deux = (x: "couverts" | "ticket", nom: string) =>
    [evolution(v[x], avant[x], minuscule(c.avantDit)), evolution(v[x], an[x], minuscule(c.anDit))]
      .filter((t) => t !== null)
      .map((t) => `${nom} ${t}.`);
  // Comparaison demandée : elle est la réponse, donc dans la phrase principale.
  const verdict = d.contre && !absent(v.couverts) ? evolution(v.couverts, avant.couverts, minuscule(c.avantDit)) : null;
  // « Le ticket moyen par rapport à l'an dernier » : son écart, avant celui des couverts.
  const duTicket =
    d.contre && !absent(v.ticket) && /(?<= |^)(?:tickets?|paniers?)(?= |$)/.test(d.texte)
      ? evolution(v.ticket, avant.ticket, minuscule(c.avantDit))
      : null;
  if (duTicket) texte += ` Ticket moyen : ${duTicket}.`;
  if (verdict) texte = `${classement(d, p, v.couverts, avant.couverts, " couverts")}${texte} Couverts : ${verdict}.`;
  const sites =
    parRestaurant(d) && !absent(v.couverts)
      ? (
          await Promise.all(
            d.sites.map(async (s) => ({ nom: s.name, v: await ventes({ ...d, ids: [s.id] }, p.period) })),
          )
        ).sort((a, b) => Number(b.v.couverts.value ?? -1) - Number(a.v.couverts.value ?? -1))
      : [];
  // « Quel restaurant a le meilleur ticket moyen ? » : le premier au ticket, et non au nombre de couverts.
  const auTicket =
    /(?<= |^)(?:tickets?|paniers?)(?= |$)/.test(d.texte) && !/(?<= |^)couverts?(?= |$)/.test(d.texte)
      ? sites
          .filter((x) => !absent(x.v.ticket))
          .sort((a, b) => Money.of(b.v.ticket.value!).compare(Money.of(a.v.ticket.value!)))
      : [];
  if (auTicket.length > 1 && auTicket.length === sites.length)
    texte = `${auTicket[0]!.nom} a le meilleur ticket moyen : ${valeur(auTicket[0]!.v.ticket)} TTC, contre ${auTicket
      .slice(1)
      .map((x) => `${valeur(x.v.ticket)} pour ${x.nom}`)
      .join(" et ")}. En tout : ${texte}`;
  else if (sites.length && !absent(sites[0]!.v.couverts))
    texte = `${sites[0]!.nom} reçoit le plus de monde : ${valeur(sites[0]!.v.couverts)} couverts. En tout : ${texte}`;
  return blocChiffres("couverts", d, p, {
    ...(sites.length
      ? {
          tableau: {
            titre: "Par établissement",
            colonnes: ["Établissement", "Couverts", "Ticket moyen TTC"],
            nombres: [1, 2],
            lignes: sites.map((x) => [x.nom, valeur(x.v.couverts), valeur(x.v.ticket)]),
          },
        }
      : {}),
    texte,
    points: [
      ...deux("couverts", "Couverts").slice(verdict ? 1 : 0),
      ...(duTicket ? [] : deux("ticket", "Ticket moyen").slice(0, 1)),
    ],
    chiffres: [k("couverts"), k("ticket")],
    liens: [lienPeriode(d, "/ventes", "Voir les ventes", p)],
  });
};
