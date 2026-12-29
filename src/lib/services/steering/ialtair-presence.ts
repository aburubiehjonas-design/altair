/** Réponses d'IA.LTAIR sur les retards, les personnes en repos et les réservations (audit 360°, C15-045). Lecture seule. */
import { mixedWeekMinutes } from "@/lib/team/hour-bank-absences";
import { and, eq, inArray, between } from "drizzle-orm";
import { schema, db } from "@/lib/db/pool";
import { absenceWhileEmployed } from "@/lib/services/team/expected-shifts";
import { assertPermission } from "@/lib/auth/permissions";
import { Money } from "@/lib/finance";
import { pluriel } from "@/lib/format/pluriel";
import { heuresDUnePersonne, posteNomme, correspond, lieuDemande, estCePoste } from "@/lib/ialtair/precision";
import { normaliser, majuscule } from "@/lib/ialtair/texte";
import { lirePeriode, type PeriodeLue, nomJour } from "@/lib/ialtair/periode";
import { heures, chiffre, valeur } from "@/lib/ialtair/reponse";
import { getOperatingResult } from "@/lib/services/steering/reporting";
import { listEmployees } from "@/lib/services/team/team-lecture";
import { isActiveOn } from "@/lib/team/hr";
import { workRegime } from "@/lib/team/heures-legales";
import { paidLeaveThresholdMinutes, splitBeyondContract } from "@/lib/team/payroll";
import { weekMinutes } from "@/lib/services/team/transport-commun";
import { weekOf, addDaysIso } from "@/lib/reports/period";
import {
  type Reponseur,
  SITES_MAX,
  lienSite,
  blocChiffres,
  periodeDe,
  type Demande,
} from "@/lib/services/steering/ialtair-commun";
import { nommees, nomDe, frDate, nonLus, type Fiche } from "@/lib/services/steering/ialtair-presence-commun";
import { joursTravailles } from "@/lib/services/steering/ialtair-presence-repos";

/**
 * « Combien d'heures sup cette semaine ? » : par semaine entière (lundi au dimanche), au-delà de 35 h et du contrat, avec la
 * règle du calcul de paie (`splitBeyondContract`). Une semaine est comptée dans la période où elle finit.
 */
