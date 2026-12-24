/** Réponses d'IA.LTAIR sur les retards, les personnes en repos et les réservations (audit 360°, C15-045). Lecture seule. */
import { and, between, eq, inArray, ne, sql } from "drizzle-orm";
import { db, schema } from "@/lib/db/pool";
import { expectedShift } from "@/lib/services/team/expected-shifts";
import { assertPermission, hasPermission } from "@/lib/auth/permissions";
import { pluriel } from "@/lib/format/pluriel";
import { heuresDUnePersonne, motsPropres, momentDemande, serviceDemande } from "@/lib/ialtair/precision";
import { normaliser } from "@/lib/ialtair/texte";
import { lirePeriode, nomJour, type PeriodeLue } from "@/lib/ialtair/periode";
import { heures, minuscule, type Bloc } from "@/lib/ialtair/reponse";
import { COUNTED_STATUSES, statusLabel } from "@/lib/reservations/rules";
import { requireEstablishment } from "@/lib/services/core/scope";
import { latenessOfMonth } from "@/lib/services/team/lateness";
import { whoWorks } from "@/lib/services/team/planning";
import { absencesOfPeriod } from "@/lib/services/team/rh-overview";
import { listEmployees } from "@/lib/services/team/team";
import { absenceLabel } from "@/lib/team/planning";
import { splitBeyondContract } from "@/lib/team/payroll";
import { weekMinutes } from "@/lib/services/team/transport";
import { timesheetDays } from "@/lib/team/timesheet";
import { addDaysIso, weekOf } from "@/lib/reports/period";
import {
  LIGNES_MAX,
  SITES_MAX,
  blocChiffres,
  lienSite,
  periodeDe,
  type Demande,
  type Reponseur,
} from "@/lib/services/steering/ialtair-commun";

const frDate = (d: string) => d.split("-").reverse().join("/");
const lus = (d: Demande) => d.sites.slice(0, SITES_MAX);
const nonLus = (d: Demande) =>
  d.sites.length > SITES_MAX ? [`${SITES_MAX} établissements lus sur ${d.sites.length}.`] : [];

type Fiche = Awaited<ReturnType<typeof listEmployees>>[number]["employee"];
export const nomDe = (e: Fiche) => `${e.firstName ?? ""} ${e.lastName ?? ""}`.trim();
/** Les personnes de l'équipe nommées dans la question, au prénom ou au nom. */
export function nommees(equipe: readonly Fiche[], texte: string): Fiche[] {
  const mots = motsPropres(texte);
  return equipe.filter((e) => {
    const siens = normaliser(`${e.firstName ?? ""} ${e.lastName ?? ""} ${e.birthName ?? ""}`).split(" ");
    return mots.some((m) => siens.includes(m));
  });
}

/** « Quand est-ce que Lou est en congé ? » : les dates de cette personne, sur les douze mois à venir sans autre période. */
export async function absencesDe(d: Demande): Promise<Bloc | null> {
  const cites = nommees(
    (await listEmployees(d.ctx, d.ids)).map((x) => x.employee),
    d.ecrit,
  );
  if (!cites.length) return null;
  const venir = { from: d.today, to: addDaysIso(d.today, 365) };
  const p: PeriodeLue = d.periode
    ? { ...d.periode, period: d.periode.entiere, enCours: false }
    : {
        nature: "plage",
        period: venir,
        entiere: venir,
        enCours: false,
        dit: "les douze mois à venir",
        parDefaut: false,
      };
  const A = schema.planningAbsences;
  const jours = await db
    .select({ employeeId: A.employeeId, date: A.date, kind: A.kind, part: A.part })
    .from(A)
    .where(
      and(
        eq(A.organizationId, d.ctx.organizationId),
        inArray(
          A.employeeId,
          cites.map((e) => e.id),
        ),
        between(A.date, p.period.from, p.period.to),
        ne(A.kind, "repos_hebdo"),
      ),
    )
    .orderBy(A.employeeId, A.date);
  // Le motif (maladie, accident) est une donnée de santé : réservé au droit « données sensibles ».
  const sensible = hasPermission(d.ctx, "team.sensitive");
  const suites: { id: string; du: string; au: string; motif: string; demi: boolean }[] = [];
  for (const j of jours) {
    const motif = sensible ? absenceLabel(j.kind) : "Absence";
    const demi = j.part !== "journee";
    const x = suites.at(-1);
    if (x && x.id === j.employeeId && x.motif === motif && !x.demi && !demi && addDaysIso(x.au, 1) === j.date)
      x.au = j.date;
    else suites.push({ id: j.employeeId, du: j.date, au: j.date, motif, demi });
  }
  const nom = (id: string) => nomDe(cites.find((e) => e.id === id)!);
  const dates = (x: (typeof suites)[number]) =>
    x.du === x.au ? `le ${frDate(x.du)}${x.demi ? " (demi-journée)" : ""}` : `du ${frDate(x.du)} au ${frDate(x.au)}`;
  const premiere = suites[0];
  return blocChiffres("absences", d, p, {
    titre: `Absences : ${cites.map(nomDe).join(", ")}`,
    texte: !premiere
      ? `Aucune absence notée pour ${cites.map(nomDe).join(", ")} sur cette période.`
      : suites.length === 1
        ? `${nom(premiere.id)} : ${minuscule(premiere.motif)} ${dates(premiere)}.`
        : `${pluriel(suites.length, "absence notée", "absences notées")}.`,
    chiffres: [],
    certitude: "sure",
    sources: ["Planning › absences"],
    ...(suites.length > 1
      ? {
          tableau: {
            colonnes: ["Dates", "Motif", "Personne"],
            lignes: suites.slice(0, 20).map((x) => [dates(x), x.motif, nom(x.id)]),
            ...(suites.length > 20 ? { reste: `${suites.length - 20} autres absences.` } : {}),
          },
        }
      : {}),
    liens: [{ href: `/rh/absences?mois=${p.period.from.slice(0, 7)}`, label: "Voir les absences" }],
  });
}

