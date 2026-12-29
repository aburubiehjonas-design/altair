/**
 * Oubli de pointage signalé (audit RH R-18, v0.436).
 *
 * Passe du planificateur : un quart d'heure après le début d'un shift publié, si le salarié n'a pas pointé pour ce service
 * (en coupure, le pointage du midi ne vaut pas pour le soir ; un pointage annulé ne compte pas),
 * il reçoit un rappel (cloche, téléphone ou e-mail selon ses préférences « Planning ») et les responsables de la pointeuse
 * de l'établissement une ligne « oubli de pointage ». Une seule fois par shift (`shifts.missed_clock_alert_at`). Seulement
 * dans les établissements qui se servent de la pointeuse (au moins un pointage sur les 30 derniers jours), jamais pour une
 * organisation de démonstration. Rien n'est pointé à la place du salarié.
 */
import { organisationOuverte } from "@/lib/services/core/access";
import { aLieu } from "@/lib/format/lieu";
import { and, asc, eq, gte, inArray, isNull, ne, not } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { toldArrivals } from "@/lib/services/team/annonce-retard";
import { awayAtStart, expectedShift, publishedToEmployee } from "@/lib/services/team/expected-shifts";
import { opensEarly, parisDate, parisHHMM, serviceDay, type ClockKind } from "@/lib/team/clock";
import { kioskStatus, MISSED_CLOCK_AFTER_MINUTES, missedClockDue } from "@/lib/team/emargement";
import { mondayOf } from "@/lib/team/planning";
import { dispatchNotification } from "@/lib/services/core/notification-center";
import { membersWith } from "@/lib/services/core/notification-commun";

const S = schema.shifts,
  CE = schema.clockEvents,
  W = schema.planningWeeks;
/** Un retard annoncé repousse le rappel : le service est regardé plus longtemps après son début. */
const TOLD_WINDOW_MINUTES = 300;
const hm = (t: string) => t.slice(0, 5).replace(":", " h ");

export async function runMissedClockAlerts(
  now: Date = new Date(),
  dbx: DB = defaultDb,
): Promise<{ sent: number; establishments: number }> {
  const all = await alertsOf(serviceDay(now), now, dbx);
  // Entre 3 h et 5 h, les services de ce matin aussi : 4 h 30 n'était rappelé que le lendemain, pour la veille (tour 18).
  if (!opensEarly(parisHHMM(now))) return all;
  const early = await alertsOf(parisDate(now), now, dbx);
  return { sent: all.sent + early.sent, establishments: all.establishments + early.establishments };
}

