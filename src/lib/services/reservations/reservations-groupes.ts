/**
 * Groupes du Club et places vendues en ligne (C04-288). Un groupe de 48 personnes n'était compté qu'au planning : la page de
 * réservation proposait toujours toute la salle au même service, sans que rien ne le dise. Ces services sont montrés, et un
 * geste réduit leurs places ce jour-là (exception de capacité, comme une fermeture) ; un groupe qui change ou qui est annulé
 * les fait revenir dans la liste. Aucune place n'est retirée sans ce geste : la salle du groupe peut être à part.
 */
import { and, asc, eq, gte, inArray, lte, ne } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, type AccessContext } from "@/lib/auth/permissions";
import { addDays, parisInstant, serviceOpensOn, toMinutes } from "@/lib/reservations/rules";
import { unSeulGeste } from "@/lib/services/core/double-geste";
import { requireEstablishment } from "@/lib/services/core/scope";
import { addException, removeExceptions } from "@/lib/services/reservations/reservations-services";

const G = schema.groupBookings,
  S = schema.reservationServices,
  X = schema.reservationExceptions,
  RS = schema.reservationSettings;

/** Repère des places réduites par ce geste : elles suivent le groupe, jamais une fermeture décidée par l'équipe. */
export const GROUP_NOTE = "Places gardées pour un groupe";
/** Le groupe mange ailleurs que dans la salle vendue en ligne : décidé une fois, l'alerte ne revient pas pour ce service. */
export const APART_NOTE = "Groupe dans une salle à part";
/** Fin du déjeuner : un groupe hors des heures du service se range quand même au bon. */
const EVENING = toMinutes("16:00");

export type GroupShortfall = {
  day: string;
  serviceId: string;
  service: string;
  /** Personnes en groupe à ce service (0 : le groupe a été annulé, les places peuvent revenir). */
  people: number;
  /** Dont groupes encore en option chez le Club. */
  option: number;
  /** Places vendues en ligne ou au téléphone aujourd'hui, et ce qu'il en reste une fois le groupe compté. 0 : complet. */
  places: number;
  target: number;
  /** Places du service ce jour-là sans les groupes : limite posée par l'équipe, sinon places habituelles. */
  capacity: number;
  /** Places habituelles du service. */
  usual: number;
};

type Service = typeof S.$inferSelect;

export type ExpectedGroup = { establishmentId: string; day: string; time: string; people: number; option: boolean };

/**
 * Groupes du Club attendus sur ces jours (C04-319) : ils ne sont pas des réservations, et l'accueil, la page Réservations et
 * IA.LTAIR disaient « aucune réservation » un midi où 46 personnes arrivaient.
 */
export async function expectedGroups(
  ctx: AccessContext,
  establishmentIds: readonly string[],
  from: string,
  to: string,
  dbx: DB = defaultDb,
): Promise<ExpectedGroup[]> {
  assertPermission(ctx, "reservations.view");
  if (!establishmentIds.length) return [];
  await Promise.all(establishmentIds.map((id) => requireEstablishment(ctx, id, dbx)));
  const rows = await dbx
    .select({
      establishmentId: G.establishmentId,
      day: G.day,
      time: G.time,
      state: G.state,
      pax: G.pax,
      childPax: G.childPax,
    })
    .from(G)
    .where(
      and(
        eq(G.organizationId, ctx.organizationId),
        inArray(G.establishmentId, [...establishmentIds]),
        gte(G.day, from),
        lte(G.day, to),
        ne(G.state, "annulee"),
      ),
    )
    .orderBy(asc(G.day), asc(G.time));
  return rows.map(({ pax, childPax, state, ...r }) => ({ ...r, people: pax + childPax, option: state === "option" }));
}

/** Service qui reçoit un groupe : celui dont les heures le contiennent, sinon celui du même moment de la journée. */
function serviceOf(services: Service[], g: { day: string; time: string; service: string }): Service | null {
  const open = services.filter((s) => serviceOpensOn(s, g.day));
  const at = toMinutes(g.time);
  const evening = g.service === "diner" || (g.service !== "dejeuner" && at >= EVENING);
  return (
    open.find((s) => toMinutes(s.firstTime) <= at && at <= toMinutes(s.lastTime)) ??
    open.find((s) => toMinutes(s.firstTime) >= EVENING === evening) ??
    null
  );
}

