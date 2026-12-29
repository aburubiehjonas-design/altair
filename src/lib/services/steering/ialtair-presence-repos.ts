import { and, eq, inArray, between, ne } from "drizzle-orm";
import { schema, db } from "@/lib/db/pool";
import { expectedShift } from "@/lib/services/team/expected-shifts";
import { pluriel } from "@/lib/format/pluriel";
import { momentDemande } from "@/lib/ialtair/precision";
import { type PeriodeLue, nomJour, lirePeriode } from "@/lib/ialtair/periode";
import { type Bloc } from "@/lib/ialtair/reponse";
import { whoWorks } from "@/lib/services/team/planning-publication";
import { absencesOfPeriod } from "@/lib/services/team/rh-overview";
import { listEmployees } from "@/lib/services/team/team-lecture";
import { timesheetDays } from "@/lib/team/timesheet";
import { addDaysIso } from "@/lib/reports/period";
import {
  type Demande,
  SITES_MAX,
  blocChiffres,
  lienSite,
  type Reponseur,
  periodeDe,
} from "@/lib/services/steering/ialtair-commun";
import { nomDe, lus, frDate, nonLus, nommees, type Fiche } from "@/lib/services/steering/ialtair-presence-commun";
import { moisDe } from "@/lib/services/steering/ialtair-presence-pointages";

/** « Qui est en repos la semaine prochaine ? » : les jours sans horaire de chacun, sur sept jours au plus. */
async function reposSurPeriode(d: Demande, lue: PeriodeLue): Promise<Bloc> {
  const ids = d.ids.slice(0, SITES_MAX);
  const jours: string[] = [];
  for (let j = lue.entiere.from; j <= lue.entiere.to && jours.length < 7; j = addDaysIso(j, 1)) jours.push(j);
  const [equipe, ...parJour] = await Promise.all([
    listEmployees(d.ctx, ids),
    ...jours.map(async (jour) => ({
      jour,
      prevus: new Set((await whoWorks(d.ctx, ids, jour)).map((h) => h.s.employeeId)),
    })),
  ]);
  // Un jour sans aucun horaire : planning pas fait ou fermeture, et non toute l'équipe en repos.
  const faits = parJour.filter((x) => x.prevus.size);
  const court = (j: string) => `${nomJour(j).slice(0, 3)}. ${j.slice(8)}/${j.slice(5, 7)}`;
  const lignes = equipe
    .map(({ employee: e }) => ({ e, libres: faits.filter((x) => !x.prevus.has(e.id)).map((x) => court(x.jour)) }))
    .filter((x) => x.libres.length);
  const periode = { from: jours[0]!, to: jours.at(-1)! };
  return blocChiffres(
    "absences",
    d,
    { ...lue, period: periode, entiere: periode, enCours: false },
    {
      titre: "Qui ne travaille pas",
      texte: faits.length
        ? `${lignes.length ? pluriel(lignes.length, "personne a", "personnes ont") : "Personne n'a"} au moins un jour sans horaire, sur ${pluriel(faits.length, "jour planifié", "jours planifiés")}.`
        : "Aucun horaire n'est prévu sur ces jours : le planning n'est pas fait, ou l'établissement est fermé.",
      chiffres: [],
      certitude: !faits.length ? "absente" : faits.length < jours.length ? "partielle" : "sure",
      sources: ["Planning"],
      ...(lignes.length
        ? {
            tableau: {
              colonnes: ["Personne", "Jours sans horaire"],
              lignes: lignes.slice(0, 20).map((x) => [nomDe(x.e), x.libres.join(", ")]),
              ...(lignes.length > 20 ? { reste: `${lignes.length - 20} autres personnes.` } : {}),
            },
          }
        : {}),
      aSavoir: [
        ...(faits.length && faits.length < jours.length
          ? [
              `${pluriel(jours.length - faits.length, "jour")} sans aucun horaire au planning : non compté${jours.length - faits.length > 1 ? "s" : ""}.`,
            ]
          : []),
        ...(lue.entiere.to > periode.to ? ["Je montre les 7 premiers jours de la période."] : []),
      ],
      liens: [lienSite(d, "/planning", "Voir le planning")],
    },
  );
}

/** « Qui est off demain ? » : les personnes de l'équipe sans horaire ce jour-là, absentes ou non. */
export const repos: Reponseur = async (d) => {
  if (d.periode && d.periode.nature !== "jour") return reposSurPeriode(d, d.periode);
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
  // « Qui travaille avec Yanis demain ? » : toute l'équipe du jour, et non Yanis seul.
  if (!cites.length || /(?<= |^)qui (?:\w+ ){1,2}avec(?= |$)/.test(d.texte)) return null;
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
  // « Yanis finit à quelle heure demain ? » : ses deux services du jour, avec leurs heures.
  const unJour = rows.length > 1 && rows.every((r) => r.date === rows[0]!.date && r.employeeId === rows[0]!.employeeId);
  // « Sasha et Lou demain » : celui qui n'a pas d'horaire est nommé aussi.
  const sansHoraire = rows.length
    ? cites
        .filter((e) => !rows.some((r) => r.employeeId === e.id))
        .map((e) => ` Aucun horaire prévu pour ${nomDe(e)}.`)
        .join("")
    : "";
  const heures = (r: (typeof rows)[number]) => `de ${r.startTime.slice(0, 5)} à ${r.endTime.slice(0, 5)}`;
  return blocChiffres("equipe_jour", d, p, {
    titre: `Horaires : ${noms.join(", ")}`,
    texte: rows.length
      ? rows.length === 1 || unJour
        ? `${nomDe(cites.find((e) => e.id === rows[0]!.employeeId)!)} travaille le ${frDate(rows[0]!.date)} ${rows.map(heures).join(", puis ")}.${sansHoraire}`
        : `${pluriel(rows.length, "horaire prévu", "horaires prévus")}${cites.length === 1 ? ` sur ${pluriel(new Set(rows.map((r) => r.date)).size, "jour")}` : ""}.${sansHoraire}`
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
export async function joursTravailles(d: Demande, equipe: readonly Fiche[], from: string, to: string) {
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
          .select({
            employeeId: E.employeeId,
            establishmentId: E.establishmentId,
            kind: E.kind,
            at: E.at,
            status: E.status,
            day: E.day,
          })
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