export const heuresSup: Reponseur = async (d) => {
  const lue = d.periode ?? { ...lirePeriode("ce mois ci", d.today)!, parDefaut: true };
  const { from, to } = lue.period;
  const p: PeriodeLue = { ...lue, enCours: false };
  const lundi = (j: string) => weekOf(j).from;
  const finie = (l: string) => {
    const dimanche = addDaysIso(l, 6);
    return dimanche >= from && (dimanche <= to || (lue.enCours && dimanche <= lue.entiere.to));
  };
  const tous = await listEmployees(d.ctx, d.ids.slice(0, SITES_MAX), { status: "tous" });
  const cites = nommees(
    tous.map((x) => x.employee),
    d.ecrit,
  );
  const nom = heuresDUnePersonne(d.texte);
  const base = {
    titre: "Heures supplémentaires",
    chiffres: [],
    liens: [lienSite(d, "/pointeuse/emargement", "Voir l'émargement")],
  };
  if (nom && !cites.length)
    return blocChiffres("absences", d, p, {
      ...base,
      texte: `Je ne trouve personne du nom de « ${nom[0]!.toUpperCase()}${nom.slice(1)} » dans votre équipe.`,
      certitude: "absente",
    });
  const equipe = tous.filter((x) => !cites.length || cites.includes(x.employee));
  const joursDe = await joursTravailles(
    d,
    equipe.map((x) => x.employee),
    lundi(from),
    to,
  );
  // Chaque semaine se compare au contrat de cette semaine-là, comme la paie, et non à celui d'aujourd'hui.
  const C = schema.employeeContracts;
  const contrats = equipe.length
    ? await db
        .select({
          id: C.employeeId,
          startDate: C.startDate,
          endDate: C.endDate,
          weeklyHours: C.weeklyHours,
          kind: C.kind,
          timeMeasure: C.timeMeasure,
        })
        .from(C)
        .where(
          and(
            eq(C.organizationId, d.ctx.organizationId),
            inArray(
              C.employeeId,
              equipe.map((x) => x.employee.id),
            ),
          ),
        )
        .orderBy(C.startDate)
    : [];
  const contratLe = (id: string, jour: string) => contrats.findLast((c) => c.id === id && isActiveOn(c, jour));
  const heuresLe = (id: string, jour: string) => contratLe(id, jour)?.weeklyHours ?? null;
  // Congés payés de la semaine : comptés dans le seuil des heures supplémentaires, comme la paie (C02-001, C02-249).
  const A = schema.planningAbsences;
  const conges = equipe.length
    ? await db
        .select({ id: A.employeeId, date: A.date, part: A.part })
        .from(A)
        .where(
          and(
            eq(A.organizationId, d.ctx.organizationId),
            inArray(
              A.employeeId,
              equipe.map((x) => x.employee.id),
            ),
            eq(A.kind, "conge_paye"),
            between(A.date, lundi(from), to),
            absenceWhileEmployed(),
          ),
        )
    : [];
  // Un contrat qui change en cours de semaine : le seuil au prorata des jours, comme la paie (C02-182).
  const semaineMelee = (id: string, l: string) =>
    mixedWeekMinutes(
      [0, 1, 2, 3, 4, 5, 6].map((i) => {
        const jour = addDaysIso(l, i);
        const c = contratLe(id, jour);
        return c && c.kind !== "extra" ? weekMinutes(c.weeklyHours) : null;
      }),
    );
  let planning = 0,
    connues = 0,
    melees = 0,
    prorata = 0,
    avecConges = 0;
  const forfaits = new Set<string>();
  const lignes = equipe
    .map(({ employee: e }) => {
      const semaines = new Map<string, number>();
      const contratsDe = new Map<string, (string | null)[]>();
      const dates = new Map<string, string[]>();
      for (const j of joursDe(e.id)) {
        const l = lundi(j.date);
        if (!finie(l)) continue;
        connues += 1;
        if (j.method === "planning") planning += 1;
        semaines.set(l, (semaines.get(l) ?? 0) + j.minutes);
        dates.set(l, [...(dates.get(l) ?? []), j.date]);
        contratsDe.set(l, [...(contratsDe.get(l) ?? []), heuresLe(e.id, j.date)]);
      }
      const minutes = [...semaines].reduce((n, [l, m]) => {
        const vus = contratsDe.get(l)!;
        const jours = dates.get(l)!;
        const contrat = contratLe(e.id, jours.toSorted().at(-1)!);
        // Forfait en jours, stage ou dirigeant : pas d'heures supplémentaires (L3121-62), quelle que soit la durée d'origine (C02-249).
        if (workRegime(contrat) !== "heures") {
          forfaits.add(e.id);
          return n;
        }
        const melee = semaineMelee(e.id, l);
        if (melee !== null) prorata += 1;
        else if (new Set(vus).size > 1) melees += 1;
        const seuil = contrat?.kind === "extra" ? null : (melee ?? weekMinutes(vus.at(-1)!));
        const conge = paidLeaveThresholdMinutes(
          seuil,
          conges.filter((a) => a.id === e.id && lundi(a.date) === l),
          jours,
        );
        const s = splitBeyondContract(m + conge, seuil);
        if (conge && s.ot10 + s.ot20 + s.ot50 > 0) avecConges += 1;
        return n + s.ot10 + s.ot20 + s.ot50;
      }, 0);
      return { nom: nomDe(e), minutes };
    })
    .filter((l) => l.minutes > 0)
    .sort((a, b) => b.minutes - a.minutes);
  const total = lignes.reduce((n, l) => n + l.minutes, 0);
  const qui = cites.length ? ` pour ${cites.map(nomDe).join(", ")}` : "";
  return blocChiffres("absences", d, p, {
    ...base,
    texte: !connues
      ? `Aucune heure pointée, validée ou prévue${qui} sur cette période.`
      : !lignes.length
        ? `Aucune heure supplémentaire${qui} sur cette période.`
        : lignes.length === 1
          ? `${lignes[0]!.nom} : ${heures(total)} supplémentaires.`
          : `${heures(total)} supplémentaires en tout. Le plus : ${lignes[0]!.nom}, ${heures(lignes[0]!.minutes)}.`,
    certitude: !connues ? "absente" : planning || melees || lue.enCours ? "partielle" : "sure",
    sources: ["Heures validées, sinon pointages, sinon planning"],
    ...(lignes.length > 1
      ? {
          tableau: {
            colonnes: ["Personne", "Heures sup"],
            nombres: [1],
            lignes: lignes.slice(0, 40).map((l) => [l.nom, heures(l.minutes)]),
            ...(lignes.length > 40 ? { reste: `${lignes.length - 40} autres personnes.` } : {}),
          },
        }
      : {}),
    aSavoir: [
      "Heures au-delà de 35 h et du contrat, par semaine du lundi au dimanche. Une semaine compte dans la période où elle finit.",
      ...(forfaits.size
        ? [
            "Un stagiaire, un forfait en jours ou un dirigeant n'a pas d'heures supplémentaires : ses heures n'y sont pas.",
          ]
        : []),
      ...(avecConges
        ? ["Un jour de congé payé dans la semaine compte pour savoir si les 35 h sont dépassées, comme dans la paie."]
        : []),
      ...(prorata
        ? [
            "Un contrat a changé en milieu de semaine : le seuil de cette semaine suit chaque contrat, au prorata des jours.",
          ]
        : []),
      ...(melees
        ? [
            "Un contrat a changé en milieu de semaine : cette semaine est comparée au nouveau. La paie fait le calcul exact.",
          ]
        : []),
      ...(lue.enCours ? [`Compté jusqu'au ${frDate(to)} : la période n'est pas finie.`] : []),
      ...(planning
        ? [`${pluriel(planning, "journée comptée", "journées comptées")} d'après le planning, faute de pointage.`]
        : []),
      ...nonLus(d),
    ],
  });
};

