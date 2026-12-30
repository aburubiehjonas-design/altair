/**
 * Feuille de présence (v0.333, demande de Jonas du 11/12/2026) : RH › Feuille de présence, mois par mois, avec le détail
 * d'une semaine ou d'un jour. Pour chaque salarié et chaque jour : l'horaire prévu au planning, l'absence posée, les
 * pointages (arrivée, départ), les heures réalisées (validées à l'émargement, sinon déduites des pointages) et la preuve
 * de présence : photo et signature tracée sur la borne au pointage (gardées 31 jours), puis la signature du planning par
 * le salarié (semaine ou mois, gardée). But : montrer à un contrôleur URSSAF qui était présent, quand, et qui l'a signé.
 *
 * Lecture seule : rien n'est modifié ici. Droit « team.view » ; photos et signatures de borne seulement avec
 * « clock.manage » (comme l'émargement).
 */
import { lirePreuve } from "@/lib/services/team/preuves-pointage";
import { withVisibleKinds } from "@/lib/team/absence-privacy";
import { LectureGardee, empreinteDe } from "@/lib/cache/empreinte";
import { groupBy } from "@/lib/cache/memo";
import { logged } from "@/lib/fallback";
import { isCalendarDay } from "@/lib/format/date-heure";
import { pluriel } from "@/lib/format/pluriel";
import { and, asc, eq, gte, inArray, isNotNull, lte, ne, or } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { mapLimit } from "@/lib/db/concurrency";
import { employeeTransfers, homeOn } from "@/lib/services/team/employee-homes";
import { absenceWhileEmployed, expectedShift } from "@/lib/services/team/expected-shifts";
import { assertPermission, hasPermission, type AccessContext } from "@/lib/auth/permissions";
import { buildSessions, parisHHMM, serviceDay, stillWorking, type ClockKind } from "@/lib/team/clock";
import { clockUnfinished } from "@/lib/team/day-hours";
import { addDays, mondayOf, realWorkedMinutes, workedMinutes } from "@/lib/team/planning";
import { requireEstablishment } from "@/lib/services/core/scope";
import { renderPresenceSheetPdf } from "@/lib/team/presence-sheet-pdf";
import {
  monthSignatures,
  weekSignatures,
  type MonthSignatureStatus,
  type SignatureStatus,
} from "@/lib/services/team/planning-signatures";
import { periodBounds } from "@/lib/services/team/planning-signatures-commun";

export type PresenceView = "mois" | "semaine" | "jour";
export const PRESENCE_VIEWS: { key: PresenceView; label: string }[] = [
  { key: "mois", label: "Mois" },
  { key: "semaine", label: "Semaine" },
  { key: "jour", label: "Jour" },
];
export const isPresenceView = (v: unknown): v is PresenceView => v === "mois" || v === "semaine" || v === "jour";

/**
 * Preuve du jour : « emarge » (pointé avec photo et signature sur la borne), « pointe » (pointé, sans photo ni signature
 * gardée : téléphone, saisie du responsable, ou plus de 31 jours), « valide » (heures validées sans pointage),
 * « absent » (noté « pas venu »), « a_trancher » (noté « pas venu » alors qu'une arrivée est pointée : 0 h en paie tant que le responsable n'a pas tranché, C02-152), « a_valider » (pointé hors ligne, le responsable n'a pas encore accepté), « manquant » (prévu, jour passé, aucun pointage), « a_venir » (prévu, pas encore passé),
 * « absence » (absence posée), « aucun » (rien ce jour-là).
 */
export type PresenceProof =
  | "emarge"
  | "pointe"
  | "valide"
  | "absent"
  | "a_trancher"
  | "a_valider"
  | "manquant"
  | "a_venir"
  | "absence"
  | "repos"
  | "aucun";

