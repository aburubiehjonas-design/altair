/**
 * Réservations des plateformes dans l'agenda ALTAIR (TheFork, OpenTable, Réserver avec Google).
 *
 * - Connecteur par plateforme et par établissement (integration_connections), lu toutes les 15 minutes par le planificateur
 *   interne une fois relié. Tant que l'accès partenaire n'est pas obtenu et vérifié (registre : « API non confirmée »), la
 *   connexion est refusée avec ce motif : rien n'est simulé en production.
 * - Secours : fichier CSV au format pivot ALTAIR (formats natifs des plateformes non vérifiés), signalé comme tel.
 * - Rapprochement par la référence de la plateforme (reservations.external_ref, index unique) : relire deux fois la même
 *   réservation ne crée jamais de doublon ; une modification ou une annulation chez la plateforme met l'agenda à jour.
 * - Le service en salle reste maître : une table arrivée ou partie n'est jamais modifiée par une plateforme.
 */
import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { organisationOuverte } from "@/lib/services/core/access";
import { assertPermission, hasPermission, memberSubject, type AccessContext } from "@/lib/auth/permissions";
import {
  BOOKING_PARTNERS,
  isBookingPartner,
  partnerBookingSchema,
  partnerLabel,
  partnerProvider,
  planPartnerAction,
  type BookingPartner,
  type PartnerBooking,
  type PartnerBookingInput,
} from "@/lib/reservations/partners";
import { partnerAdapter, partnerUnavailableReason, partnersMock } from "@/lib/integrations/booking-partners";
import { todayParis } from "@/lib/web/scope";
import { ReservationError } from "@/lib/services/reservations/reservations-commun";
import { createReservation, setReservationStatus, updateReservation } from "@/lib/services/reservations/reservations";
import { writeAudit } from "@/lib/services/core/audit";
import { requireEstablishment } from "@/lib/services/core/scope";
import { connexionInchangee, recordSyncRun, retryPending } from "@/lib/services/core/sync-journal";
import { DomainError } from "@/lib/errors";

export class PartnerBookingError extends DomainError {}

export type ImportOrigin = "api" | "fichier" | "demo";
export interface PartnerImportSummary {
  partner: BookingPartner;
  created: number;
  updated: number;
  cancelled: number;
  unchanged: number;
  skipped: number;
  notes: { ref: string; reason: string }[];
}

const R = schema.reservations;
const IC = schema.integrationConnections;
const IMP = schema.partnerBookingImports;
const PROVIDERS = BOOKING_PARTNERS.map((p) => p.provider);
const isUnique = (e: unknown) =>
  ((e as { code?: string }).code ?? (e as { cause?: { code?: string } }).cause?.code) === "23505";

async function connectionOf(dbx: DB, organizationId: string, establishmentId: string, partner: BookingPartner) {
  const [c] = await dbx
    .select()
    .from(IC)
    .where(
      and(
        eq(IC.organizationId, organizationId),
        eq(IC.establishmentId, establishmentId),
        eq(IC.provider, partnerProvider(partner)),
      ),
    );
  return c ?? null;
}