/** Mois touchés par une période, 12 au plus. */
function moisDe(from: string, to: string): string[] {
  const out: string[] = [];
  for (let m = from.slice(0, 7); m <= to.slice(0, 7) && out.length < 12;) {
    out.push(m);
    m = addDaysIso(`${m}-28`, 7).slice(0, 7);
  }
  return out;
}

export const retards: Reponseur = async (d) => {
  const lue = periodeDe(d, "retards");
  const from = lue.entiere.from,
    to = lue.entiere.to < d.today ? lue.entiere.to : d.today;
  const p: PeriodeLue = { ...lue, period: { from, to }, enCours: false };
  const base = { chiffres: [], liens: [lienSite(d, "/pointeuse/emargement", "Voir l'émargement")] };
  if (from > d.today)
    return blocChiffres(
      "retards",
      d,
      { ...lue, enCours: false },
      { ...base, texte: "Cette période n'a pas encore eu lieu.", certitude: "absente" },
    );
  const cites = nommees(
    (await listEmployees(d.ctx, d.ids.slice(0, SITES_MAX), { status: "tous" })).map((x) => x.employee),
    d.ecrit,
  );
  const noms = new Set(cites.map(nomDe));
  const tous = await Promise.all(
    lus(d).flatMap((s) =>
      moisDe(from, to).map(async (m) => ({ s, lignes: await latenessOfMonth(d.ctx, s.id, m, { now: d.now }) })),
    ),
  );
  // Sans aucun pointage, « personne en retard » serait une invention.
  const E = schema.clockEvents;
  const [n] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(E)
    .where(
      and(
        eq(E.organizationId, d.ctx.organizationId),
        inArray(
          E.establishmentId,
          lus(d).map((s) => s.id),
        ),
        eq(E.status, "ok"),
        between(E.day, from, to),
        cites.length
          ? inArray(
              E.employeeId,
              cites.map((e) => e.id),
            )
          : undefined,
      ),
    );
  if (!n?.n)
    return blocChiffres("retards", d, p, {
      ...base,
      texte: "Aucun pointage enregistré sur cette période : je ne peux pas savoir qui était en retard.",
      certitude: "absente",
      sources: ["Pointeuse › pointages"],
      aSavoir: nonLus(d),
    });
  const xs = tous
    .flatMap(({ s, lignes }) => lignes.flatMap((l) => l.late.map((x) => ({ s, nom: l.name, ...x }))))
    .filter((x) => x.date >= from && x.date <= to && (!noms.size || noms.has(x.nom)))
    .sort((a, b) => b.date.localeCompare(a.date) || b.minutes - a.minutes);
  const personnes = new Set(xs.map((x) => x.nom)).size;
  return blocChiffres("retards", d, p, {
    ...base,
    ...(noms.size ? { titre: `Retards : ${[...noms].join(", ")}` } : {}),
    texte: xs.length
      ? `${pluriel(personnes, "personne arrivée", "personnes arrivées")} en retard, ${pluriel(xs.length, "retard")} en tout.`
      : "Aucune arrivée en retard parmi les personnes qui ont pointé.",
    certitude: to === d.today ? "partielle" : "sure",
    sources: ["Pointeuse et planning"],
    ...(xs.length
      ? {
          tableau: {
            colonnes: ["Personne", "Retard", "Jour", "Prévu", "Arrivée"],
            nombres: [1],
            lignes: xs
              .slice(0, 20)
              .map((x) => [
                lus(d).length > 1 ? `${x.s.name} : ${x.nom}` : x.nom,
                x.minutes < 60 ? `${x.minutes} min` : heures(x.minutes),
                frDate(x.date),
                x.planned,
                x.arrived,
              ]),
            ...(xs.length > 20 ? { reste: `${xs.length - 20} autres retards.` } : {}),
          },
        }
      : {}),
    aSavoir: [
      "Retard compté au-delà de 5 minutes. Une personne qui n'a pas pointé n'est pas dans cette liste : regardez l'émargement.",
      ...nonLus(d),
    ],
  });
};