export interface PresencePunch {
  id: string;
  kind: ClockKind;
  time: string;
  source: string;
  photo: boolean;
  signature: boolean;
}
export interface PresenceDay {
  date: string;
  planned: { start: string; end: string; breakMinutes: number }[];
  absences: { kind: string; part: string }[];
  arrival: PresencePunch | null;
  departure: PresencePunch | null;
  punches: PresencePunch[];
  /** Pointages faits hors ligne qui attendent l'accord du responsable : montrés, jamais comptés en heures. */
  pending: { kind: ClockKind; time: string }[];
  /** Minutes prévues au planning (pauses déduites). */ plannedMin: number;
  /** Minutes réalisées : validées à l'émargement, sinon pointées ; null sans donnée. */ workedMin: number | null;
  breakMin: number | null;
  validated: boolean;
  /** Jour passé, non validé, avec un départ ou une arrivée oublié (tour 37) : les heures montrées ne sont pas toute la journée. */
  incomplete: boolean;
  proof: PresenceProof;
}
export interface PresenceSignature {
  status: MonthSignatureStatus | SignatureStatus;
  label: string;
  signedAt: Date | null;
  png: Uint8Array | null;
  detail: string;
}
export interface PresenceRow {
  employee: { id: string; name: string; team: string };
  days: PresenceDay[];
  plannedMin: number;
  workedMin: number;
  daysPresent: number;
  daysEmarged: number;
  daysMissing: number;
  daysIncomplete: number;
  signature: PresenceSignature;
}
export interface PresenceSheet {
  view: PresenceView;
  start: string;
  end: string;
  today: string;
  establishment: { id: string; name: string };
  dates: string[];
  rows: PresenceRow[];
  canSeeProof: boolean;
}

const nameOf = (e: { firstName: string; lastName: string; birthName: string }) =>
  `${e.firstName} ${(e.lastName || e.birthName).toUpperCase()}`.trim();

/** Bornes de la vue : le mois, la semaine (lundi → dimanche) ou le jour de `anchor`. */
export function presenceBounds(view: PresenceView, anchor: string): { start: string; end: string } {
  if (view === "jour") return { start: anchor, end: anchor };
  return periodBounds(view === "mois" ? "mois" : "semaine", anchor);
}

/** Période précédente ou suivante (même vue). */
export function shiftAnchor(view: PresenceView, anchor: string, n: number): string {
  if (view === "jour") return addDays(anchor, n);
  if (view === "semaine") return addDays(mondayOf(anchor), 7 * n);
  const [y, m] = anchor.split("-").map(Number) as [number, number];
  const d = new Date(Date.UTC(y, m - 1 + n, 1));
  return d.toISOString().slice(0, 10);
}

/** Repos et jour férié chômé : le salarié n'était pas attendu, ce n'est pas une absence. */
const REST_KINDS: ReadonlySet<string> = new Set([
  "repos_hebdo",
  "recuperation",
  "repos_comp_nuit",
  "recup_ferie",
  "recup_bande",
  "ferie",
]);

/** Classement de la preuve d'une journée (pur, testé). */
export function dayProof(input: {
  planned: number;
  absences: readonly string[];
  punches: PresencePunch[];
  pending: number;
  validated: boolean;
  noShow: boolean;
  date: string;
  today: string;
}): PresenceProof {
  const arrival = input.punches.find((p) => p.kind === "in");
  if (arrival && input.noShow && input.validated) return "a_trancher";
  if (arrival && arrival.photo && arrival.signature) return "emarge";
  if (input.punches.length) return "pointe";
  if (input.noShow) return "absent";
  if (input.validated) return "valide";
  // Le salarié a pointé, sans réseau : écrire « aucun pointage » sur une feuille de contrôle serait faux (AP-101).
  if (input.pending) return "a_valider";
  if (input.planned) return input.date < input.today ? "manquant" : "a_venir";
  // Un repos n'est pas une absence : la feuille part à l'inspection du travail (C02-116).
  if (input.absences.length) return input.absences.every((k) => REST_KINDS.has(k)) ? "repos" : "absence";
  return "aucun";
}

export const PROOF_LABELS: Record<PresenceProof, string> = {
  emarge: "Émargé (photo + signature)",
  pointe: "Pointé",
  valide: "Heures validées sans pointage",
  absent: "Pas venu",
  a_trancher: "Pointé, noté « pas venu »",
  a_valider: "Pointage à valider",
  manquant: "Prévu, aucun pointage",
  a_venir: "À venir",
  absence: "Absence posée",
  repos: "Repos",
  aucun: "",
};

const SIGN_LABELS: Record<MonthSignatureStatus | SignatureStatus, string> = {
  signe: "Signé",
  partiel: "Signé en partie",
  a_resigner: "À re-signer (planning modifié)",
  non_signe: "Non signé",
  aucun: "Rien à signer",
  envoye: "Envoyé, pas encore signé",
  non_envoye: "Non envoyé",
};