/** Services où la page en ligne vend encore des places qu'un groupe occupe (ou en retire pour un groupe parti). */
export async function groupShortfalls(
  ctx: AccessContext,
  establishmentId: string,
  today: string,
  dbx: DB = defaultDb,
  now: Date = new Date(),
): Promise<GroupShortfall[]> {
  assertPermission(ctx, "reservations.view");
  await requireEstablishment(ctx, establishmentId, dbx);
  const org = ctx.organizationId;
  const [online] = await dbx
    .select({ enabled: RS.onlineEnabled, days: RS.onlineDays })
    .from(RS)
    .where(and(eq(RS.organizationId, org), eq(RS.establishmentId, establishmentId)));
  if (!online?.enabled) return [];
  const last = addDays(today, online.days - 1);
  const groups = await dbx
    .select({ day: G.day, time: G.time, service: G.service, state: G.state, pax: G.pax, childPax: G.childPax })
    .from(G)
    .where(
      and(
        eq(G.organizationId, org),
        eq(G.establishmentId, establishmentId),
        gte(G.day, today),
        lte(G.day, last),
        ne(G.state, "annulee"),
      ),
    );
  const exceptions = await dbx
    .select()
    .from(X)
    .where(and(eq(X.organizationId, org), eq(X.establishmentId, establishmentId), gte(X.day, today), lte(X.day, last)));
  const ours = exceptions.filter((x) => x.note === GROUP_NOTE && x.serviceId);
  if (!groups.length && !ours.length) return [];
  const services = await dbx
    .select()
    .from(S)
    .where(and(eq(S.organizationId, org), eq(S.establishmentId, establishmentId), eq(S.active, true)))
    .orderBy(asc(S.sortOrder), asc(S.firstTime));
  const people = new Map<string, { all: number; option: number }>();
  const add = (day: string, serviceId: string, n: number, option = false) => {
    const was = people.get(`${day}|${serviceId}`) ?? { all: 0, option: 0 };
    people.set(`${day}|${serviceId}`, { all: was.all + n, option: was.option + (option ? n : 0) });
  };
  for (const g of groups) {
    const s = serviceOf(services, g);
    if (s) add(g.day, s.id, g.pax + g.childPax, g.state === "option");
  }
  for (const x of ours) add(x.day, x.serviceId!, 0);
  const out: GroupShortfall[] = [];
  for (const [key, { all: n, option }] of people) {
    const [day, serviceId] = key.split("|") as [string, string];
    const s = services.find((x) => x.id === serviceId);
    // Dernière heure du service passée : il ne se vend plus, rien à garder pour le groupe de ce midi (C04-399).
    if (s && parisInstant(day, s.lastTime, s.lastTime < s.firstTime) <= now) continue;
    // Limite par créneau seulement : rien à retrancher sur un service entier.
    if (!s || s.serviceCapacity === null) continue;
    const here = exceptions.filter((x) => x.day === day && (x.serviceId === null || x.serviceId === serviceId));
    if (here.some((x) => (x.closed && x.note !== GROUP_NOTE) || x.note === APART_NOTE)) continue;
    const mine = here.some((x) => x.note === GROUP_NOTE);
    const limit = (rows: typeof here) => {
      const caps = rows.flatMap((x) => (!x.closed && x.serviceCapacity ? [x.serviceCapacity] : []));
      return caps.length ? Math.min(...caps) : s.serviceCapacity!;
    };
    // Limite posée par l'équipe (travaux, terrasse) : gardée telle quelle, le groupe ne fait que la baisser (CA04-10).
    const capacity = limit(here.filter((x) => x.note !== GROUP_NOTE));
    const places = here.some((x) => x.closed) ? 0 : limit(here);
    const target = Math.max(0, Math.min(capacity, Math.max(capacity, s.serviceCapacity) - n));
    // Places réduites autrement : on ne les remonte jamais, seules celles de ce geste suivent le groupe.
    if (places > target || (mine && places !== target))
      out.push({
        day,
        serviceId,
        service: s.name,
        people: n,
        option,
        places,
        target,
        capacity,
        usual: s.serviceCapacity,
      });
  }
  return out.sort((a, b) => a.day.localeCompare(b.day) || a.service.localeCompare(b.service));
}

/**
 * Aligne les places de ces services sur les groupes : réduites, fermées si la salle est pleine, rendues si le groupe est parti.
 * `apart` : les groupes ont leur propre salle, les places restent entières et la décision est notée.
 */
export async function fitPlacesToGroups(
  ctx: AccessContext,
  establishmentId: string,
  today: string,
  apart = false,
  dbx: DB = defaultDb,
): Promise<number> {
  assertPermission(ctx, "reservations.settings");
  return dbx.transaction(async (t) => {
    const tx = t as unknown as DB;
    await unSeulGeste(t, `fermetures-resa:${establishmentId}`);
    const rows = await groupShortfalls(ctx, establishmentId, today, tx);
    for (const r of rows) {
      const old = await tx
        .select({ id: X.id })
        .from(X)
        .where(
          and(
            eq(X.organizationId, ctx.organizationId),
            eq(X.establishmentId, establishmentId),
            eq(X.day, r.day),
            eq(X.serviceId, r.serviceId),
            // Seulement ce que ce geste a écrit : une limite de l'équipe reste, et la plus petite des deux compte.
            inArray(X.note, [GROUP_NOTE, APART_NOTE]),
          ),
        );
      if (old.length)
        await removeExceptions(
          ctx,
          old.map((x) => x.id),
          tx,
        );
      if (r.people) {
        // Jamais la limite réduite de l'équipe : elle resterait ici après avoir été retirée.
        const target = apart ? Math.max(r.capacity, r.usual) : r.target;
        await addException(
          ctx,
          {
            establishmentId,
            day: r.day,
            serviceId: r.serviceId,
            closed: target === 0,
            serviceCapacity: target || null,
            note: apart ? APART_NOTE : GROUP_NOTE,
          },
          tx,
        );
      }
    }
    return rows.length;
  });
}
