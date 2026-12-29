/**
 * Réservations (lot 6, étape 2).
 * - Services (Midi, Soir…) par jour de la semaine, créneaux, capacité par créneau et par service, exceptions du calendrier.
 * - Réservation : date, heure, couverts, client (fiche retrouvée par téléphone ou e-mail, sinon créée), provenance,
 *   demande du client, note interne, tables attribuées.
 * - Anti double réservation : une table n'est jamais occupée deux fois au même moment (contrainte d'exclusion en base).
 * - E-mails de confirmation, de modification et d'annulation par la boîte Gmail d'ALTAIR, seulement si demandé.
 */
import { pluriel } from "@/lib/format/pluriel";
import { and, eq, isNull, or, sql, asc, inArray, desc, gte, lte } from "drizzle-orm";
import { z } from "zod";
import { contient } from "@/lib/db/contient";
import { schema, type DB, db as defaultDb } from "@/lib/db/pool";
import { type AccessContext, assertPermission } from "@/lib/auth/permissions";
import { activeMailConfig, enqueueMail } from "@/lib/services/core/mail";
import { confirmationWaiting } from "@/lib/services/core/mail-perimes";
import { manageLink } from "@/lib/reservations/self-cancel";
import { reservationConfirmedMail, reservationChangedMail, reservationCancelledMail } from "@/lib/mail/messages";
import {
  RESERVATION_SOURCES,
  type ReservationSource,
  timeInService,
  slotOf,
  toMinutes,
  parisInstant,
  normalizePhone,
  isActive,
  type ReservationStatus,
  statusLabel,
  canTransition,
  addDays,
} from "@/lib/reservations/rules";
import { writeAudit, maskPersonalData } from "@/lib/services/core/audit";
import { undeliveredTitle } from "@/lib/services/core/mail-retours";
import { settleNotifications } from "@/lib/services/core/notification-center";
import { offerFreedPlace } from "@/lib/services/reservations/waitlist-offer";
import { requireEstablishment } from "@/lib/services/core/scope";
import {
  isoDate,
  hhmm,
  isUuid,
  optText,
  type Tx,
  ReservationError,
  isExclusion,
  phoneFragment,
} from "@/lib/services/reservations/reservations-commun";
import { availability, sansLien } from "@/lib/services/reservations/reservations-agenda";

/* ───────── Écriture ───────── */

export const reservationSchema = z.object({
  establishmentId: z.string().uuid("Établissement obligatoire"),
  day: isoDate,
  time: hhmm,
  covers: z.coerce.number().int().min(1, "Au moins 1 couvert").max(500, "500 couverts au plus"),
  serviceId: z
    .string()
    .optional()
    .nullable()
    .transform((v) => v || null)
    .refine((v) => v === null || isUuid(v), "Service invalide"),
  name: z.string().trim().min(1, "Nom du client obligatoire").max(80),
  firstName: optText(60),
  phone: optText(30),
  email: z
    .string()
    .trim()
    .toLowerCase()
    .max(200)
    .optional()
    .nullable()
    .transform((v) => v || null)
    .refine(
      (v) => v === null || z.string().email().safeParse(v).success,
      "Adresse e-mail incomplète ou mal écrite (ex. nom@exemple.fr).",
    ),
  source: z
    .enum(RESERVATION_SOURCES.map((s) => s.code) as [ReservationSource, ...ReservationSource[]])
    .default("telephone"),
  status: z.enum(["en_attente", "confirmee"]).default("confirmee"),
  request: optText(500, "Texte de la demande"),
  internalNote: optText(500, "Commentaire interne"),
  tableIds: z.array(z.string().refine(isUuid, "Table invalide")).max(12, "12 tables au plus").default([]),
  durationMinutes: z
    .union([
      z.literal(""),
      z.null(),
      z.coerce.number().int().min(15, "Durée : 15 min au moins").max(720, "Durée : 12 h au plus"),
    ])
    .optional()
    .transform((v) => (v === "" || v === undefined || v === null ? null : v)),
  /** Accepter malgré une capacité dépassée ou un service fermé (décision de la personne qui réserve). */
  force: z.boolean().default(false),
  sendEmail: z.boolean().default(false),
  /**
   * Réservation faite par le client lui-même (page publique, bouton Google ou Instagram) : la fiche existante n'est reprise
   * que si chaque coordonnée tapée est déjà la sienne, et rien n'y est ajouté (audit Marketing MK-02, v0.581).
   */
  publicBooking: z.boolean().default(false),
  /** Référence chez la plateforme d'origine (import TheFork, OpenTable, Google) ; jamais saisie à la main. */
  externalRef: z
    .string()
    .trim()
    .max(120)
    .optional()
    .nullable()
    .transform((v) => v || null),
});
export type ReservationInput = z.input<typeof reservationSchema>;