/**
 * Absences posées pendant que le salarié était dans cet établissement : après une mutation, celles d'avant restent à la feuille
 * du restaurant quitté (C02-067).
 */
async function absencesHere(org: string, establishmentId: string, start: string, end: string, dbx: DB) {
  const PA = schema.planningAbsences,
    E = schema.employees;
  const transfers = await employeeTransfers(org, dbx);
  const left = [...new Set(transfers.filter((t) => t.from === establishmentId).map((t) => t.employeeId))];
  const rows = await dbx
    .select({ employeeId: PA.employeeId, date: PA.date, kind: PA.kind, part: PA.part, home: E.establishmentId })
    .from(PA)
    .innerJoin(E, eq(E.id, PA.employeeId))
    .where(
      and(
        eq(PA.organizationId, org),
        left.length
          ? or(eq(E.establishmentId, establishmentId), inArray(PA.employeeId, left))
          : eq(E.establishmentId, establishmentId),
        gte(PA.date, start),
        lte(PA.date, end),
        absenceWhileEmployed(),
      ),
    );
  return rows
    .filter((a) => homeOn(transfers, { id: a.employeeId, establishmentId: a.home }, a.date) === establishmentId)
    .map(({ employeeId, date, kind, part }) => ({ employeeId, date, kind, part }));
}