/** Rappels de la journée `day`. */
async function alertsOf(day: string, now: Date, dbx: DB): Promise<{ sent: number; establishments: number }> {
  const nowHHMM = parisHHMM(now),
    morning = opensEarly(nowHHMM) && parisDate(now) === day;
  const since = new Date(now.getTime() - 30 * 86_400_000);
  const shifts = await dbx
    .select({
      id: S.id,
      org: S.organizationId,
      est: S.establishmentId,
      employeeId: S.employeeId,
      start: S.startTime,
      end: S.endTime,
    })
    .from(S)
    .innerJoin(schema.organizations, eq(schema.organizations.id, S.organizationId))
    .innerJoin(W, and(eq(W.establishmentId, S.establishmentId), eq(W.weekStart, mondayOf(day))))
    .where(
      and(
        eq(S.date, day),
        publishedToEmployee(),
        eq(schema.organizations.isDemo, false),
        organisationOuverte(S.organizationId), // C16-167 : le rappel serait noté comme envoyé
        isNull(S.missedClockAlertAt),
        isNull(S.validatedAt),
        eq(S.noShow, false),
        expectedShift(),
        // Absent le matin sur un service qui déborde l'après-midi : personne ne l'attend à cette heure (C02-075).
        not(awayAtStart()),
      ),
    );
  // Retard annoncé (tour 219) : le responsable le sait déjà. L'oubli n'est signalé qu'un quart d'heure après l'heure dite.
  const started = shifts.filter((s) => s.employeeId && missedClockDue(s.start, nowHHMM, morning, TOLD_WINDOW_MINUTES));
  const told = await toldArrivals(
    started.map((s) => ({ ...s, startTime: s.start })),
    dbx,
  );
  const due = started.filter((s) => {
    const at = told.get(s.id);
    return at
      ? now.getTime() >= at.getTime() + MISSED_CLOCK_AFTER_MINUTES * 60_000
      : missedClockDue(s.start, nowHHMM, morning);
  });
  if (!due.length) return { sent: 0, establishments: 0 };
  const ests = [...new Set(due.map((s) => s.est))];
  // Établissements qui se servent de la pointeuse.
  const using = new Set(
    (
      await dbx
        .selectDistinct({ e: CE.establishmentId })
        .from(CE)
        .where(and(inArray(CE.establishmentId, ests), gte(CE.at, since)))
    ).map((r) => r.e),
  );
  const candidates = due.filter((s) => using.has(s.est));
  if (!candidates.length) return { sent: 0, establishments: 0 };
  // Dernier pointage non annulé de chacun ce jour-là.
  const last = new Map<string, { kind: ClockKind; at: Date }>();
  for (const r of await dbx
    .select({ e: CE.employeeId, kind: CE.kind, at: CE.at })
    .from(CE)
    .where(
      and(
        eq(CE.day, day),
        ne(CE.status, "annule"),
        inArray(
          CE.employeeId,
          candidates.map((s) => s.employeeId!),
        ),
      ),
    )
    .orderBy(asc(CE.at)))
    last.set(r.e, { kind: r.kind as ClockKind, at: r.at });
  const missed = candidates.filter((s) => {
    const shift = { id: s.id, startTime: s.start, endTime: s.end, breakMinutes: 0 };
    const status = kioskStatus({ shifts: [shift], last: last.get(s.employeeId!) ?? null, now, day });
    return status === "en_retard" || status === "absent";
  });
  if (!missed.length) return { sent: 0, establishments: 0 };

  const people = await dbx
    .select({
      id: schema.employees.id,
      firstName: schema.employees.firstName,
      lastName: schema.employees.lastName,
      userId: schema.employees.userId,
      archivedAt: schema.employees.archivedAt,
    })
    .from(schema.employees)
    .where(
      inArray(
        schema.employees.id,
        missed.map((s) => s.employeeId!),
      ),
    );
  const names = await dbx
    .select({ id: schema.establishments.id, name: schema.establishments.name })
    .from(schema.establishments)
    .where(inArray(schema.establishments.id, ests));
  // Pointage au téléphone ouvert dans ce restaurant : le rappel mène droit à l'écran « Pointer » de Mon espace.
  const byPhone = new Set(
    (
      await dbx
        .select({ e: schema.clockQrSettings.establishmentId })
        .from(schema.clockQrSettings)
        .where(
          and(inArray(schema.clockQrSettings.establishmentId, ests), eq(schema.clockQrSettings.phoneEnabled, true)),
        )
    ).map((r) => r.e),
  );
  let sent = 0;
  const touched = new Set<string>();
  const failures: unknown[] = [];
  for (const est of new Set(missed.map((s) => s.est))) {
    // Un restaurant en échec ne prive pas les autres de leurs rappels ; l'échec est signalé à la fin de la passe.
    try {
      const n = await dbx.transaction(async (tx) => {
        const mine = missed.filter((s) => s.est === est);
        // Marqué avant l'envoi : deux passes simultanées n'envoient pas deux fois. Marque et envois vont ensemble (C12-027) :
        // un envoi qui échoue ou un redémarrage n'efface pas le rappel, il repart à la passe suivante.
        const marked = await tx
          .update(S)
          .set({ missedClockAlertAt: now })
          .where(
            and(
              inArray(
                S.id,
                mine.map((s) => s.id),
              ),
              isNull(S.missedClockAlertAt),
            ),
          )
          .returning({ id: S.id });
        const ok = new Set(marked.map((m) => m.id));
        const list = mine
          .filter((s) => ok.has(s.id))
          .map((s) => ({ s, p: people.find((p) => p.id === s.employeeId) }))
          .filter((x) => x.p && !x.p.archivedAt);
        if (!list.length) return 0;
        const org = list[0]!.s.org,
          estName = names.find((n) => n.id === est)?.name ?? "l'établissement";
        for (const { s, p } of list) {
          if (!p!.userId) continue;
          await dispatchNotification(tx, org, [p!.userId], {
            category: "planning",
            kind: "oubli_pointage",
            title: `Pensez à pointer : votre shift a commencé à ${hm(s.start)}`,
            body: `${estName} : aucun pointage pour l'instant. ${byPhone.has(est) ? "Pointez avec votre téléphone ou sur la borne" : "Pointez sur la borne"}, ou prévenez votre responsable.`,
            href: byPhone.has(est) ? "/mon-planning/pointer" : "/mon-planning",
            email: false,
          });
        }
        // Responsable lui-même en retard, et lui seul : il a déjà son rappel, pas une seconde alerte à son propre nom.
        const alone = list.length === 1 ? list[0]!.p!.userId : null;
        const managers = await membersWith(tx, org, "clock.manage", est, alone);
        const label = list
          .map(({ s, p }) => `${p!.firstName} ${p!.lastName.toUpperCase()} (${hm(s.start)})`)
          .join(" · ");
        await dispatchNotification(tx, org, managers, {
          category: "planning",
          kind: "oubli_pointage",
          title:
            list.length === 1
              ? `Oubli de pointage ${aLieu(estName)} : ${list[0]!.p!.firstName} ${list[0]!.p!.lastName.toUpperCase()}`
              : `Oublis de pointage ${aLieu(estName)} : ${list.length} salariés`,
          body: label,
          // Le jour du service : lue le lendemain, l'alerte ouvrait la feuille du jour, sans les absents (C16-302).
          href: `/pointeuse/emargement?e=${est}&d=${day}`,
          email: false,
        });
        return list.length;
      });
      sent += n;
      if (n) touched.add(est);
    } catch (e) {
      failures.push(e);
    }
  }
  if (failures.length) throw failures[0];
  return { sent, establishments: touched.size };
}