/**
 * Retrouve la fiche client par téléphone ou e-mail (e-mail sans tenir compte des majuscules), sinon la crée ; complète les
 * coordonnées manquantes. `strict` (réservation publique) : la fiche n'est reprise que si le téléphone et l'e-mail tapés
 * sont tous les deux les siens, et elle n'est jamais complétée. Sinon une fiche séparée est créée, à fusionner par
 * l'équipe : un inconnu qui tape le téléphone d'un client ne peut ni y écrire son e-mail ni s'y rattacher (MK-02).
 */
export async function upsertCustomer(
  tx: Tx,
  organizationId: string,
  c: { name: string; firstName: string | null; phone: string | null; email: string | null },
  strict = false,
) {
  const cu = schema.customers;
  if (!c.phone && !c.email) return null;
  const email = c.email?.trim().toLowerCase() || null;
  // Fiche tenue (C12-368) : fusionnée ou effacée au même instant par un collègue, elle n'est plus choisie. Avant, la réservation du
  // client échouait, ou son téléphone revenait sur une fiche anonymisée.
  const search = () =>
    tx
      .select()
      .from(cu)
      .where(
        and(
          eq(cu.organizationId, organizationId),
          isNull(cu.anonymizedAt),
          or(c.phone ? eq(cu.phone, c.phone) : undefined, email ? sql`lower(${cu.email}) = ${email}` : undefined),
        ),
      )
      .orderBy(asc(cu.createdAt))
      .limit(strict ? 20 : 1)
      .for("no key update");
  let candidates = await search();
  // La fiche gardée par la fusion a repris le téléphone et l'e-mail : elle se voit à la seconde lecture.
  if (!candidates.length) candidates = await search();
  const found = strict
    ? candidates.find((f) => (!c.phone || f.phone === c.phone) && (!email || (f.email ?? "").toLowerCase() === email))
    : candidates[0];
  if (found && strict) return found.id;
  if (found) {
    const patch: Partial<typeof found> = {};
    if (!found.phone && c.phone) patch.phone = c.phone;
    if (!found.email && c.email) patch.email = c.email;
    if (!found.firstName && c.firstName) patch.firstName = c.firstName;
    if (Object.keys(patch).length)
      await tx
        .update(cu)
        .set({ ...patch, updatedAt: new Date() })
        .where(eq(cu.id, found.id));
    return found.id;
  }
  const [row] = await tx
    .insert(cu)
    .values({ organizationId, lastName: c.name, firstName: c.firstName, phone: c.phone, email: c.email })
    .returning({ id: cu.id });
  return row!.id;
}

/**
 * Coordonnées corrigées sur une réservation : la fiche liée est-elle encore celle du client ? Un numéro mal saisi rattachait la
 * réservation à un inconnu, et elle y restait après correction : son allergie affichée, la visite sur sa carte (C04-312).
 * Un client qui change simplement de numéro garde sa fiche : même nom, et personne d'autre au nouveau contact.
 */
async function otherGuest(
  tx: Tx,
  before: { organizationId: string; customerId: string | null; phone: string | null; email: string | null },
  now: { name: string; firstName: string | null; phone: string | null; email: string | null },
): Promise<boolean> {
  const low = (v: string | null | undefined) => v?.trim().toLowerCase() || null;
  const email = low(now.email);
  if ((now.phone === before.phone && email === low(before.email)) || (!now.phone && !email)) return false;
  const cu = schema.customers;
  const files = await tx
    .select({ id: cu.id, lastName: cu.lastName, firstName: cu.firstName, phone: cu.phone, email: cu.email })
    .from(cu)
    .where(
      and(
        eq(cu.organizationId, before.organizationId),
        isNull(cu.anonymizedAt),
        or(
          eq(cu.id, before.customerId!),
          now.phone ? eq(cu.phone, now.phone) : undefined,
          email ? sql`lower(${cu.email}) = ${email}` : undefined,
        ),
      ),
    );
  const linked = files.find((f) => f.id === before.customerId);
  if (!linked) return true;
  if ((now.phone && linked.phone === now.phone) || (email && low(linked.email) === email)) return false;
  if (files.length > 1) return true;
  const words = (...v: (string | null)[]) => low(v.filter(Boolean).join(" "))!.split(/\s+/);
  const theirs = words(linked.firstName, linked.lastName);
  return !words(now.firstName, now.name).some((w) => w.length > 1 && theirs.includes(w));
}