/** « Qui est off demain ? » : les personnes de l'équipe sans horaire ce jour-là, absentes ou non. */
export const repos: Reponseur = async (d) => {
  const lue = periodeDe({ ...d, periode: d.periode?.nature === "jour" ? d.periode : null }, "equipe_jour");
  const jour = lue.entiere.from;
  const ids = d.ids.slice(0, SITES_MAX);
  const [horaires, equipe, absents] = await Promise.all([
    whoWorks(d.ctx, ids, jour),
    listEmployees(d.ctx, ids),
    Promise.all(lus(d).map((s) => absencesOfPeriod(d.ctx, s.id, { from: jour, to: jour }))),
  ]);
  const p: PeriodeLue = { ...lue, period: lue.entiere, enCours: false };
  const base = { titre: "Qui ne travaille pas", chiffres: [], liens: [lienSite(d, "/planning", "Voir le planning")] };
  if (!horaires.length)
    return blocChiffres("absences", d, p, {
      ...base,
      texte: "Aucun horaire n'est prévu ce jour-là : le planning n'est pas fait, ou l'établissement est fermé.",
      certitude: "absente",
      sources: ["Planning"],
    });
  const prevus = new Set(horaires.map((h) => h.s.employeeId));
  const absent = new Set(absents.flatMap((a) => a.lines.map((l) => l.id)));
  const libres = equipe.filter(({ employee: e }) => !prevus.has(e.id));
  return blocChiffres("absences", d, p, {
    ...base,
    texte: libres.length
      ? `${pluriel(libres.length, "personne n'a", "personnes n'ont")} aucun horaire le ${frDate(jour)}.`
      : `Toute l'équipe a un horaire le ${frDate(jour)}.`,
    certitude: "sure",
    sources: ["Planning et absences"],
    ...(libres.length
      ? {
          tableau: {
            colonnes: ["Personne", "Équipe", "État"],
            lignes: libres
              .slice(0, 40)
              .map(({ employee: e }) => [nomDe(e), e.team ?? "—", absent.has(e.id) ? "Absence notée" : "Sans horaire"]),
            ...(libres.length > 40 ? { reste: `${libres.length - 40} autres personnes.` } : {}),
          },
        }
      : {}),
    aSavoir: [
      ...(momentDemande(d.texte) ? ["La journée entière est regardée, pas seulement ce moment."] : []),
      ...nonLus(d),
    ],
  });
};

