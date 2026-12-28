/**
 * Marketing › Réservations Google (v0.447) : réservations à venir jour par jour (couverts) et clients récupérés.
 * Lecture seule ; droits `reservations.view` (réservations) et `customers.view` (chiffres clients) ; établissement vérifié.
 */
import { and, asc, desc, eq, gt, gte, inArray, isNull, ne, or, sql } from "drizzle-orm";
import { pushTo } from "@/lib/cache/memo";
import { anyUuid } from "@/lib/db/uuid-list";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, hasPermission, type AccessContext } from "@/lib/auth/permissions";
import { addDays, isCounted } from "@/lib/reservations/rules";
import { seulementRefus } from "@/lib/errors";
import { activeMailConfig } from "@/lib/services/core/mail";
import { requireEstablishment } from "@/lib/services/core/scope";
import { loyaltyStatesFor } from "@/lib/services/marketing/loyalty";
import { birthdayNear } from "@/lib/marketing/rules";
import { loadCustomer } from "@/lib/services/reservations/customers-commun";
import { notRefusedElsewhere } from "@/lib/services/reservations/customers-effacement";
import { visitNotStamped } from "@/lib/services/reservations/visits";

export const UPCOMING_DAYS = 14;

/** Jours passés où une réservation confirmée attend encore « Arrivée » ou « Non venue ». */
export const TO_RECORD_DAYS = 7;

/** Annulations récentes montrées (dates à venir). */
export const CANCELLED_SHOWN = 30;

/** Ce que l'équipe doit savoir du client attendu, tiré de sa fiche. */
export interface Guest {
  id: string;
  vip: boolean;
  allergies: string | null;
  preferences: string | null;
  /** Anniversaire fêté à trois jours près de la réservation (AAAA-MM-JJ), sinon null (C04-311). */
  birthday: string | null;
  /** Récompense de fidélité gagnée et pas encore remise. */
  reward: string | null;
  /** Réservations où le client n'est pas venu dans cet établissement. */
  noShows: number;
  /** Allergie notée sur une autre fiche au même téléphone ou au même e-mail. */
  twin: { id: string; allergies: string } | null;
}

/**
 * Fiches des clients attendus (C04-298) : une allergie, une préférence ou une récompense gagnée n'étaient lisibles qu'en
 * ouvrant la fiche, que personne n'ouvre pendant le service. Seulement avec le droit de voir les clients.
 */
async function guestsOf(
  ctx: AccessContext,
  establishmentId: string,
  ids: string[],
  today: string,
  dbx: DB,
): Promise<Map<string, Guest>> {
  if (!ids.length || !hasPermission(ctx, "customers.view")) return new Map();
  const C = schema.customers;
  const people = await dbx
    .select({ id: C.id, vip: C.vip, allergies: C.allergies, preferences: C.preferences, birthday: C.birthday })
    .from(C)
    .where(and(eq(C.organizationId, ctx.organizationId), isNull(C.anonymizedAt), anyUuid(C.id, ids)));
  const loyalty = await loyaltyStatesFor(ctx.organizationId, establishmentId, today, dbx, ids);
  const R = schema.reservations;
  const missed = await dbx
    .select({ id: R.customerId, n: sql<number>`count(*)::int` })
    .from(R)
    .where(
      and(
        eq(R.organizationId, ctx.organizationId),
        eq(R.establishmentId, establishmentId),
        eq(R.status, "no_show"),
        anyUuid(R.customerId, ids),
      ),
    )
    .groupBy(R.customerId);
  return new Map(
    people.map((p) => [
      p.id,
      {
        ...p,
        reward: loyalty?.states.get(p.id)?.available ? loyalty.program.rewardLabel : null,
        noShows: missed.find((m) => m.id === p.id)?.n ?? 0,
        twin: null,
      },
    ]),
  );
}

