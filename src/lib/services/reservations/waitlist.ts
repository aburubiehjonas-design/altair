/**
 * Liste d'attente des réservations (v0.162).
 * - Inscription : jour, plage horaire souhaitée, couverts, contact (téléphone ou e-mail).
 * - Automatique : dès qu'une réservation est annulée, la place libérée est proposée par e-mail à la première personne
 *   inscrite qui convient (même jour, heure dans sa plage, couverts suffisants) ; réglable par établissement.
 * - Sinon, la page signale les créneaux où il reste des places pour appeler la personne, et un clic crée la réservation.
 * Aucune donnée supprimée : une inscription retirée garde son motif.
 */
import { and, asc, eq, gte, sql } from "drizzle-orm";
import { z } from "zod";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, type AccessContext } from "@/lib/auth/permissions";
import { normalizePhone, pickWaitlistMatch } from "@/lib/reservations/rules";
import { waitlistOfferMail } from "@/lib/mail/messages";
import { activeMailConfig, enqueueMail } from "@/lib/services/core/mail";
import { availability, createReservation, ReservationError } from "@/lib/services/reservations/reservations";
import { writeAudit } from "@/lib/services/core/audit";
import { requireEstablishment } from "@/lib/services/core/scope";

type Tx = Parameters<Parameters<DB["transaction"]>[0]>[0];
const isUuid = (v: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
const hhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Heure invalide (HH:MM)");

export const waitlistSchema = z
  .object({
    establishmentId: z.string().uuid("Établissement obligatoire"),
    day: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Date invalide"),
    timeFrom: hhmm,
    timeTo: hhmm,
    covers: z.coerce.number().int().min(1, "Au moins 1 couvert").max(500, "500 couverts au plus"),
    name: z.string().trim().min(1, "Nom du client obligatoire").max(80),
    phone: z
      .string()
      .trim()
      .max(30)
      .optional()
      .nullable()
      .transform((v) => v || null),
    email: z
      .string()
      .trim()
      .toLowerCase()
      .max(200)
      .optional()
      .nullable()
      .transform((v) => v || null)
      .refine((v) => v === null || z.string().email().safeParse(v).success, "Adresse e-mail invalide"),
    note: z
      .string()
      .trim()
      .max(500)
      .optional()
      .nullable()
      .transform((v) => v || null),
  })
  .refine((v) => v.timeTo >= v.timeFrom, { message: "La fin de la plage horaire doit suivre son début" })
  .refine((v) => v.phone || v.email, { message: "Indiquez un téléphone ou un e-mail pour prévenir le client" });

export async function addToWaitlist(
  ctx: AccessContext,
  input: z.input<typeof waitlistSchema>,
  today: string,
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "reservations.manage");
  const d = waitlistSchema.parse(input);
  await requireEstablishment(ctx, d.establishmentId, dbx);
  if (d.day < today) throw new ReservationError("Ce jour est passé.");
  const phone = normalizePhone(d.phone);
  if (d.phone && !phone) throw new ReservationError("Numéro de téléphone invalide.");
  return dbx.transaction(async (tx) => {
    const [row] = await tx
      .insert(schema.reservationWaitlist)
      .values({
        organizationId: ctx.organizationId,
        establishmentId: d.establishmentId,
        day: d.day,
        timeFrom: d.timeFrom,
        timeTo: d.timeTo,
        covers: d.covers,
        name: d.name,
        phone,
        email: d.email,
        note: d.note,
        createdBy: ctx.userId,
      })
      .returning();
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "waitlist.add",
      entityType: "reservation_waitlist",
      entityId: row!.id,
      after: { ...d, phone },
    });
    return row!;
  });
}

async function loadEntry(ctx: AccessContext, id: string, dbx: DB | Tx) {
  if (!isUuid(id)) throw new ReservationError("Inscription introuvable.");
  const w = schema.reservationWaitlist;
  const [r] = await dbx
    .select()
    .from(w)
    .where(and(eq(w.id, id), eq(w.organizationId, ctx.organizationId)));
  if (!r) throw new ReservationError("Inscription introuvable.");
  await requireEstablishment(ctx, r.establishmentId, dbx as DB);
  return r;
}