/** Feuille de présence d'un établissement pour la vue choisie. */
export async function presenceSheet(
  ctx: AccessContext,
  establishmentId: string,
  view: PresenceView,
  anchor: string,
  now: Date = new Date(),
  dbx: DB = defaultDb,
): Promise<PresenceSheet> {
  assertPermission(ctx, "team.view");
  const est = await requireEstablishment(ctx, establishmentId, dbx);
  if (!isCalendarDay(anchor)) throw new Error("Date incomplète : choisissez le jour, le mois et l'année.");
  const { start, end } = presenceBounds(view, anchor);
  const today = serviceDay(now);
  const canSeeProof = hasPermission(ctx, "clock.manage");
  const org = ctx.organizationId;
  const S = schema.shifts,
    CE = schema.clockEvents,
    E = schema.employees;

  const [shifts, allEvents, allAbsences] = await Promise.all([
    dbx
      .select()
      .from(S)
      .where(
        and(
          eq(S.organizationId, org),
          eq(S.establishmentId, establishmentId),
          gte(S.date, start),
          lte(S.date, end),
          expectedShift(),
        ),
      )
      .orderBy(asc(S.date), asc(S.startTime)),
    dbx
      .select()
      .from(CE)
      .where(
        and(
          eq(CE.organizationId, org),
          eq(CE.establishmentId, establishmentId),
          gte(CE.day, start),
          lte(CE.day, end),
          ne(CE.status, "annule"),
        ),
      )
      .orderBy(asc(CE.at)),
    absencesHere(org, establishmentId, start, end, dbx),
  ]);
  const absences = withVisibleKinds(ctx, allAbsences);
  const events = allEvents.filter((e) => e.status === "ok"),
    waiting = allEvents.filter((e) => e.status === "a_valider");
  const ids = [
    ...new Set([
      ...shifts.flatMap((s) => (s.employeeId ? [s.employeeId] : [])),
      ...allEvents.map((e) => e.employeeId),
      ...absences.map((a) => a.employeeId),
    ]),
  ];
  const dates: string[] = [];
  for (let d = start; d <= end; d = addDays(d, 1)) dates.push(d);
  if (!ids.length)
    return { view, start, end, today, establishment: { id: est.id, name: est.name }, dates, rows: [], canSeeProof };

  const proofCond = (T: typeof schema.clockEventPhotos | typeof schema.clockEventSignatures) =>
    and(eq(T.organizationId, org), eq(CE.establishmentId, establishmentId), gte(CE.day, start), lte(CE.day, end));
  const [people, photos, signatures, signs] = await Promise.all([
    dbx
      .select()
      .from(E)
      .where(and(eq(E.organizationId, org), inArray(E.id, ids))),
    dbx
      .select({ id: schema.clockEventPhotos.eventId })
      .from(schema.clockEventPhotos)
      .innerJoin(CE, eq(CE.id, schema.clockEventPhotos.eventId))
      .where(proofCond(schema.clockEventPhotos)),
    dbx
      .select({ id: schema.clockEventSignatures.eventId })
      .from(schema.clockEventSignatures)
      .innerJoin(CE, eq(CE.id, schema.clockEventSignatures.eventId))
      .where(proofCond(schema.clockEventSignatures)),
    signatureStates(ctx, establishmentId, view, start, ids, dbx),
  ]);
  const hasPhoto = new Set(photos.map((p) => p.id)),
    hasSign = new Set(signatures.map((p) => p.id));

  // Audit vitesse du 23/12/2026 : rangés une fois par salarié et par jour (avant : tout le mois refiltré pour chaque case).
  const cell = (employeeId: string | null, date: string) => `${employeeId}|${date}`;
  const shiftsBy = groupBy(shifts, (s) => cell(s.employeeId, s.date)),
    absencesBy = groupBy(absences, (a) => cell(a.employeeId, a.date)),
    eventsBy = groupBy(events, (e) => cell(e.employeeId, e.day)),
    waitingBy = groupBy(waiting, (e) => cell(e.employeeId, e.day));
  const rows: PresenceRow[] = [];
  for (const p of people) {
    const days: PresenceDay[] = dates.map((date) => {
      const sh = shiftsBy.get(cell(p.id, date)) ?? [];
      const ab = (absencesBy.get(cell(p.id, date)) ?? []).map((a) => ({ kind: a.kind, part: a.part }));
      const ev = eventsBy.get(cell(p.id, date)) ?? [];
      const punches: PresencePunch[] = ev.map((e) => ({
        id: e.id,
        kind: e.kind as ClockKind,
        time: parisHHMM(e.at),
        source: e.source,
        photo: hasPhoto.has(e.id),
        signature: hasSign.has(e.id),
      }));
      const pending = (waitingBy.get(cell(p.id, date)) ?? []).map((e) => ({
        kind: e.kind as ClockKind,
        time: parisHHMM(e.at),
      }));
      const { sessions } = buildSessions(ev.map((e) => ({ kind: e.kind as ClockKind, at: e.at })));
      const closed = sessions.filter((x) => x.end);
      const worked = sh.filter((s) => !s.noShow);
      const validated = sh.length > 0 && sh.every((s) => s.validatedAt);
      let workedMin: number | null = null,
        breakMin: number | null = null;
      // Tout validé passe avant les pointages, « pas venu » compris : sinon la feuille comptait des heures que la paie met à 0.
      if (validated) {
        // Même calcul que la paie (nuit du changement d'heure comprise).
        workedMin = worked.reduce((t, s) => t + (realWorkedMinutes(s) ?? 0), 0);
        if (worked.length) breakMin = worked.reduce((t, s) => t + (s.actualBreakMinutes ?? s.breakMinutes), 0);
      } else if (closed.length) {
        workedMin = closed.reduce((t, x) => t + (x.workedMinutes ?? 0), 0);
        breakMin = closed.reduce((t, x) => t + x.breakMinutes, 0);
      } else if (worked.some((s) => s.validatedAt)) {
        // Coupure validée à moitié, sans pointage : les heures déjà validées comptent, comme pour la paie (C02-064).
        const done = worked.filter((s) => s.validatedAt);
        workedMin = done.reduce((t, s) => t + (realWorkedMinutes(s) ?? 0), 0);
        breakMin = done.reduce((t, s) => t + (s.actualBreakMinutes ?? s.breakMinutes), 0);
      }
      const plannedMin = worked.reduce((t, s) => t + workedMinutes(s), 0);
      const lastOut = [...punches].reverse().find((x) => x.kind === "out") ?? null;
      return {
        date,
        planned: sh.map((s) => ({ start: s.startTime, end: s.endTime, breakMinutes: s.breakMinutes })),
        absences: ab,
        arrival: punches.find((x) => x.kind === "in") ?? null,
        departure: lastOut,
        punches,
        pending,
        plannedMin,
        workedMin,
        breakMin,
        validated,
        // Un pointage à accepter est peut-être celui qui manque : la feuille le montre déjà.
        incomplete:
          !validated &&
          date < today &&
          !pending.length &&
          clockUnfinished(ev) &&
          !stillWorking(sessions, sh, date, now),
        proof: dayProof({
          planned: sh.length,
          absences: ab.map((a) => a.kind),
          punches,
          pending: pending.length,
          validated,
          noShow: sh.length > 0 && sh.every((s) => s.noShow),
          date,
          today,
        }),
      };
    });
    const present = days.filter((d) => (d.workedMin ?? 0) > 0 || d.punches.length);
    rows.push({
      employee: { id: p.id, name: nameOf(p), team: p.team },
      days,
      plannedMin: days.reduce((t, d) => t + d.plannedMin, 0),
      workedMin: days.reduce((t, d) => t + (d.workedMin ?? 0), 0),
      daysPresent: present.length,
      daysEmarged: days.filter((d) => d.proof === "emarge").length,
      daysMissing: days.filter((d) => d.proof === "manquant").length,
      daysIncomplete: days.filter((d) => d.incomplete).length,
      signature: signs.get(p.id) ?? {
        status: "aucun",
        label: SIGN_LABELS.aucun,
        signedAt: null,
        png: null,
        detail: "",
      },
    });
  }
  rows.sort(
    (a, b) =>
      a.employee.team.localeCompare(b.employee.team, "fr") || a.employee.name.localeCompare(b.employee.name, "fr"),
  );
  return { view, start, end, today, establishment: { id: est.id, name: est.name }, dates, rows, canSeeProof };
}