/**
 * Un client connu qui réserve en ligne avec une autre adresse reçoit une fiche à part (MK-02) : son allergie restait sur
 * l'ancienne, et la liste ne la disait pas (C04-299). Rend l'autre fiche par téléphone et par e-mail (minuscules).
 * `hidden` : contacts dont l'allergie est notée sur une fiche que la personne ne peut pas lire (sans le droit de voir les
 * clients, ou client d'un autre restaurant). La liste dit qu'elle existe, jamais laquelle (C04-302, C04-303).
 */
async function allergyTwins(
  ctx: AccessContext,
  contacts: { customerId: string | null; phone: string | null; email: string | null }[],
  dbx: DB,
) {
  const seen = new Map<string, { id: string; allergies: string }>(),
    hidden = new Set<string>();
  const phones = [...new Set(contacts.map((c) => c.phone).filter((x) => x !== null))],
    emails = [...new Set(contacts.flatMap((c) => (c.email ? [c.email.trim().toLowerCase()] : [])))];
  // Sa propre fiche aussi : son téléphone a pu changer depuis la réservation.
  const ids = [...new Set(contacts.map((c) => c.customerId).filter((x) => x !== null))];
  if (!phones.length && !emails.length && !ids.length) return { seen, hidden };
  const canRead = hasPermission(ctx, "customers.view");
  const C = schema.customers;
  const rows = await dbx
    .select({ id: C.id, phone: C.phone, email: C.email, allergies: C.allergies })
    .from(C)
    .where(
      and(
        eq(C.organizationId, ctx.organizationId),
        isNull(C.anonymizedAt),
        sql`coalesce(${C.allergies}, '') <> ''`,
        or(
          ids.length ? anyUuid(C.id, ids) : undefined,
          phones.length ? inArray(C.phone, phones) : undefined,
          emails.length ? inArray(sql`lower(trim(${C.email}))`, emails) : undefined,
        ),
      ),
    )
    .orderBy(asc(C.createdAt));
  for (const r of rows) {
    let reach = canRead;
    try {
      if (canRead) await loadCustomer(ctx, r.id, dbx);
    } catch (e) {
      seulementRefus(e); // client d'un autre restaurant, hors de portée de cette personne
      reach = false;
    }
    for (const key of [r.id, r.phone, r.email?.trim().toLowerCase()]) {
      if (!key) continue;
      if (!reach) hidden.add(key);
      else if (!seen.has(key)) seen.set(key, { id: r.id, allergies: r.allergies! });
    }
  }
  return { seen, hidden };
}

/**
 * Réservations à venir, regroupées par jour avec le total des couverts : `days` pour les 14 prochains jours, `later` au-delà
 * (la page publique accepte jusqu'à un an d'avance : une demande lointaine doit se voir et se confirmer, C04-039).
 * `toRecord` : réservations confirmées des 7 derniers jours dont personne n'a noté la venue, et demandes jamais confirmées
 * ni refusées : elles disparaissaient à minuit sans que personne ne le sache (C04-304). Une réservation « Non venue »
 * reste visible le jour même (pour corriger), sans compter dans les couverts. `told` : un e-mail préviendra le client.
 * `allergyHidden` : une allergie est notée, sur une fiche que cette personne ne peut pas lire.
 * `stamped` : sa carte de fidélité a été tamponnée pendant la réservation, il est donc venu (C04-300).
 */