/** Contrôle service, horaires et capacité ; renvoie le service retenu et l'instant de début. */
async function checkSlot(ctx: AccessContext, d: z.output<typeof reservationSchema>, excludeId: string | null, dbx: DB) {
  const avail = await availability(
    ctx,
    d.establishmentId,
    d.day,
    d.covers,
    { excludeReservationId: excludeId ?? undefined },
    dbx,
  );
  const services = avail.map((a) => a.service);
  const svc =
    (d.serviceId ? avail.find((a) => a.service.id === d.serviceId) : null) ??
    avail.find((a) => timeInService(d.time, a.service)) ??
    null;
  const problems: string[] = [];
  if (d.serviceId && !avail.some((a) => a.service.id === d.serviceId))
    problems.push("ce service n'ouvre pas ce jour-là");
  if (!svc && services.length) problems.push("l'heure est en dehors des services ouverts ce jour-là");
  if (svc?.closed)
    problems.push(`le service ${svc.service.name} est fermé ce jour-là${svc.closedNote ? ` (${svc.closedNote})` : ""}`);
  if (svc && !svc.closed) {
    const slot = svc.slots.find((s) => s.time === slotOf(d.time, svc.service));
    const left = slot?.left ?? svc.serviceLeft;
    if (left !== null && left !== undefined && left < d.covers)
      problems.push(`il reste ${pluriel(Math.max(left, 0), "place")} sur ce créneau`);
  }
  if (problems.length && !d.force)
    throw new ReservationError(`Impossible : ${problems.join(", ")}. Cochez « Accepter quand même » pour forcer.`);
  // Service après minuit : une heure avant la première heure du service tombe le lendemain.
  const nextDay =
    !!svc &&
    toMinutes(svc.service.lastTime) < toMinutes(svc.service.firstTime) &&
    toMinutes(d.time) < toMinutes(svc.service.firstTime);
  const startsAt = parisInstant(d.day, d.time, nextDay);
  const duration = d.durationMinutes ?? svc?.service.durationMinutes ?? 120;
  return {
    serviceId: svc?.service.id ?? null,
    startsAt,
    endsAt: new Date(startsAt.getTime() + duration * 60_000),
    forced: problems,
  };
}

/**
 * Sérialise les réservations d'un établissement pour une journée de service : le contrôle des capacités
 * (couverts par créneau et par service) et l'enregistrement se font sous ce verrou, dans la même transaction.
 * Sans lui, deux demandes simultanées voient toutes deux les places restantes et dépassent la capacité.
 */