/** « Combien d'heures a fait Alex ? » : la règle du relevé d'heures (validé, sinon pointage, sinon planning). */
/** « Combien coûte une heure de travail ? » : le coût du personnel, divisé par les heures de la même période. */
export const coutHoraire: Reponseur = async (d) => {
  const lue = periodeDe(d, "personnel");
  const p: PeriodeLue = { ...lue, enCours: false };
  const ids = d.ids.slice(0, SITES_MAX);
  const equipe = (await listEmployees(d.ctx, ids, { status: "tous" })).map((x) => x.employee);
  const [r, joursDe] = await Promise.all([
    getOperatingResult(d.ctx, ids, p.period),
    joursTravailles(d, equipe, p.period.from, p.period.to),
  ]);
  const minutes = equipe.reduce((n, e) => n + joursDe(e.id).reduce((m, j) => m + j.minutes, 0), 0);
  const cout = r.payrollChargesHt;
  const parHeure = cout.value !== null && minutes > 0 ? Money.of(cout.value).mul(60).div(minutes).round() : null;
  // Hors de ces bornes, des heures ou des salaires ne sont pas notés : le chiffre serait faux.
  const connu = parHeure !== null && parHeure.amount.gte(12) && parHeure.amount.lte(60);

  const f = chiffre({
    key: "ialtair.cout_horaire",
    label: "Coût d'une heure de travail",
    value: connu ? parHeure.toFixed() : null,
    unit: "EUR",
    formula: "Coût du personnel, charges comprises ÷ heures de la période",
    sources: cout.sources,
    period: p.period,
    isDemo: d.isDemo,
    reliability: "medium",
  });
  return blocChiffres("personnel", d, p, {
    titre: "Coût d'une heure de travail",
    texte: connu
      ? `Une heure de travail vous coûte environ ${valeur(f)}, charges comprises : ${valeur(cout)} pour ${heures(minutes)}.`
      : parHeure
        ? `Je ne peux pas le dire : ${valeur(cout)} de personnel pour ${heures(minutes)} notées donnerait un chiffre impossible. Des ${parHeure.amount.gt(60) ? "heures" : "salaires"} manquent sur la période.`
        : "Je ne peux pas le calculer : il manque le coût du personnel ou les heures de la période.",
    chiffres: connu ? [{ figure: f }, { figure: cout }] : [],
    certitude: connu ? "partielle" : "absente",
    aSavoir: ["Heures validées, sinon pointées, sinon prévues au planning. Une heure non notée ferait monter ce coût."],
    liens: [lienSite(d, "/finance/masse-salariale", "Voir la masse salariale")],
  });
};

/** Les personnes comptées : celles nommées, sinon le poste ou l'équipe de la question, sinon tout le monde. */
function quiCompter(d: Demande, fiches: Awaited<ReturnType<typeof listEmployees>>, cites: Fiche[], nom: string | null) {
  const tous = fiches.map((x) => x.employee);
  // « Quel serveur a fait le plus d'heures ? », « en cuisine » : ce poste ou cette équipe seulement.
  const posteLu = cites.length || nom ? null : posteNomme(d.texte);
  // « Quel serveur », « quel cuisinier » : toute l'équipe, car un chef de rang sert et un chef de partie cuisine aussi.
  const metier = posteLu?.startsWith("serveu") ? "salle" : posteLu?.startsWith("cuisini") ? "cuisine" : null;
  const deLEquipe = metier && tous.some((e) => correspond(e.team, metier)) ? metier : null;
  const poste = deLEquipe ? null : posteLu,
    lieu = deLEquipe ?? (cites.length || nom ? null : lieuDemande(d.texte));
  const duGroupe = fiches
    .filter(
      (x) =>
        (!poste || estCePoste(poste, normaliser(x.contract?.position ?? ""))) &&
        (!lieu || correspond(x.employee.team, lieu)),
    )
    .map((x) => x.employee);
  const groupe = poste ?? (lieu ? `équipe ${lieu}` : null);
  const equipe = cites.length || nom ? cites : poste || lieu ? duGroupe : tous;
  return { groupe, equipe };
}