export async function upcomingReservations(
  ctx: AccessContext,
  establishmentId: string,
  today: string,
  dbx: DB = defaultDb,
  now: Date = new Date(),
) {
  assertPermission(ctx, "reservations.view");
  await requireEstablishment(ctx, establishmentId, dbx);
  const R = schema.reservations;
  const lastDay = addDays(today, UPCOMING_DAYS - 1);
  // Le client ne reçoit rien sans adresse, ni sans boîte d'envoi : les boutons le disent avant le geste (C04-281).
  const mailReady = !!(await activeMailConfig(ctx.organizationId, dbx));
  const read = await dbx
    .select({
      id: R.id,
      day: R.day,
      time: R.time,
      covers: R.covers,
      name: R.name,
      phone: R.phone,
      email: R.email,
      status: R.status,
      source: R.source,
      request: R.request,
      customerId: R.customerId,
      startsAt: R.startsAt,
      stamped: sql<boolean>`not (${visitNotStamped})`,
    })
    .from(R)
    .where(
      and(
        eq(R.organizationId, ctx.organizationId),
        eq(R.establishmentId, establishmentId),
        gte(R.day, addDays(today, -TO_RECORD_DAYS)),
        isNull(R.cancelledAt),
        ne(R.status, "annulee"),
      ),
    )
    .orderBy(asc(R.day), asc(R.time));
  const expected = read.filter((r) => r.day >= today).map((r) => r.customerId);
  const guests = await guestsOf(ctx, establishmentId, [...new Set(expected.filter((x) => x !== null))], today, dbx);
  const unknown = read.filter((r) => r.day >= today && !guests.get(r.customerId ?? "")?.allergies);
  const twins = await allergyTwins(ctx, unknown, dbx);
  // Même contact, même jour : souvent une réservation refaite sans annuler la première, deux tables gardées (C04-305).
  const contacts = (r: { phone: string | null; email: string | null }) =>
    [r.phone, r.email?.trim().toLowerCase()].filter((x) => !!x);
  const sameDay = (r: (typeof read)[number]) =>
    r.day >= today && isCounted(r.status)
      ? (byDay.get(r.day) ?? [])
          .filter((x) => x.id !== r.id && contacts(x).some((k) => contacts(r).includes(k)))
          .map((x) => x.time)
      : [];
  const byDay = new Map<string, typeof read>();
  for (const r of read) if (isCounted(r.status)) pushTo(byDay, r.day, r);
  const rows = read.map(({ customerId, startsAt, ...r }) => {
    const over = startsAt <= now;
    const known = (r.day >= today && customerId && guests.get(customerId)) || null;
    const keys = [customerId ?? "", r.phone ?? "", r.email?.trim().toLowerCase() ?? ""];
    const twin = keys.map((k) => twins.seen.get(k)).find(Boolean) ?? null;
    return {
      ...r,
      /** L'heure est passée : plus aucun e-mail ne part au client. */
      over,
      told: mailReady && !!r.email && !over,
      sameDay: sameDay({ ...r, customerId, startsAt }),
      guest: known && { ...known, birthday: birthdayNear(known.birthday, r.day), twin: known.allergies ? null : twin },
      allergyHidden: r.day >= today && !known?.allergies && !(known && twin) && keys.some((k) => twins.hidden.has(k)),
    };
  });
  // Annulées à venir : par erreur (à remettre) ou par le client. Les plus récentes d'abord.
  const cancelled = await dbx
    .select({
      id: R.id,
      day: R.day,
      time: R.time,
      covers: R.covers,
      name: R.name,
      phone: R.phone,
      email: R.email,
      reason: R.cancelReason,
      startsAt: R.startsAt,
    })
    .from(R)
    .where(
      and(
        eq(R.organizationId, ctx.organizationId),
        eq(R.establishmentId, establishmentId),
        gte(R.day, today),
        eq(R.status, "annulee"),
      ),
    )
    .orderBy(desc(R.cancelledAt))
    .limit(CANCELLED_SHOWN);
  const days = new Map<string, { day: string; covers: number; rows: typeof rows }>();
  const future = rows.filter((r) => r.day >= today && (r.status !== "no_show" || r.day === today));
  for (const r of future) {
    const d = days.get(r.day) ?? { day: r.day, covers: 0, rows: [] };
    if (isCounted(r.status)) d.covers += r.covers;
    d.rows.push(r);
    days.set(r.day, d);
  }
  return {
    days: [...days.values()].filter((d) => d.day <= lastDay),
    later: [...days.values()].filter((d) => d.day > lastDay),
    cancelled: cancelled.map(({ email, startsAt, ...r }) => {
      const over = startsAt <= now;
      return { ...r, over, told: mailReady && !!email && !over };
    }),
    /** Venues déjà notées de ces 7 jours, les plus récentes d'abord : un appui à côté se corrige (tour 142). */
    recorded: rows.filter((r) => r.day < today && (r.status === "arrivee" || r.status === "no_show")).reverse(),
    toRecord: rows.filter((r) => r.day < today && (r.status === "confirmee" || r.status === "en_attente")),
    fromGoogle: future.filter((r) => r.source === "google" && r.day <= lastDay && isCounted(r.status)).length,
    // Le midi est passé : cette demande ne se confirme plus, elle se note ou se classe (C04-396).
    pending: future.filter((r) => r.status === "en_attente" && !r.over).length,
  };
}