export async function lockServiceDay(tx: Tx, establishmentId: string, day: string) {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`reservations:${establishmentId}:${day}`}))`);
}

export async function attachTables(
  tx: Tx,
  ctx: AccessContext,
  establishmentId: string,
  reservationId: string,
  tableIds: string[],
  startsAt: Date,
  endsAt: Date,
) {
  if (!tableIds.length) return [];
  const ids = [...new Set(tableIds)];
  const t = schema.floorItems;
  const rows = await tx
    .select({ id: t.id, label: t.label })
    .from(t)
    .innerJoin(schema.floorRooms, eq(schema.floorRooms.id, t.roomId))
    .where(
      and(
        inArray(t.id, ids),
        eq(t.organizationId, ctx.organizationId),
        eq(t.establishmentId, establishmentId),
        eq(t.kind, "table"),
        isNull(t.archivedAt),
        isNull(schema.floorRooms.archivedAt),
      ),
    );
  if (rows.length !== ids.length)
    throw new ReservationError("Table introuvable dans le plan de salle.", { code: "introuvable" });
  // Message clair si une table est déjà prise (la contrainte d'exclusion reste la garantie finale).
  const busy = await tx
    .select({ label: t.label, name: schema.reservations.name, time: schema.reservations.time })
    .from(schema.reservationTables)
    .innerJoin(t, eq(t.id, schema.reservationTables.tableId))
    .innerJoin(schema.reservations, eq(schema.reservations.id, schema.reservationTables.reservationId))
    .where(
      and(
        inArray(schema.reservationTables.tableId, ids),
        isNull(schema.reservationTables.releasedAt),
        sql`${schema.reservationTables.reservationId} <> ${reservationId}`,
        sql`${schema.reservationTables.startsAt} < ${endsAt.toISOString()}::timestamptz`,
        sql`${schema.reservationTables.endsAt} > ${startsAt.toISOString()}::timestamptz`,
      ),
    )
    .limit(1);
  if (busy.length)
    throw new ReservationError(
      `Table ${busy[0]!.label} déjà réservée sur ce créneau (${busy[0]!.name}, ${busy[0]!.time.replace(":", " h ")}).`,
    );
  await tx.insert(schema.reservationTables).values(
    ids.map((tableId) => ({
      organizationId: ctx.organizationId,
      establishmentId,
      reservationId,
      tableId,
      startsAt,
      endsAt,
    })),
  );
  return rows.map((r) => r.label ?? "");
}

async function mailContext(tx: Tx | DB, organizationId: string, establishmentId: string) {
  const cfg = await activeMailConfig(organizationId, tx);
  if (!cfg) return null;
  const [e] = await tx.select().from(schema.establishments).where(eq(schema.establishments.id, establishmentId));
  const address =
    [e?.addressLine, [e?.postalCode, e?.city].filter(Boolean).join(" ")].filter(Boolean).join(", ") || null;
  return { cfg, restaurant: e?.name ?? "", address };
}

/** Crée une réservation. Renvoie la réservation et si un e-mail de confirmation a été mis en file. */
export async function createReservation(ctx: AccessContext, input: ReservationInput, dbx: DB = defaultDb) {
  assertPermission(ctx, "reservations.manage");
  const d = reservationSchema.parse(input);
  await requireEstablishment(ctx, d.establishmentId, dbx);
  const phone = normalizePhone(d.phone);
  if (d.sendEmail && !d.email)
    throw new ReservationError("Indiquez l'e-mail du client pour lui envoyer la confirmation.");
  try {
    return await dbx.transaction(async (tx) => {
      // Places restantes relues sous verrou : deux demandes simultanées ne peuvent pas dépasser la capacité.
      await lockServiceDay(tx, d.establishmentId, d.day);
      const slot = await checkSlot(ctx, d, null, tx);
      const customerId = await upsertCustomer(
        tx,
        ctx.organizationId,
        { name: d.name, firstName: d.firstName, phone, email: d.email },
        d.publicBooking,
      );
      const name = d.firstName ? `${d.firstName} ${d.name}` : d.name;
      const [row] = await tx
        .insert(schema.reservations)
        .values({
          organizationId: ctx.organizationId,
          establishmentId: d.establishmentId,
          serviceId: slot.serviceId,
          customerId,
          day: d.day,
          time: d.time,
          startsAt: slot.startsAt,
          endsAt: slot.endsAt,
          covers: d.covers,
          status: d.status,
          source: d.source,
          name,
          phone,
          email: d.email,
          request: d.request,
          internalNote: d.internalNote,
          externalRef: d.externalRef,
          createdBy: ctx.userId,
        })
        .returning();
      const labels = await attachTables(tx, ctx, d.establishmentId, row!.id, d.tableIds, slot.startsAt, slot.endsAt);
      let emailed = false;
      if (d.sendEmail && d.email) {
        const m = await mailContext(tx, ctx.organizationId, d.establishmentId);
        if (m)
          emailed = await enqueueMail(
            tx,
            ctx.organizationId,
            {
              kind: "reservation_confirmation",
              to: d.email,
              ...reservationConfirmedMail({
                name,
                restaurant: m.restaurant,
                address: m.address,
                day: d.day,
                time: d.time,
                covers: d.covers,
                request: d.request,
                sender: m.cfg.senderName,
                manageLink: manageLink(row!.manageToken),
              }),
            },
            m.cfg,
          );
        if (emailed)
          await tx
            .update(schema.reservations)
            .set({ confirmationSentAt: new Date() })
            .where(eq(schema.reservations.id, row!.id));
      }
      await writeAudit(tx, {
        organizationId: ctx.organizationId,
        userId: ctx.userId,
        action: "reservation.create",
        entityType: "reservation",
        entityId: row!.id,
        after: { ...row, tables: labels, forced: slot.forced },
      });
      return { reservation: row!, tables: labels, emailed };
    });
  } catch (e) {
    if (isExclusion(e))
      throw new ReservationError("Une des tables vient d'être réservée sur ce créneau : choisissez-en une autre.");
    throw e;
  }
}

export async function loadReservation(ctx: AccessContext, id: string, dbx: DB | Tx) {
  if (!isUuid(id)) throw new ReservationError("Réservation introuvable.", { code: "introuvable" });
  const [r] = await dbx
    .select()
    .from(schema.reservations)
    .where(and(eq(schema.reservations.id, id), eq(schema.reservations.organizationId, ctx.organizationId)));
  if (!r) throw new ReservationError("Réservation introuvable.", { code: "introuvable" });
  await requireEstablishment(ctx, r.establishmentId, dbx as DB);
  return r;
}

export async function getReservation(ctx: AccessContext, id: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "reservations.view");
  const r = await loadReservation(ctx, id, dbx);
  const tables = await dbx
    .select({
      id: schema.floorItems.id,
      label: schema.floorItems.label,
      seats: schema.floorItems.seats,
      released: schema.reservationTables.releasedAt,
    })
    .from(schema.reservationTables)
    .innerJoin(schema.floorItems, eq(schema.floorItems.id, schema.reservationTables.tableId))
    .where(eq(schema.reservationTables.reservationId, r.id));
  const [by] = await dbx
    .select({ name: schema.users.displayName })
    .from(schema.users)
    .where(eq(schema.users.id, r.createdBy));
  const history = await dbx
    .select({
      action: schema.auditLog.action,
      at: schema.auditLog.createdAt,
      who: schema.users.displayName,
      after: schema.auditLog.after,
    })
    .from(schema.auditLog)
    .leftJoin(schema.users, eq(schema.users.id, schema.auditLog.userId))
    .where(and(eq(schema.auditLog.entityType, "reservation"), eq(schema.auditLog.entityId, r.id)))
    .orderBy(desc(schema.auditLog.createdAt))
    .limit(30);
  const visits = r.customerId
    ? await dbx
        .select({ n: sql<number>`count(*)::int` })
        .from(schema.reservations)
        .where(
          and(
            eq(schema.reservations.customerId, r.customerId),
            inArray(schema.reservations.status, ["arrivee", "terminee"]),
          ),
        )
    : [{ n: 0 }];
  const noShows = r.customerId
    ? await dbx
        .select({ n: sql<number>`count(*)::int` })
        .from(schema.reservations)
        .where(and(eq(schema.reservations.customerId, r.customerId), eq(schema.reservations.status, "no_show")))
    : [{ n: 0 }];
  return {
    reservation: sansLien(r),
    tables: tables.filter((t) => !t.released || !isActive(r.status)),
    createdBy: by?.name ?? "",
    // Les lignes d'avant le masquage du journal portaient encore le jeton.
    history: history.map((h) => ({ ...h, after: maskPersonalData("reservation", h.after) })),
    visits: visits[0]!.n,
    noShows: noShows[0]!.n,
  };
}

export const CHANGEE = "Cette réservation a changé entre-temps : rechargez la page.";

/** Statut actuel, la ligne étant tenue jusqu'à la fin de la transaction. */
export async function statutTenu(tx: Tx, id: string) {
  const [r] = await tx
    .select({ status: schema.reservations.status })
    .from(schema.reservations)
    .where(eq(schema.reservations.id, id))
    .for("update");
  return (r?.status as ReservationStatus | undefined) ?? null;
}

/** Modifie date, heure, couverts, tables, coordonnées ou notes d'une réservation encore à venir ou en cours. */
export async function updateReservation(
  ctx: AccessContext,
  id: string,
  input: ReservationInput,
  dbx: DB = defaultDb,
  now: Date = new Date(),
) {
  assertPermission(ctx, "reservations.manage");
  const d = reservationSchema.parse(input);
  const before = await loadReservation(ctx, id, dbx);
  if (before.establishmentId !== d.establishmentId)
    throw new ReservationError("Une réservation ne change pas d'établissement.");
  if (!isActive(before.status))
    throw new ReservationError(
      `Réservation ${statusLabel(before.status).toLowerCase()} : remettez-la en « Confirmée » pour la modifier.`,
    );
  const phone = normalizePhone(d.phone);
  try {
    return await dbx.transaction(async (tx) => {
      await lockServiceDay(tx, d.establishmentId, d.day);
      const name = d.firstName ? `${d.firstName} ${d.name}` : d.name;
      const guest = { name: d.name, firstName: d.firstName, phone, email: d.email };
      const customerId =
        before.customerId && !(await otherGuest(tx, before, guest))
          ? before.customerId
          : ((await upsertCustomer(tx, ctx.organizationId, guest)) ?? before.customerId);
      // Statut relu en tenant la ligne (C12-018) : annulée entre-temps, elle ne redevient pas confirmée. Après le client, comme la
      // fusion de deux fiches (C12-368).
      const tenue = await statutTenu(tx, id);
      if (!tenue || !isActive(tenue)) throw new ReservationError(CHANGEE);
      const slot = await checkSlot(ctx, d, id, tx);
      const [row] = await tx
        .update(schema.reservations)
        .set({
          serviceId: slot.serviceId,
          // Même client : laissé tel quel, une fusion au même instant a pu le changer.
          ...(customerId === before.customerId ? {} : { customerId }),
          day: d.day,
          time: d.time,
          startsAt: slot.startsAt,
          endsAt: slot.endsAt,
          covers: d.covers,
          source: d.source,
          name,
          phone,
          email: d.email,
          request: d.request,
          internalNote: d.internalNote,
          status: tenue === "arrivee" ? "arrivee" : d.status,
          updatedAt: new Date(),
        })
        // Condition sur l'étape lue : une annulation arrivée entre-temps (client, collègue) n'est jamais effacée.
        .where(and(eq(schema.reservations.id, id), eq(schema.reservations.status, before.status)))
        .returning();
      if (!row)
        throw new ReservationError("Cette réservation vient d'être modifiée : rechargez la page avant de réessayer.");
      await tx
        .delete(schema.reservationTables)
        .where(and(eq(schema.reservationTables.reservationId, id), isNull(schema.reservationTables.releasedAt)));
      const labels = await attachTables(tx, ctx, d.establishmentId, id, d.tableIds, slot.startsAt, slot.endsAt);
      let emailed = false;
      const changed = before.day !== d.day || before.time !== d.time || before.covers !== d.covers;
      // Confirmation pas encore partie (boîte coupée) : elle dirait l'ancienne heure, ou irait à l'ancienne adresse. L'e-mail à
      // jour la remplace, même sans la case cochée (C16-291).
      const readdressed = before.email?.toLowerCase() !== d.email?.toLowerCase();
      const moved = changed || readdressed;
      const waiting = !!d.email && moved && (await confirmationWaiting(tx, ctx.organizationId, row.manageToken));
      // Adresse corrigée ou ajoutée, même heure : le client n'a rien reçu, la confirmation part à la nouvelle (C16-350). Une
      // demande sans réponse attend : la réponse du restaurant ira à cette adresse.
      const confirm = readdressed && !changed && !waiting && row.status === "confirmee";
      if (d.email && ((d.sendEmail && (changed || confirm)) || waiting) && slot.startsAt > now) {
        const m = await mailContext(tx, ctx.organizationId, d.establishmentId);
        const told = (c: NonNullable<typeof m>) => ({
          name,
          restaurant: c.restaurant,
          address: c.address,
          day: d.day,
          time: d.time,
          covers: d.covers,
          request: d.request,
          sender: c.cfg.senderName,
          manageLink: manageLink(row.manageToken),
        });
        if (m)
          emailed = await enqueueMail(
            tx,
            ctx.organizationId,
            confirm
              ? { kind: "reservation_confirmation", to: d.email, ...reservationConfirmedMail(told(m)) }
              : {
                  kind: "reservation_modification",
                  to: d.email,
                  ...reservationChangedMail({ ...told(m), pending: row.status === "en_attente" }),
                },
            m.cfg,
          );
        if (emailed && confirm)
          await tx.update(schema.reservations).set({ confirmationSentAt: now }).where(eq(schema.reservations.id, id));
        // « Réservation sans e-mail reçu » : le client a maintenant son e-mail, à la bonne adresse.
        if (emailed && readdressed)
          await settleNotifications(tx, ctx.organizationId, {
            kinds: ["reservation_non_remise"],
            title: undeliveredTitle(before),
          });
      }
      await writeAudit(tx, {
        organizationId: ctx.organizationId,
        userId: ctx.userId,
        action: "reservation.update",
        entityType: "reservation",
        entityId: id,
        before,
        after: { ...row, tables: labels, forced: slot.forced },
      });
      return { reservation: row!, tables: labels, emailed };
    });
  } catch (e) {
    if (isExclusion(e))
      throw new ReservationError("Une des tables vient d'être réservée sur ce créneau : choisissez-en une autre.");
    throw e;
  }
}

/**
 * Change le statut : arrivée (heure posée), partie (tables libérées), non venue, annulation (motif obligatoire, tables libérées),
 * remise en « Confirmée » (les tables sont reprises si elles sont encore libres).
 */
export async function setReservationStatus(
  ctx: AccessContext,
  id: string,
  status: ReservationStatus,
  /** `vu` : statut affiché au moment du geste. Le client a pu annuler depuis : « Confirmer » ne fait pas revenir sa réservation. */
  opts: { reason?: string | null; notify?: boolean; vu?: string; bookingLink?: string | null } = {},
  now: Date = new Date(),
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "reservations.manage");
  const r = await loadReservation(ctx, id, dbx);
  if (r.status === status)
    return { reservation: r, emailed: false, waitlistOffered: null as string | null, overbooked: [] as string[] };
  if (opts.vu && opts.vu !== r.status)
    throw new ReservationError(
      `Cette réservation est maintenant « ${statusLabel(r.status)} » : rien n'est changé. Rechargez la page avant de répondre.`,
    );
  if (!canTransition(r.status, status))
    throw new ReservationError(`Passage impossible de « ${statusLabel(r.status)} » à « ${statusLabel(status)} ».`);
  const reason = opts.reason?.trim() || null;
  if (status === "annulee" && (!reason || reason.length < 3))
    throw new ReservationError("Indiquez le motif de l'annulation.");
  try {
    return await dbx.transaction(async (tx) => {
      // Double appui ou deux personnes au même moment (C12-018) : un seul e-mail, une seule place proposée à la liste d'attente.
      const tenue = await statutTenu(tx, id);
      if (tenue === status)
        return {
          reservation: await loadReservation(ctx, id, tx),
          emailed: false,
          waitlistOffered: null,
          overbooked: [],
        };
      if (tenue !== r.status) throw new ReservationError(CHANGEE);
      // Annulée par erreur, puis remise : sa place a pu être reprise entre-temps. La personne est avertie, elle décide.
      let overbooked: string[] = [];
      if (r.status === "annulee" && status === "confirmee") {
        await lockServiceDay(tx, r.establishmentId, r.day);
        const { establishmentId, day, time, covers, name } = r;
        const slot = { establishmentId, day, time, covers, name, force: true };
        overbooked = (await checkSlot(ctx, reservationSchema.parse(slot), id, tx)).forced;
      }
      const rt = schema.reservationTables;
      const patch: Partial<typeof schema.reservations.$inferInsert> = { status, updatedAt: now };
      if (status === "arrivee") {
        // Arrivée notée après coup (le lendemain) : l'heure réservée, pas celle de la saisie.
        patch.arrivedAt = r.arrivedAt ?? (now > r.endsAt ? r.startsAt : now);
        patch.finishedAt = null;
      }
      if (status === "terminee") patch.finishedAt = now;
      if (status === "annulee") {
        patch.cancelledAt = now;
        patch.cancelReason = reason!.slice(0, 300);
      }
      if (status === "confirmee" || status === "en_attente") {
        patch.cancelledAt = null;
        patch.cancelReason = null;
        patch.arrivedAt = null;
        patch.finishedAt = null;
      }
      if (!isActive(status)) {
        await tx
          .update(rt)
          .set({ releasedAt: now })
          .where(and(eq(rt.reservationId, id), isNull(rt.releasedAt)));
      } else if (!isActive(r.status)) {
        // Reprise des tables de la réservation (dernière attribution) si elles sont encore libres.
        const last = await tx.select().from(rt).where(eq(rt.reservationId, id)).orderBy(desc(rt.releasedAt));
        const stamp = last[0]?.releasedAt?.getTime();
        const ids = last.filter((x) => x.releasedAt?.getTime() === stamp).map((x) => x.tableId);
        await tx.delete(rt).where(eq(rt.reservationId, id));
        if (ids.length)
          await tx.insert(rt).values(
            ids.map((tableId) => ({
              organizationId: r.organizationId,
              establishmentId: r.establishmentId,
              reservationId: id,
              tableId,
              startsAt: r.startsAt,
              endsAt: r.endsAt,
            })),
          );
      }
      // Étape relue au moment d'écrire : deux personnes (ou le client) qui répondent en même temps n'envoient pas deux e-mails.
      const [row] = await tx
        .update(schema.reservations)
        .set(patch)
        .where(and(eq(schema.reservations.id, id), eq(schema.reservations.status, r.status)))
        .returning();
      if (!row) throw new ReservationError("Cette réservation vient d'être modifiée : rechargez la page.");
      let emailed = false;
      // Heure passée : confirmer ou refuser ne s'annonce plus au client, il est venu ou non (C04-304).
      const tell = opts.notify && r.startsAt > now;
      // Demande acceptée : le client a reçu « pas encore confirmée, nous revenons vers vous ». La réponse part ici (C04-038).
      // Annulation reprise : le client a pu recevoir l'e-mail d'annulation, il reçoit la confirmation à jour.
      const toConfirm = r.status === "annulee" || (r.status === "en_attente" && !r.confirmationSentAt);
      if (status === "confirmee" && toConfirm && tell && r.email) {
        const m = await mailContext(tx, ctx.organizationId, r.establishmentId);
        if (m)
          emailed = await enqueueMail(
            tx,
            ctx.organizationId,
            {
              kind: "reservation_confirmation",
              to: r.email,
              ...reservationConfirmedMail({
                name: r.name,
                restaurant: m.restaurant,
                address: m.address,
                day: r.day,
                time: r.time,
                covers: r.covers,
                request: r.request,
                sender: m.cfg.senderName,
                manageLink: manageLink(r.manageToken),
              }),
            },
            m.cfg,
          );
        if (emailed)
          await tx.update(schema.reservations).set({ confirmationSentAt: now }).where(eq(schema.reservations.id, id));
      }
      if (status === "annulee" && tell && r.email) {
        const m = await mailContext(tx, ctx.organizationId, r.establishmentId);
        if (m)
          emailed = await enqueueMail(
            tx,
            ctx.organizationId,
            {
              kind: "reservation_annulation",
              to: r.email,
              ...reservationCancelledMail({
                name: r.name,
                restaurant: m.restaurant,
                day: r.day,
                time: r.time,
                sender: m.cfg.senderName,
                refused: r.status === "en_attente",
                bookingLink: opts.bookingLink,
              }),
            },
            m.cfg,
          );
      }
      await writeAudit(tx, {
        organizationId: ctx.organizationId,
        userId: ctx.userId,
        action: `reservation.status`,
        entityType: "reservation",
        entityId: id,
        before: { status: r.status },
        after: { status, reason },
      });
      // Place libérée : proposée tout de suite à la liste d'attente (v0.162), si une inscription convient.
      const offered =
        status === "annulee" &&
        isActive(r.status) &&
        r.day >= new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Paris" }).format(now)
          ? await offerFreedPlace(
              tx,
              ctx,
              {
                id,
                establishmentId: r.establishmentId,
                day: r.day,
                time: r.time,
                covers: r.covers,
                startsAt: r.startsAt,
              },
              now,
            )
          : null;
      return { reservation: row!, emailed, waitlistOffered: offered ? offered.name : null, overbooked };
    });
  } catch (e) {
    if (isExclusion(e))
      throw new ReservationError(
        "Ses tables ont été données à une autre réservation : remettez-la en « Confirmée » puis choisissez une table.",
      );
    throw e;
  }
}