/** Applique une réservation reçue d'une plateforme à l'agenda. */
async function applyOne(
  ctx: AccessContext,
  establishmentId: string,
  b: PartnerBooking,
  now: Date,
  dbx: DB,
): Promise<{ kind: "created" | "updated" | "cancelled" | "unchanged" | "skipped"; reason?: string }> {
  const [ex] = await dbx
    .select()
    .from(R)
    .where(
      and(
        eq(R.organizationId, ctx.organizationId),
        eq(R.establishmentId, establishmentId),
        eq(R.source, b.partner),
        eq(R.externalRef, b.externalRef),
      ),
    );
  const plan = planPartnerAction(
    ex ? { id: ex.id, status: ex.status, day: ex.day, time: ex.time, covers: ex.covers } : null,
    b,
  );
  const label = partnerLabel(b.partner);
  const fields = {
    establishmentId,
    day: b.day,
    time: b.time,
    covers: b.covers,
    name: b.name,
    firstName: b.firstName,
    phone: b.phone,
    email: b.email,
    source: b.partner,
    request: b.request,
    force: true,
    sendEmail: false,
  };
  switch (plan.kind) {
    case "skip":
      return { kind: "skipped", reason: plan.reason };
    case "unchanged":
      return { kind: "unchanged" };
    case "create":
      try {
        await createReservation(
          ctx,
          {
            ...fields,
            status: b.state === "en_attente" ? "en_attente" : "confirmee",
            internalNote: `Réservation ${label} (réf. ${b.externalRef}), importée automatiquement`,
            externalRef: b.externalRef,
          },
          dbx,
        );
        return { kind: "created" };
      } catch (e) {
        if (isUnique(e)) return { kind: "unchanged" }; // lue au même instant par une autre passe
        throw e;
      }
    case "cancel":
      await setReservationStatus(ctx, ex!.id, "annulee", { reason: `Annulée sur ${label}`, notify: false }, now, dbx);
      return { kind: "cancelled" };
    case "no_show":
      await setReservationStatus(ctx, ex!.id, "no_show", {}, now, dbx);
      return { kind: "updated" };
    case "reopen":
    case "update": {
      if (plan.kind === "reopen") await setReservationStatus(ctx, ex!.id, "confirmee", {}, now, dbx);
      const sameSlot = ex!.day === b.day && ex!.time === b.time;
      const tables = sameSlot
        ? (
            await dbx
              .select({ id: schema.reservationTables.tableId })
              .from(schema.reservationTables)
              .where(
                and(eq(schema.reservationTables.reservationId, ex!.id), isNull(schema.reservationTables.releasedAt)),
              )
          ).map((t) => t.id)
        : [];
      const input = {
        ...fields,
        email: b.email ?? ex!.email,
        phone: b.phone ?? ex!.phone,
        request: b.request ?? ex!.request,
        internalNote: ex!.internalNote,
        status: (ex!.status === "en_attente" ? "en_attente" : "confirmee") as "en_attente" | "confirmee",
        tableIds: tables,
      };
      try {
        await updateReservation(ctx, ex!.id, input, dbx);
      } catch (e) {
        // Table devenue indisponible avec la nouvelle heure : la réservation suit la plateforme, la table est à réattribuer.
        if (!(e instanceof ReservationError) || !tables.length) throw e;
        await updateReservation(ctx, ex!.id, { ...input, tableIds: [] }, dbx);
      }
      return { kind: "updated" };
    }
  }
}

/**
 * Verse dans l'agenda des réservations reçues des plateformes (connecteur, fichier de secours ou transport simulé).
 * Une ligne d'historique par plateforme présente, sans donnée client. Une réservation en erreur n'arrête pas les autres.
 */
export async function ingestPartnerBookings(
  ctx: AccessContext,
  establishmentId: string,
  input: PartnerBookingInput[],
  origin: ImportOrigin,
  now: Date = new Date(),
  dbx: DB = defaultDb,
): Promise<PartnerImportSummary[]> {
  assertPermission(ctx, "reservations.manage");
  await requireEstablishment(ctx, establishmentId, dbx);
  const byPartner = new Map<BookingPartner, PartnerImportSummary>();
  const sum = (p: BookingPartner) =>
    byPartner.get(p) ??
    byPartner.set(p, { partner: p, created: 0, updated: 0, cancelled: 0, unchanged: 0, skipped: 0, notes: [] }).get(p)!;
  for (const raw of input) {
    const parsed = partnerBookingSchema.safeParse(raw);
    const partner = isBookingPartner((raw as { partner?: unknown }).partner)
      ? (raw as { partner: BookingPartner }).partner
      : null;
    if (!parsed.success) {
      if (partner) {
        const s = sum(partner);
        s.skipped++;
        s.notes.push({
          ref: String((raw as { externalRef?: unknown }).externalRef ?? "?").slice(0, 120),
          reason: parsed.error.issues[0]?.message ?? "réservation illisible",
        });
      }
      continue;
    }
    const b = parsed.data;
    const s = sum(b.partner);
    try {
      const r = await applyOne(ctx, establishmentId, b, now, dbx);
      s[r.kind]++;
      if (r.reason) s.notes.push({ ref: b.externalRef, reason: r.reason });
    } catch (e) {
      if (!(e instanceof ReservationError)) console.error("[réservations plateformes]", e);
      s.skipped++;
      s.notes.push({
        ref: b.externalRef,
        reason: e instanceof ReservationError ? e.message : "erreur technique, nouvel essai à la prochaine lecture",
      });
    }
  }
  const out = [...byPartner.values()];
  if (out.length) {
    await dbx.transaction(async (tx) => {
      await tx.insert(IMP).values(
        out.map((s) => ({
          organizationId: ctx.organizationId,
          establishmentId,
          partner: s.partner,
          origin,
          created: s.created,
          updated: s.updated,
          cancelled: s.cancelled,
          unchanged: s.unchanged,
          skipped: s.skipped,
          notes: s.notes.slice(0, 50),
          createdBy: ctx.userId,
          createdAt: now,
        })),
      );
      await writeAudit(tx, {
        organizationId: ctx.organizationId,
        userId: ctx.userId,
        action: "reservation.partner_import",
        entityType: "establishment",
        entityId: establishmentId,
        after: { origin, partners: out.map(({ notes: _n, ...c }) => c) },
      });
    });
  }
  return out;
}