/** Liste d'attente à partir d'aujourd'hui, avec les places encore libres dans la plage de chaque inscription. */
export async function listWaitlist(ctx: AccessContext, establishmentId: string, today: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "reservations.view");
  await requireEstablishment(ctx, establishmentId, dbx);
  const w = schema.reservationWaitlist;
  const rows = await dbx
    .select()
    .from(w)
    .where(and(eq(w.organizationId, ctx.organizationId), eq(w.establishmentId, establishmentId), gte(w.day, today)))
    .orderBy(
      asc(w.day),
      sql`case ${w.status} when 'proposee' then 0 when 'en_attente' then 1 else 2 end`,
      asc(w.createdAt),
    )
    .limit(500);
  // Créneaux libres pour les inscriptions en attente (une lecture de disponibilité par jour et par nombre de couverts).
  const cache = new Map<string, Awaited<ReturnType<typeof availability>>>();
  const out = [];
  for (const r of rows) {
    let freeSlots: string[] = [];
    if (r.status === "en_attente" || r.status === "proposee") {
      const key = `${r.day}:${r.covers}`;
      if (!cache.has(key)) cache.set(key, await availability(ctx, establishmentId, r.day, r.covers, {}, dbx));
      freeSlots = cache
        .get(key)!
        .flatMap((a) =>
          a.closed
            ? []
            : a.slots.filter((s) => !s.full && s.time >= r.timeFrom && s.time <= r.timeTo).map((s) => s.time),
        );
    }
    out.push({ ...r, freeSlots });
  }
  return out;
}

/**
 * Propose une place libérée (dans la transaction de l'annulation) : première inscription qui convient avec un e-mail,
 * si l'établissement n'a pas coupé l'envoi automatique. Renvoie l'inscription prévenue, ou null.
 */
export async function offerFreedPlace(
  tx: Tx,
  ctx: AccessContext,
  freed: { id: string; establishmentId: string; day: string; time: string; covers: number },
  now: Date = new Date(),
) {
  const [rs] = await tx
    .select({ auto: schema.reservationSettings.waitlistAutoOffer })
    .from(schema.reservationSettings)
    .where(eq(schema.reservationSettings.establishmentId, freed.establishmentId));
  if (rs && !rs.auto) return null;
  const w = schema.reservationWaitlist;
  const entries = await tx
    .select()
    .from(w)
    .where(
      and(
        eq(w.organizationId, ctx.organizationId),
        eq(w.establishmentId, freed.establishmentId),
        eq(w.day, freed.day),
        eq(w.status, "en_attente"),
      ),
    );
  const match = pickWaitlistMatch(
    entries.filter((e) => !!e.email),
    freed,
  );
  if (!match) return null;
  const cfg = await activeMailConfig(ctx.organizationId, tx);
  if (!cfg) return null;
  const [e] = await tx
    .select({ name: schema.establishments.name })
    .from(schema.establishments)
    .where(eq(schema.establishments.id, freed.establishmentId));
  const sent = await enqueueMail(
    tx,
    ctx.organizationId,
    {
      kind: "reservation_liste_attente",
      to: match.email!,
      ...waitlistOfferMail({
        name: match.name,
        restaurant: e?.name ?? "",
        day: freed.day,
        time: freed.time,
        covers: match.covers,
        phone: null,
        sender: cfg.senderName,
      }),
    },
    cfg,
  );
  if (!sent) return null;
  await tx
    .update(w)
    .set({ status: "proposee", offeredAt: now, offeredFromReservationId: freed.id, offeredTime: freed.time })
    .where(eq(w.id, match.id));
  await writeAudit(tx, {
    organizationId: ctx.organizationId,
    userId: ctx.userId,
    action: "waitlist.offer",
    entityType: "reservation_waitlist",
    entityId: match.id,
    after: { auto: true, from: freed.id, time: freed.time },
  });
  return match;
}