/** « Camille travaille quand cette semaine ? » : ses horaires de la période ; `null` si personne n'est nommé. */
export async function horairesDe(d: Demande): Promise<Bloc | null> {
  const ids = d.ids.slice(0, SITES_MAX);
  const cites = nommees(
    (await listEmployees(d.ctx, ids)).map((x) => x.employee),
    d.ecrit,
  );
  if (!cites.length) return null;
  const semaine = lirePeriode("cette semaine", d.today)!;
  const lue = d.periode ?? { ...semaine, parDefaut: true };
  const p: PeriodeLue = { ...lue, period: lue.entiere, enCours: false };
  const { from, to } = p.entiere;
  const S = schema.shifts;
  const rows = await db
    .select()
    .from(S)
    .where(
      and(
        eq(S.organizationId, d.ctx.organizationId),
        inArray(
          S.employeeId,
          cites.map((e) => e.id),
        ),
        inArray(S.establishmentId, ids),
        between(S.date, from, to),
        eq(S.noShow, false),
        expectedShift(),
      ),
    )
    .orderBy(S.date, S.startTime);
  const noms = cites.map(nomDe);
  return blocChiffres("equipe_jour", d, p, {
    titre: `Horaires : ${noms.join(", ")}`,
    texte: rows.length
      ? rows.length === 1
        ? `${nomDe(cites.find((e) => e.id === rows[0]!.employeeId)!)} travaille le ${frDate(rows[0]!.date)} de ${rows[0]!.startTime.slice(0, 5)} à ${rows[0]!.endTime.slice(0, 5)}.`
        : `${pluriel(rows.length, "horaire prévu", "horaires prévus")}.`
      : `Aucun horaire prévu pour ${noms.join(", ")} sur cette période.`,
    chiffres: [],
    certitude: "sure",
    sources: ["Planning"],
    ...(rows.length > 1
      ? {
          tableau: {
            colonnes: ["Jour", "Horaires", "Personne"],
            lignes: rows
              .slice(0, 40)
              .map((r) => [
                `${nomJour(r.date)} ${frDate(r.date)}`,
                `${r.startTime.slice(0, 5)} à ${r.endTime.slice(0, 5)}`,
                nomDe(cites.find((e) => e.id === r.employeeId)!),
              ]),
            ...(rows.length > 40 ? { reste: `${rows.length - 40} autres horaires.` } : {}),
          },
        }
      : {}),
    liens: [lienSite(d, "/planning", "Voir le planning")],
  });
}

/** Jours travaillés de chacun, comme au relevé d'heures : validé, sinon pointé, sinon prévu au planning. */
async function joursTravailles(d: Demande, equipe: readonly Fiche[], from: string, to: string) {
  const qui = equipe.map((e) => e.id);
  const S = schema.shifts,
    E = schema.clockEvents;
  const [shifts, events] = qui.length
    ? await Promise.all([
        db
          .select()
          .from(S)
          .where(
            and(
              eq(S.organizationId, d.ctx.organizationId),
              inArray(S.employeeId, qui),
              between(S.date, from, to),
              expectedShift(),
            ),
          ),
        db
          .select({ employeeId: E.employeeId, kind: E.kind, at: E.at, status: E.status, day: E.day })
          .from(E)
          .where(
            and(
              eq(E.organizationId, d.ctx.organizationId),
              inArray(E.employeeId, qui),
              between(E.day, from, to),
              ne(E.status, "annule"),
            ),
          ),
      ])
    : [[], []];
  return (id: string) => {
    const mesShifts = shifts.filter((s) => s.employeeId === id),
      mesPointages = events.filter((x) => x.employeeId === id);
    return moisDe(from, to)
      .flatMap((m) =>
        timesheetDays(
          m,
          mesShifts.filter((s) => s.date.startsWith(m)),
          mesPointages.filter((x) => x.day.startsWith(m)),
          [],
        ),
      )
      .filter((j) => j.minutes > 0);
  };
}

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
  let planning = 0,
    connues = 0;
  const lignes = equipe
    .map(({ employee: e, contract }) => {
      const contrat = weekMinutes(contract?.weeklyHours ?? null);
      const semaines = new Map<string, number>();
      for (const j of joursDe(e.id)) {
        const l = lundi(j.date);
        if (!finie(l)) continue;
        connues += 1;
        if (j.method === "planning") planning += 1;
        semaines.set(l, (semaines.get(l) ?? 0) + j.minutes);
      }
      const minutes = [...semaines.values()].reduce((n, m) => {
        const s = splitBeyondContract(m, contrat);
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
    certitude: !connues ? "absente" : planning || lue.enCours ? "partielle" : "sure",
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
      ...(lue.enCours ? [`Compté jusqu'au ${frDate(to)} : la période n'est pas finie.`] : []),
      ...(planning
        ? [`${pluriel(planning, "journée comptée", "journées comptées")} d'après le planning, faute de pointage.`]
        : []),
      ...nonLus(d),
    ],
  });
};