/** Un mois d'un salarié, pour le dossier de contrôle : signature du planning et jours prévus sans aucun pointage. */
export interface PresenceMonth {
  month: string;
  signature: MonthSignatureStatus;
  daysMissing: number;
  /** Des heures au planning ou une absence posée. */ planned: boolean;
}

type LignePresence = PresenceMonth & { id: string };
const KEPT_MONTHS = new LectureGardee<LignePresence[]>((v) => v.length);

/**
 * Mêmes réponses que `presenceSheet` en vue mois (signature, jours manquants, mois prévu), sans construire les feuilles :
 * le dossier de contrôle les calculait mois par mois, avec chaque pointage, photo et signature, pour n'en garder que ces
 * trois valeurs (audit vitesse 360°, C10-019). `months` : mois qui se suivent, du plus ancien au plus récent. Gardées tant
 * qu'aucune table lue n'a changé : Administratif relisait un an de services et de pointages à chaque ouverture (C10-064).
 */
export async function presenceMonths(
  ctx: AccessContext,
  establishmentId: string,
  months: readonly string[],
  now: Date = new Date(),
  dbx: DB = defaultDb,
): Promise<Map<string, PresenceMonth[]>> {
  assertPermission(ctx, "team.view");
  await requireEstablishment(ctx, establishmentId, dbx);
  const out = new Map<string, PresenceMonth[]>();
  if (!months.length) return out;
  const start = presenceBounds("mois", `${months[0]!}-01`).start,
    end = presenceBounds("mois", `${months.at(-1)!}-01`).end;
  const today = serviceDay(now),
    org = ctx.organizationId;
  const load = () => presenceMonthsUncached(ctx, establishmentId, months, { start, end, today }, dbx);
  // Les semaines signées débordent du mois : semaines entières. Un salarié peut avoir travaillé ailleurs : toute l'organisation.
  const jours = { from: mondayOf(start), to: addDays(mondayOf(end), 6) };
  const rows =
    dbx !== defaultDb
      ? await load()
      : await KEPT_MONTHS.lire(
          `${org}|${establishmentId}|${months.join(",")}|${today}`,
          () =>
            empreinteDe(defaultDb, [
              { suivie: "shifts", org, jours },
              { suivie: "clock_events", org, jours },
              { suivie: "planning_absences", org, jours },
              ...[schema.planningSignatures, schema.employees, schema.employeeContracts].map((table) => ({
                table,
                where: eq(table.organizationId, org),
              })),
              // Les mutations sont lues dans le journal (`employeeTransfers`).
              {
                table: schema.auditLog,
                where: and(eq(schema.auditLog.organizationId, org), eq(schema.auditLog.action, "employee.transfer")),
              },
            ]),
          load,
        );
  for (const { id, ...m } of rows) out.set(id, [...(out.get(id) ?? []), m]);
  return out;
}