/** Lit une plateforme reliée et met l'agenda à jour. */
export async function syncPartner(
  ctx: AccessContext,
  establishmentId: string,
  partner: BookingPartner,
  now: Date = new Date(),
  dbx: DB = defaultDb,
  trigger: "manual" | "auto" = "manual",
) {
  assertPermission(ctx, "reservations.manage");
  await requireEstablishment(ctx, establishmentId, dbx);
  const c = await connectionOf(dbx, ctx.organizationId, establishmentId, partner);
  if (!c || c.status !== "connected")
    throw new PartnerBookingError(`${partnerLabel(partner)} n'est pas relié à cet établissement.`);
  const adapter = partnerAdapter(partner);
  const reason = partnerUnavailableReason(partner);
  if (!adapter || reason) {
    await dbx.update(IC).set({ status: "error", lastError: reason }).where(connexionInchangee(c));
    throw new PartnerBookingError(reason ?? "Connecteur indisponible.");
  }
  let bookings: PartnerBookingInput[];
  try {
    bookings = await adapter.fetchBookings({ today: todayParis(now) });
  } catch (e) {
    const msg = `Lecture ${partnerLabel(partner)} impossible : ${(e as Error).message}`.slice(0, 300);
    await dbx.update(IC).set({ lastError: msg }).where(connexionInchangee(c));
    await dbx.insert(IMP).values({
      organizationId: ctx.organizationId,
      establishmentId,
      partner,
      origin: partnersMock() ? "demo" : "api",
      error: msg,
      createdBy: ctx.userId,
      createdAt: now,
    });
    // Journal des synchronisations et prochain essai espacé (15 min, 30 min, 1 h… puis suspendu ; ADR-183).
    await recordSyncRun(dbx, c, {
      trigger,
      outcome: "error",
      startedAt: now,
      userId: trigger === "manual" ? ctx.userId : null,
      errors: { reservations: msg },
    });
    throw new PartnerBookingError(msg);
  }
  // Plateforme déconnectée pendant la lecture (C12-036) : rien n'est ajouté à l'agenda.
  const [encore] = await dbx.select({ id: IC.id }).from(IC).where(connexionInchangee(c));
  if (!encore) throw new PartnerBookingError(`${partnerLabel(partner)} a été déconnecté pendant la lecture.`);
  // Une plateforme ne parle que de ses propres réservations.
  const own = bookings.filter((b) => b.partner === partner);
  const [s] = await ingestPartnerBookings(ctx, establishmentId, own, partnersMock() ? "demo" : "api", now, dbx);
  await dbx.update(IC).set({ lastSyncAt: now, lastError: null }).where(connexionInchangee(c));
  const res = s ?? { partner, created: 0, updated: 0, cancelled: 0, unchanged: 0, skipped: 0, notes: [] };
  await recordSyncRun(dbx, c, {
    trigger,
    outcome: "success",
    startedAt: now,
    userId: trigger === "manual" ? ctx.userId : null,
    counts: { created: res.created, updated: res.updated, cancelled: res.cancelled, unchanged: res.unchanged },
  });
  return res;
}