/** « Combien de dimanches a travaillé Lou ? » : ces jours-là, comptés un par un. */
function joursDeLaSemaine(lu: string, equipe: { nom: string; jours: { date: string }[] }[]) {
  const comptes = equipe
    .map(({ nom, jours }) => ({ nom, tous: jours.length, n: jours.filter((j) => nomJour(j.date) === lu).length }))
    .sort((a, b) => b.n - a.n);
  const seul = comptes.length === 1 ? comptes[0]! : null;
  return {
    titre: `${majuscule(lu)}s travaillés`,
    texte: seul
      ? `${seul.nom} : ${pluriel(seul.n, lu)} sur ${pluriel(seul.tous, "jour travaillé connu", "jours travaillés connus")}.`
      : `${pluriel(comptes.filter((c) => c.n).length, "personne")} ${comptes.filter((c) => c.n).length > 1 ? "ont" : "a"} travaillé au moins un ${lu}.`,
    certitude: "partielle" as const,
    ...(seul
      ? {}
      : {
          tableau: {
            colonnes: ["Personne", `${majuscule(lu)}s`],
            nombres: [1],
            lignes: comptes.map((c) => [c.nom, String(c.n)]),
          },
        }),
    aSavoir: ["Compté d'après les heures validées, sinon pointées, sinon prévues au planning."],
  };
}