/**
 * Clients qui attendent une réponse du restaurant (C04-259) : réservations à confirmer, à venir, et demandes de groupe que
 * personne n'a encore rappelées. Seule une alerte à l'arrivée le disait ; lue puis oubliée, le client attendait pour rien.
 * Chaque partie selon le droit d'y répondre, 0 sans lui.
 */
export async function waitingCustomers(
  ctx: AccessContext,
  establishmentId: string,
  today: string,
  dbx: DB = defaultDb,
  now: Date = new Date(),
): Promise<{ bookings: number; firstDay: string | null; requests: { id: string }[] }> {
  await requireEstablishment(ctx, establishmentId, dbx);
  if (!hasPermission(ctx, "reservations.view")) return { bookings: 0, firstDay: null, requests: [] };
  const R = schema.reservations,
    L = schema.leads;
  const [b] = hasPermission(ctx, "reservations.manage")
    ? await dbx
        .select({ n: sql<number>`count(*)::int`, first: sql<string | null>`min(${R.day})::text` })
        .from(R)
        .where(
          and(
            eq(R.organizationId, ctx.organizationId),
            eq(R.establishmentId, establishmentId),
            eq(R.status, "en_attente"),
            isNull(R.cancelledAt),
            gte(R.day, today),
            // Le midi est passé : ce client n'attend plus de réponse (C04-395).
            gt(R.startsAt, now),
          ),
        )
    : [];
  const requests = hasPermission(ctx, "quotes.manage")
    ? await dbx
        .select({ id: L.id })
        .from(L)
        .where(
          and(
            eq(L.organizationId, ctx.organizationId),
            eq(L.establishmentId, establishmentId),
            eq(L.stage, "nouveau"),
            or(isNull(L.eventDate), gte(L.eventDate, today)),
          ),
        )
        .orderBy(asc(L.createdAt))
    : [];
  return { bookings: b?.n ?? 0, firstDay: b?.first ?? null, requests };
}

/** Clients venus réserver dans l'établissement et leurs accords (null si l'utilisateur ne voit pas les clients). */
export async function bookingClients(ctx: AccessContext, establishmentId: string, today: string, dbx: DB = defaultDb) {
  if (!hasPermission(ctx, "customers.view")) return null;
  await requireEstablishment(ctx, establishmentId, dbx);
  const C = schema.customers,
    R = schema.reservations;
  const [r] = await dbx
    .select({
      total: sql<number>`count(*)::int`,
      // Mêmes règles que les envois (C04-318) : un refus sur l'autre fiche du client compte, une adresse ou un numéro une fois.
      email: sql<number>`count(distinct lower(${C.email})) filter (where ${C.consentEmail} and coalesce(${C.email}, '') <> '' and ${notRefusedElsewhere("email")})::int`,
      whatsapp: sql<number>`count(distinct ${C.phone}) filter (where ${C.consentWhatsapp} and coalesce(${C.phone}, '') <> '' and ${C.phone} !~ '^[+]33[1-589]' and ${notRefusedElsewhere("whatsapp")})::int`,
      recent: sql<number>`count(*) filter (where ${C.createdAt} >= ${addDays(today, -29)}::date)::int`,
    })
    .from(C)
    .where(
      and(
        eq(C.organizationId, ctx.organizationId),
        isNull(C.anonymizedAt),
        sql`exists (select 1 from ${R} where ${R.customerId} = ${C.id} and ${R.establishmentId} = ${establishmentId})`,
      ),
    );
  return { total: r?.total ?? 0, email: r?.email ?? 0, whatsapp: r?.whatsapp ?? 0, recent: r?.recent ?? 0 };
}