/** Prévenir à la main (e-mail) qu'une place est disponible à une heure donnée. */
export async function offerPlace(
  ctx: AccessContext,
  id: string,
  time: string,
  now: Date = new Date(),
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "reservations.manage");
  const r = await loadEntry(ctx, id, dbx);
  if (r.status !== "en_attente" && r.status !== "proposee")
    throw new ReservationError("Cette inscription n'est plus en attente.");
  if (!hhmm.safeParse(time).success) throw new ReservationError("Heure invalide (HH:MM).");
  if (!r.email) throw new ReservationError("Pas d'e-mail pour ce client : appelez-le au numéro indiqué.");
  return dbx.transaction(async (tx) => {
    const cfg = await activeMailConfig(ctx.organizationId, tx);
    if (!cfg) throw new ReservationError("L'envoi d'e-mails n'est pas activé (Équipe › E-mails et signature).");
    const [e] = await tx
      .select({ name: schema.establishments.name })
      .from(schema.establishments)
      .where(eq(schema.establishments.id, r.establishmentId));
    await enqueueMail(
      tx,
      ctx.organizationId,
      {
        kind: "reservation_liste_attente",
        to: r.email!,
        ...waitlistOfferMail({
          name: r.name,
          restaurant: e?.name ?? "",
          day: r.day,
          time,
          covers: r.covers,
          phone: null,
          sender: cfg.senderName,
        }),
      },
      cfg,
    );
    await tx
      .update(schema.reservationWaitlist)
      .set({ status: "proposee", offeredAt: now, offeredTime: time })
      .where(eq(schema.reservationWaitlist.id, id));
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "waitlist.offer",
      entityType: "reservation_waitlist",
      entityId: id,
      after: { auto: false, time },
    });
  });
}

/** Transforme l'inscription en réservation (contrôle des places de l'agenda, confirmation par e-mail si possible). */
export async function convertWaitlist(
  ctx: AccessContext,
  id: string,
  input: { time: string; force?: boolean; sendEmail?: boolean },
  now: Date = new Date(),
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "reservations.manage");
  const r = await loadEntry(ctx, id, dbx);
  if (r.status !== "en_attente" && r.status !== "proposee")
    throw new ReservationError("Cette inscription n'est plus en attente.");
  const res = await createReservation(
    ctx,
    {
      establishmentId: r.establishmentId,
      day: r.day,
      time: input.time,
      covers: r.covers,
      name: r.name,
      phone: r.phone,
      email: r.email,
      source: "telephone",
      status: "confirmee",
      request: r.note,
      internalNote: "Venue de la liste d'attente",
      force: !!input.force,
      sendEmail: !!input.sendEmail && !!r.email,
    },
    dbx,
  );
  await dbx.transaction(async (tx) => {
    await tx
      .update(schema.reservationWaitlist)
      .set({ status: "convertie", reservationId: res.reservation.id, closedAt: now })
      .where(eq(schema.reservationWaitlist.id, id));
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "waitlist.convert",
      entityType: "reservation_waitlist",
      entityId: id,
      after: { reservationId: res.reservation.id },
    });
  });
  return res;
}

/** Retire une inscription (le client a trouvé ailleurs, ne répond pas…), avec un motif. */
export async function removeFromWaitlist(
  ctx: AccessContext,
  id: string,
  reason: string,
  now: Date = new Date(),
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "reservations.manage");
  const r = await loadEntry(ctx, id, dbx);
  if (r.status === "convertie" || r.status === "annulee")
    throw new ReservationError("Cette inscription est déjà close.");
  const why = reason.trim() || "Retirée de la liste";
  await dbx.transaction(async (tx) => {
    await tx
      .update(schema.reservationWaitlist)
      .set({ status: "annulee", closedAt: now, closeReason: why.slice(0, 300) })
      .where(eq(schema.reservationWaitlist.id, id));
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "waitlist.remove",
      entityType: "reservation_waitlist",
      entityId: id,
      before: { status: r.status },
      after: { reason: why },
    });
  });
}

/** Réglage : proposition automatique des places libérées (activée par défaut). */
export async function setWaitlistAutoOffer(
  ctx: AccessContext,
  establishmentId: string,
  on: boolean,
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "reservations.settings");
  await requireEstablishment(ctx, establishmentId, dbx);
  const rs = schema.reservationSettings;
  await dbx.transaction(async (tx) => {
    await tx
      .insert(rs)
      .values({ establishmentId, organizationId: ctx.organizationId, waitlistAutoOffer: on })
      .onConflictDoUpdate({ target: rs.establishmentId, set: { waitlistAutoOffer: on } });
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "waitlist.settings",
      entityType: "establishment",
      entityId: establishmentId,
      after: { waitlistAutoOffer: on },
    });
  });
}

export async function getWaitlistAutoOffer(ctx: AccessContext, establishmentId: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "reservations.view");
  const [r] = await dbx
    .select({ on: schema.reservationSettings.waitlistAutoOffer })
    .from(schema.reservationSettings)
    .where(
      and(
        eq(schema.reservationSettings.establishmentId, establishmentId),
        eq(schema.reservationSettings.organizationId, ctx.organizationId),
      ),
    );
  return r?.on ?? true;
}