async function presenceMonthsUncached(
  ctx: AccessContext,
  establishmentId: string,
  months: readonly string[],
  { start, end, today }: { start: string; end: string; today: string },
  dbx: DB,
): Promise<LignePresence[]> {
  const org = ctx.organizationId;
  const out: LignePresence[] = [];
  const S = schema.shifts,
    CE = schema.clockEvents;
  const [shifts, punched, absences] = await Promise.all([
    dbx
      .select({
        employeeId: S.employeeId,
        date: S.date,
        startTime: S.startTime,
        endTime: S.endTime,
        breakMinutes: S.breakMinutes,
        noShow: S.noShow,
        validated: isNotNull(S.validatedAt).mapWith(Boolean),
      })
      .from(S)
      .where(
        and(
          eq(S.organizationId, org),
          eq(S.establishmentId, establishmentId),
          gte(S.date, start),
          lte(S.date, end),
          expectedShift(),
        ),
      ),
    dbx
      .selectDistinct({ employeeId: CE.employeeId, date: CE.day })
      .from(CE)
      .where(
        and(
          eq(CE.organizationId, org),
          eq(CE.establishmentId, establishmentId),
          gte(CE.day, start),
          lte(CE.day, end),
          ne(CE.status, "annule"),
        ),
      ),
    absencesHere(org, establishmentId, start, end, dbx),
  ]);
  const cell = (x: { employeeId: string | null; date: string }) => `${x.employeeId}|${x.date}`;
  const punchedOn = new Set(punched.map(cell));
  // Les signatures de tous les mois sont lues ensemble : un dossier d'un an attendait douze lectures à la suite.
  const byMonth = await mapLimit(dbx, months, 4, async (month) => {
    const inMonth = (x: { date: string }) => x.date.startsWith(month);
    const mine = shifts.filter((s) => s.employeeId && inMonth(s)),
      off = absences.filter(inMonth);
    const ids = [...new Set([...mine, ...punched.filter(inMonth), ...off].map((x) => x.employeeId!))];
    return { month, mine, off, ids, signatures: await monthSignatures(ctx, ids, month, dbx) };
  });
  for (const { month, mine, off, ids, signatures } of byMonth) {
    const planned = new Set(off.map((a) => a.employeeId));
    const missing = new Map<string, number>();
    for (const [key, day] of groupBy(mine, cell)) {
      const id = day[0]!.employeeId!,
        date = day[0]!.date;
      if (day.some((s) => !s.noShow && workedMinutes(s) > 0)) planned.add(id);
      // Même règle que `dayProof` : ni pointé (même hors ligne), ni noté « pas venu », ni validé, et le jour est passé.
      if (date >= today || punchedOn.has(key) || day.every((s) => s.noShow) || day.every((s) => s.validated)) continue;
      missing.set(id, (missing.get(id) ?? 0) + 1);
    }
    for (const id of ids)
      out.push({
        id,
        month,
        signature: signatures.get(id)?.status ?? "aucun",
        daysMissing: missing.get(id) ?? 0,
        planned: planned.has(id),
      });
  }
  return out;
}

/** Signature du planning par salarié : celle du mois (vue mois), sinon celle de la semaine qui contient la période. */
async function signatureStates(
  ctx: AccessContext,
  establishmentId: string,
  view: PresenceView,
  start: string,
  ids: string[],
  dbx: DB,
): Promise<Map<string, PresenceSignature>> {
  const out = new Map<string, PresenceSignature>();
  if (view === "mois") {
    for (const [id, s] of await monthSignatures(ctx, ids, start.slice(0, 7), dbx)) {
      const detail =
        s.status === "partiel"
          ? `${pluriel(s.weeksSigned, "semaine")} sur ${s.weeksTotal}`
          : s.periods.map((x) => x.label).join(", ");
      out.set(id, { status: s.status, label: SIGN_LABELS[s.status], signedAt: s.signedAt, png: s.png, detail });
    }
    return out;
  }
  const monday = mondayOf(start);
  const states = await weekSignatures(ctx, establishmentId, monday, dbx);
  // Image de la signature apposée (semaine, ou mois qui la couvre) pour l'afficher à côté.
  const P = schema.planningSignatures;
  const months = [...new Set([monday.slice(0, 7), addDays(monday, 6).slice(0, 7)])].map((m) => `${m}-01`);
  const pngs = ids.length
    ? await dbx
        .select({ employeeId: P.employeeId, period: P.period, start: P.weekStart, png: P.signaturePng })
        .from(P)
        .where(
          and(
            eq(P.organizationId, ctx.organizationId),
            inArray(P.employeeId, ids),
            or(
              and(eq(P.period, "semaine"), eq(P.weekStart, monday)),
              and(eq(P.period, "mois"), inArray(P.weekStart, months)),
            ),
          ),
        )
    : [];
  for (const id of ids) {
    const st = states.get(id);
    if (!st) continue;
    const img =
      st.status === "signe"
        ? pngs.find((x) => x.employeeId === id && (st.via === "mois" ? x.period === "mois" : x.period === "semaine"))
        : undefined;
    out.set(id, {
      status: st.status,
      label: SIGN_LABELS[st.status],
      signedAt: st.signedAt,
      png: img ? new Uint8Array(img.png) : null,
      detail: st.via === "mois" ? "signé avec le mois" : st.via === "semaine" ? "signé pour la semaine" : "",
    });
  }
  return out;
}