/** Recherche par nom, téléphone ou e-mail (un an en arrière, un an en avant). */
export async function searchReservations(
  ctx: AccessContext,
  establishmentId: string,
  q: string,
  today: string,
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "reservations.view");
  await requireEstablishment(ctx, establishmentId, dbx);
  const term = q.trim().slice(0, 60);
  if (term.length < 2) return [];
  const r = schema.reservations;
  const like = `%${term.replace(/[%_\\]/g, (c) => `\\${c}`)}%`;
  const phone = phoneFragment(term);
  const rows = await dbx
    .select()
    .from(r)
    .where(
      and(
        eq(r.organizationId, ctx.organizationId),
        eq(r.establishmentId, establishmentId),
        gte(r.day, addDays(today, -366)),
        lte(r.day, addDays(today, 366)),
        or(contient(r.name, like), contient(r.email, like), phone ? contient(r.phone, `%${phone}%`) : undefined),
      ),
    )
    .orderBy(desc(r.day), asc(r.time))
    .limit(50);
  return rows.map(sansLien);
}

/** Clients connus (pour la saisie rapide) : recherche par nom, téléphone ou e-mail. */
export async function findCustomers(ctx: AccessContext, q: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "reservations.manage");
  const term = q.trim().slice(0, 60);
  if (term.length < 2) return [];
  const c = schema.customers;
  const like = `%${term.replace(/[%_\\]/g, (x) => `\\${x}`)}%`;
  const phone = phoneFragment(term);
  return dbx
    .select({
      id: c.id,
      firstName: c.firstName,
      lastName: c.lastName,
      phone: c.phone,
      email: c.email,
      vip: c.vip,
      allergies: c.allergies,
      notes: c.notes,
      preferences: c.preferences,
    })
    .from(c)
    .where(
      and(
        eq(c.organizationId, ctx.organizationId),
        isNull(c.anonymizedAt),
        or(
          contient(c.lastName, like),
          contient(c.firstName, like),
          contient(c.email, like),
          phone ? contient(c.phone, `%${phone}%`) : undefined,
        ),
      ),
    )
    .orderBy(asc(c.lastName))
    .limit(8);
}