export const heuresTravail: Reponseur = async (d) => {
  // Les pointages sont lus ici directement : même droit que la page Pointeuse (C13-025).
  assertPermission(d.ctx, "clock.view");
  // « Par semaine en moyenne » : sur des semaines entières, et non les premiers jours de celle-ci.
  const parSemaine = /(?<= |^)par semaine(?= |$)/.test(d.texte);
  const demandee = periodeDe(d, "personnel");
  const lue =
    parSemaine && addDaysIso(demandee.period.from, 13) > demandee.period.to
      ? lirePeriode("4 dernieres semaines", d.today)!
      : demandee;
  // « Qui a fait plus de 35 heures ? » : ces personnes seulement.
  const borne = /(?<= |^)(plus|moins) de (\d+) ?h(?:eures?)?(?= |$)/.exec(d.texte);
  // Aucune comparaison ici : la note habituelle « comparé à la même durée » serait fausse.
  const p: PeriodeLue = { ...lue, enCours: false };
  const { from, to } = p.period;
  const nom = heuresDUnePersonne(d.texte);
  const ids = d.ids.slice(0, SITES_MAX);
  const fiches = await listEmployees(d.ctx, ids, { status: "tous" });
  const cites = nommees(
    fiches.map((x) => x.employee),
    d.ecrit,
  );
  const { groupe, equipe } = quiCompter(d, fiches, cites, nom);
  const base = {
    titre: `Heures de travail${groupe ? ` : ${groupe}` : ""}`,
    chiffres: [],
    liens: [
      equipe.length === 1
        ? { href: `/equipe/${equipe[0]!.id}`, label: "Ouvrir sa fiche" }
        : lienSite(d, "/pointeuse/emargement", "Voir l'émargement"),
    ],
  };
  if (nom && !equipe.length)
    return blocChiffres("absences", d, p, {
      ...base,
      texte: `Je ne trouve personne du nom de « ${nom[0]!.toUpperCase()}${nom.slice(1)} » dans votre équipe.`,
      certitude: "absente",
      liens: [{ href: "/equipe", label: "Ouvrir l'équipe" }],
    });
  if (groupe && !equipe.length)
    return blocChiffres("absences", d, p, {
      ...base,
      texte: `Je ne trouve personne dans ce groupe (${groupe}) : je lis le poste du contrat et l'équipe de chaque fiche.`,
      certitude: "absente",
      liens: [{ href: "/equipe", label: "Ouvrir l'équipe" }],
    });
  const joursDe = await joursTravailles(d, equipe, from, to);
  let planning = 0;
  const lignes = equipe
    .map((e) => {
      const jours = joursDe(e.id);
      planning += jours.filter((j) => j.method === "planning").length;
      return {
        nom: nomDe(e),
        minutes: jours.reduce((n, j) => n + j.minutes, 0),
        jours: jours.length,
      };
    })
    .filter((l) => l.minutes > 0)
    .filter(
      (l) => !borne || (borne[1] === "plus" ? l.minutes > Number(borne[2]) * 60 : l.minutes < Number(borne[2]) * 60),
    )
    .sort((a, b) => b.minutes - a.minutes);
  // « Combien de dimanches a travaillé Lou ? » : ces jours-là, comptés un par un.
  const lu = /(?<= |^)combien de (lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche)s(?= |$)/.exec(
    normaliser(d.ecrit),
  )?.[1];
  if (lu && lignes.length)
    return blocChiffres("absences", d, p, {
      ...base,
      ...joursDeLaSemaine(
        lu,
        equipe.map((e) => ({ nom: nomDe(e), jours: joursDe(e.id) })),
      ),
    });
  const total = lignes.reduce((n, l) => n + l.minutes, 0),
    jours = lignes.reduce((n, l) => n + l.jours, 0);
  const semaines = Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000 + 1) / 7;
  const moyenne =
    parSemaine && total
      ? `${heures(Math.round(total / semaines))} par semaine en moyenne${lignes.length > 1 ? ", toute l'équipe réunie" : ""}. `
      : "";
  // « Ça fait combien par personne ? » : la moyenne d'abord, les noms sont dans le tableau.
  const parTete =
    total && lignes.length > 1 && /(?<= |^)par (?:personne|salariee?|employee?|tete)(?= |$)/.test(d.texte)
      ? `${heures(Math.round(total / lignes.length))} en moyenne par personne. `
      : "";
  const rang = /(?<= |^)(?:qui|lequel) (?:\w+ ){0,5}(plus|moins)(?= |$)/.exec(d.texte)?.[1];
  const borneHeures = rang === "moins" ? lignes.at(-1)?.minutes : lignes[0]?.minutes;
  // À égalité, tous les noms : en citer un seul laisserait croire qu'il a fait plus que les autres.
  const egaux = lignes.filter((l) => l.minutes === borneHeures);
  const extreme =
    !rang || borneHeures === undefined
      ? ""
      : egaux.length === lignes.length
        ? `Tous autant : ${heures(borneHeures)} chacun. `
        : `Le ${rang} : ${egaux
            .slice(0, 6)
            .map((l) => l.nom)
            .join(
              ", ",
            )}${egaux.length > 6 ? ` et ${egaux.length - 6} autres` : ""}, ${heures(borneHeures)}${egaux.length > 1 ? " chacun" : ""}. `;
  return blocChiffres("absences", d, p, {
    ...base,
    texte: borne
      ? lignes.length
        ? `${pluriel(lignes.length, "personne")} avec ${borne[1]} de ${borne[2]} h : ${lignes
            .map((l) => `${l.nom} (${heures(l.minutes)})`)
            .slice(0, 8)
            .join(", ")}.`
        : `Personne avec ${borne[1]} de ${borne[2]} h sur cette période, parmi les heures connues.`
      : !lignes.length
        ? "Aucune heure pointée, validée ou prévue sur cette période."
        : lignes.length === 1
          ? `${moyenne}${lignes[0]!.nom} : ${heures(total)} sur ${pluriel(jours, "jour")}.`
          : `${moyenne}${parTete}${extreme}${heures(total)} en tout pour ${pluriel(lignes.length, "personne")}.`,
    certitude: !lignes.length && !borne ? "absente" : planning ? "partielle" : "sure",
    sources: ["Heures validées, sinon pointages, sinon planning"],
    ...(lignes.length > 1
      ? {
          tableau: {
            colonnes: ["Personne", "Heures", "Jours"],
            nombres: [1, 2],
            lignes: lignes.slice(0, 40).map((l) => [l.nom, heures(l.minutes), String(l.jours)]),
            ...(lignes.length > 40 ? { reste: `${lignes.length - 40} autres personnes.` } : {}),
          },
        }
      : {}),
    aSavoir: [
      ...(lue.enCours ? [`Compté jusqu'au ${frDate(to)}.`] : []),
      ...(planning
        ? [`${pluriel(planning, "journée comptée", "journées comptées")} d'après le planning, faute de pointage.`]
        : []),
      ...nonLus(d),
    ],
  });
};