const MONTHS = [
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
];
const frLong = (iso: string) =>
  `${Number(iso.slice(8, 10)) === 1 ? "1er" : Number(iso.slice(8, 10))} ${MONTHS[Number(iso.slice(5, 7)) - 1]} ${iso.slice(0, 4)}`;
/** Libellé de la période : « décembre 2026 », « semaine du 7 décembre 2026 au 13 décembre 2026 », « 11 décembre 2026 ». */
export function presencePeriodLabel(view: PresenceView, start: string, end: string) {
  if (view === "mois") return `${MONTHS[Number(start.slice(5, 7)) - 1]} ${start.slice(0, 4)}`;
  if (view === "semaine") return `semaine du ${frLong(start)} au ${frLong(end)}`;
  return frLong(start);
}

/**
 * Feuille de présence en PDF pour la vue choisie. Les signatures de borne (encore gardées) ne figurent que pour une
 * personne qui a le droit de les voir (« clock.manage »). Le téléchargement est journalisé par la route.
 */
export async function presenceSheetPdf(
  ctx: AccessContext,
  establishmentId: string,
  view: PresenceView,
  anchor: string,
  now: Date = new Date(),
  dbx: DB = defaultDb,
) {
  const sheet = await presenceSheet(ctx, establishmentId, view, anchor, now, dbx);
  const kioskSignatures = new Map<string, Uint8Array>();
  if (sheet.canSeeProof) {
    const ids = sheet.rows.flatMap((r) => r.days.flatMap((d) => (d.arrival?.signature ? [d.arrival.id] : [])));
    for (let i = 0; i < ids.length; i += 500) {
      const part = ids.slice(i, i + 500);
      const rows = await dbx
        .select({
          id: schema.clockEventSignatures.eventId,
          data: schema.clockEventSignatures.data,
          mime: schema.clockEventSignatures.mime,
        })
        .from(schema.clockEventSignatures)
        .where(
          and(
            eq(schema.clockEventSignatures.organizationId, ctx.organizationId),
            inArray(schema.clockEventSignatures.eventId, part),
          ),
        );
      for (const r of rows) {
        if (r.mime !== "image/png") continue;
        // Une signature abîmée ne prive pas de toute la feuille : la ligne garde son texte (C12-349).
        const data = await lirePreuve("signature", ctx.organizationId, r.id, r.data).catch(
          logged("signature illisible, feuille de présence", null),
        );
        if (data) kioskSignatures.set(r.id, new Uint8Array(data));
      }
    }
  }
  const generatedAt = new Intl.DateTimeFormat("fr-FR", {
    timeZone: "Europe/Paris",
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(now);
  const bytes = await renderPresenceSheetPdf({
    establishment: sheet.establishment.name,
    periodLabel: presencePeriodLabel(view, sheet.start, sheet.end),
    generatedAt,
    newPagePerEmployee: view === "mois",
    rows: sheet.rows,
    kioskSignatures,
  });
  const slug = view === "mois" ? sheet.start.slice(0, 7) : view === "semaine" ? `semaine-${sheet.start}` : sheet.start;
  return { bytes, fileName: `feuille-de-presence-${slug}.pdf`, employees: sheet.rows.length };
}