/** « Combien d'heures a fait Alex ? » : la règle du relevé d'heures (validé, sinon pointage, sinon planning). */
export const heuresTravail: Reponseur = async (d) => {
  // Les pointages sont lus ici directement : même droit que la page Pointeuse (C13-025).
  assertPermission(d.ctx, "clock.view");
  const lue = periodeDe(d, "personnel");
  // Aucune comparaison ici : la note habituelle « comparé à la même durée » serait fausse.
  const p: PeriodeLue = { ...lue, enCours: false };
  const { from, to } = p.period;
  const nom = heuresDUnePersonne(d.texte);
  const ids = d.ids.slice(0, SITES_MAX);
  const tous = (await listEmployees(d.ctx, ids, { status: "tous" })).map((x) => x.employee);
  const cites = nommees(tous, d.ecrit);
  const equipe = cites.length || nom ? cites : tous;
  const base = {
    titre: "Heures de travail",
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
    .sort((a, b) => b.minutes - a.minutes);
  const total = lignes.reduce((n, l) => n + l.minutes, 0),
    jours = lignes.reduce((n, l) => n + l.jours, 0);
  return blocChiffres("absences", d, p, {
    ...base,
    texte: !lignes.length
      ? "Aucune heure pointée, validée ou prévue sur cette période."
      : lignes.length === 1
        ? `${lignes[0]!.nom} : ${heures(total)} sur ${pluriel(jours, "jour")}.`
        : `${heures(total)} en tout pour ${pluriel(lignes.length, "personne")}.`,
    certitude: !lignes.length ? "absente" : planning ? "partielle" : "sure",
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

export const reservations: Reponseur = async (d) => {
  // `reservations` est lue ici directement : le droit et l'établissement sont contrôlés avant.
  assertPermission(d.ctx, "reservations.view");
  await Promise.all(lus(d).map((s) => requireEstablishment(d.ctx, s.id)));
  const lue = periodeDe(d, "reservations");
  const p: PeriodeLue = { ...lue, period: lue.entiere, enCours: false };
  // « Combien de no-shows » : les tables réservées qui ne sont pas venues.
  const absents = /(?<= |^)no shows?(?= |$)/.test(d.texte);
  const R = schema.reservations;
  const toutes = await db
    .select({ est: R.establishmentId, day: R.day, time: R.time, covers: R.covers, name: R.name, status: R.status })
    .from(R)
    .where(
      and(
        eq(R.organizationId, d.ctx.organizationId),
        inArray(
          R.establishmentId,
          lus(d).map((s) => s.id),
        ),
        between(R.day, p.entiere.from, p.entiere.to),
        inArray(R.status, absents ? ["no_show"] : [...COUNTED_STATUSES]),
      ),
    )
    .orderBy(R.day, R.time);
  const service = serviceDemande(d.texte) ?? (momentDemande(d.texte) === "soir" ? "soir" : null);
  const xs = service ? toutes.filter((r) => r.time.slice(0, 5) < "17:00" === (service === "midi")) : toutes;
  const couverts = xs.reduce((n, r) => n + r.covers, 0),
    attente = xs.filter((r) => r.status === "en_attente").length;
  const nom = new Map(d.sites.map((s) => [s.id, s.name]));
  return blocChiffres("reservations", d, p, {
    texte: xs.length
      ? `${pluriel(xs.length, absents ? "table réservée non venue" : "réservation", absents ? "tables réservées non venues" : "réservations")}${service ? ` le ${service}` : ""} pour ${pluriel(couverts, "couvert")}${attente ? `, dont ${attente} à confirmer` : ""}.`
      : absents
        ? "Aucune table notée « non venue » sur cette période."
        : `Aucune réservation enregistrée dans ALTAIR${service ? ` le ${service}` : ""} sur cette période.`,
    chiffres: [],
    certitude: xs.length ? "sure" : "partielle",
    sources: ["Réservations enregistrées dans ALTAIR"],
    ...(xs.length
      ? {
          tableau: {
            colonnes: ["Jour", "Heure", "Couverts", "Nom", "État"],
            nombres: [2],
            lignes: xs
              .slice(0, LIGNES_MAX)
              .map((r) => [
                lus(d).length > 1 ? `${frDate(r.day)}, ${nom.get(r.est)}` : frDate(r.day),
                r.time.slice(0, 5),
                String(r.covers),
                r.name,
                statusLabel(r.status),
              ]),
            ...(xs.length > LIGNES_MAX ? { reste: `${xs.length - LIGNES_MAX} autres réservations.` } : {}),
          },
        }
      : {}),
    aSavoir: [
      "Une réservation prise par téléphone ou sur un autre site n'est comptée que si elle est notée dans ALTAIR.",
      ...(service ? ["Midi : avant 17 h. Soir : à partir de 17 h."] : []),
      ...nonLus(d),
    ],
    liens: [lienSite(d, "/reservations-google", "Voir les réservations")],
  });
};