/** Relie une plateforme (lecture automatique toutes les 15 minutes). Refusé tant que l'accès partenaire n'est pas vérifié. */
export async function connectPartner(
  ctx: AccessContext,
  establishmentId: string,
  partner: string,
  now: Date = new Date(),
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "reservations.settings");
  assertPermission(ctx, "reservations.manage");
  if (!isBookingPartner(partner)) throw new PartnerBookingError("Plateforme inconnue.");
  await requireEstablishment(ctx, establishmentId, dbx);
  const reason = partnerUnavailableReason(partner);
  if (reason) throw new PartnerBookingError(reason);
  const cfg = { connectedBy: ctx.userId, mode: partnersMock() ? "demo" : "api" };
  await dbx.transaction(async (tx) => {
    const c = await connectionOf(tx, ctx.organizationId, establishmentId, partner);
    if (c)
      await tx
        .update(IC)
        .set({ status: "connected", lastError: null, publicConfig: cfg, consecutiveFailures: 0, nextSyncAt: null })
        .where(eq(IC.id, c.id));
    else
      await tx.insert(IC).values({
        organizationId: ctx.organizationId,
        establishmentId,
        provider: partnerProvider(partner),
        status: "connected",
        publicConfig: cfg,
      });
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "integration.partner_bookings.connect",
      entityType: "establishment",
      entityId: establishmentId,
      after: { partner, mode: cfg.mode },
    });
  });
  return syncPartner(ctx, establishmentId, partner, now, dbx);
}

/**
 * Passe du planificateur : lit chaque plateforme reliée, au nom de la personne qui l'a reliée (toujours habilitée à cet
 * établissement, sinon la connexion passe en erreur). Renvoie le nombre de réservations créées, modifiées ou annulées.
 */
export async function runPartnerBookingSyncs(now: Date = new Date(), dbx: DB = defaultDb) {
  const conns = await dbx
    .select()
    .from(IC)
    .where(and(inArray(IC.provider, PROVIDERS), eq(IC.status, "connected"), organisationOuverte(IC.organizationId)));
  let changed = 0;
  for (const c of conns) {
    const partner = BOOKING_PARTNERS.find((p) => p.provider === c.provider)!.code;
    const by = (c.publicConfig as { connectedBy?: string }).connectedBy;
    if (!c.establishmentId || !by) continue;
    // Après un échec : on attend le prochain essai prévu (une fois par jour après 6 échecs).
    if (retryPending(c, now)) continue;
    const [m] = await dbx
      .select({
        id: schema.memberships.id,
        role: schema.memberships.role,
        permissionsAdded: schema.memberships.permissionsAdded,
        permissionsRemoved: schema.memberships.permissionsRemoved,
        all: schema.memberships.allEstablishments,
      })
      .from(schema.memberships)
      .innerJoin(schema.users, eq(schema.users.id, schema.memberships.userId))
      .where(
        and(
          eq(schema.memberships.userId, by),
          eq(schema.memberships.organizationId, c.organizationId),
          sql`${schema.users.disabledAt} is null`,
        ),
      );
    let allowed = !!m && hasPermission(memberSubject(m), "reservations.manage");
    if (allowed && !m!.all) {
      const [scoped] = await dbx
        .select({ id: schema.membershipEstablishments.membershipId })
        .from(schema.membershipEstablishments)
        .where(
          and(
            eq(schema.membershipEstablishments.membershipId, m!.id),
            eq(schema.membershipEstablishments.establishmentId, c.establishmentId),
          ),
        );
      allowed = !!scoped;
    }
    if (!allowed) {
      await dbx
        .update(IC)
        .set({
          status: "error",
          lastError:
            "La personne qui a relié la plateforme n'a plus accès aux réservations de cet établissement : reliez-la de nouveau.",
        })
        .where(connexionInchangee(c));
      continue;
    }
    const ctx: AccessContext = {
      userId: by,
      organizationId: c.organizationId,
      ...memberSubject(m!),
      establishmentIds: [c.establishmentId],
    };
    try {
      const s = await syncPartner(ctx, c.establishmentId, partner, now, dbx, "auto");
      changed += s.created + s.updated + s.cancelled;
    } catch (e) {
      if (!(e instanceof PartnerBookingError)) console.error("[réservations plateformes]", e);
    }
  }
  return { connections: conns.length, changed };
}
