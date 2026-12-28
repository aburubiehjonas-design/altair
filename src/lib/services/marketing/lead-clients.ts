/**
 * Demandes de groupe et fiches clients (audit 360°, chantier 04, tour 84). Une demande de groupe n'est liée à aucune fiche :
 * la page Groupes ne disait pas qu'un habitué ou une personne allergique demandait, et la fiche du client taisait sa demande.
 * Rapprochement par le téléphone ou l'e-mail, comme pour l'effacement et l'archive remise au client. Lecture seule.
 */
import { and, asc, desc, eq, inArray, isNull, ne, or, sql } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { anyUuid } from "@/lib/db/uuid-list";
import { assertPermission, hasPermission, type AccessContext } from "@/lib/auth/permissions";
import { leadShown, type LeadStage } from "@/lib/commercial/rules";
import { normalizePhone } from "@/lib/reservations/rules";
import { clientDici, loadCustomer } from "@/lib/services/reservations/customers-commun";
import { memesCoordonnees } from "@/lib/services/reservations/customers-effacement";
import { stampVisits, visitNotStamped } from "@/lib/services/reservations/visits";
import { todayParis } from "@/lib/web/scope";

const L = schema.leads,
  C = schema.customers,
  R = schema.reservations;

const mail = (v: string | null) => v?.trim().toLowerCase() || null;

/** Demandes de groupe d'un client, de la plus récente à la plus ancienne (C04-329). `shown` : encore à l'écran dans Groupes. */
export async function customerLeads(ctx: AccessContext, customerId: string, now = new Date(), dbx: DB = defaultDb) {
  assertPermission(ctx, "customers.view");
  assertPermission(ctx, "quotes.view");
  const c = await loadCustomer(ctx, customerId, dbx);
  if (c.anonymizedAt || ctx.establishmentIds?.length === 0) return [];
  const loose = memesCoordonnees(c, L.email, L.phone);
  const rows = await dbx
    .select({
      id: L.id,
      establishmentId: L.establishmentId,
      establishment: schema.establishments.name,
      eventKind: L.eventKind,
      eventDate: L.eventDate,
      guests: L.guests,
      stage: L.stage,
      closedAt: L.closedAt,
      createdAt: L.createdAt,
    })
    .from(L)
    .innerJoin(schema.establishments, eq(schema.establishments.id, L.establishmentId))
    .where(
      and(
        eq(L.organizationId, ctx.organizationId),
        ctx.establishmentIds ? inArray(L.establishmentId, [...ctx.establishmentIds]) : undefined,
        or(eq(L.customerId, c.id), loose ? and(isNull(L.customerId), loose) : undefined),
      ),
    )
    .orderBy(desc(L.createdAt))
    .limit(20);
  const today = todayParis(now);
  return rows.map(({ closedAt, ...r }) => ({
    ...r,
    stage: r.stage as LeadStage,
    shown: leadShown({ stage: r.stage as LeadStage, eventDate: r.eventDate, closedAt }, today, now),
  }));
}
/**
 * Demandes de groupe encore en cours que l'effacement du client supprimera avec lui (C04-337) : tous les restaurants, comme
 * l'effacement. La plus proche d'abord, une demande sans date à la fin.
 */
export async function leadsToErase(ctx: AccessContext, customerId: string, today: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "customers.manage");
  const c = await loadCustomer(ctx, customerId, dbx);
  if (c.anonymizedAt) return [];
  const loose = memesCoordonnees(c, L.email, L.phone);
  return dbx
    .select({ eventDate: L.eventDate, guests: L.guests, stage: L.stage })
    .from(L)
    .where(
      and(
        eq(L.organizationId, ctx.organizationId),
        ne(L.stage, "perdu"),
        or(eq(L.customerId, c.id), loose ? and(isNull(L.customerId), loose) : undefined),
        // Sans date : 90 jours, comme `awaitedForGroup`.
        sql`coalesce(${L.eventDate}, (${L.createdAt} at time zone 'Europe/Paris')::date + 90) >= ${today}::date`,
      ),
    )
    .orderBy(sql`${L.eventDate} asc nulls last`, asc(L.createdAt));
}

export type CustomerLead = Awaited<ReturnType<typeof customerLeads>>[number];

export type KnownClient = {
  /** Sa fiche ; null quand la personne connectée ne peut pas la lire : seule l'existence d'une allergie est dite. */
  file: { id: string; name: string; visits: number; vip: boolean; allergies: string | null } | null;
  allergyHidden: boolean;
};

type Contact = { id: string; phone: string | null; email: string | null };

/** Fiche du client derrière chaque demande de groupe (C04-330), par numéro de demande ; absent : contact inconnu. */
export async function knownClients(
  ctx: AccessContext,
  leads: readonly Contact[],
  dbx: DB = defaultDb,
): Promise<Map<string, KnownClient>> {
  assertPermission(ctx, "quotes.view");
  const phones = [...new Set(leads.flatMap((l) => normalizePhone(l.phone) ?? []))],
    emails = [...new Set(leads.flatMap((l) => mail(l.email) ?? []))];
  if (!phones.length && !emails.length) return new Map();
  const files = await dbx
    .select({
      id: C.id,
      firstName: C.firstName,
      lastName: C.lastName,
      phone: C.phone,
      email: C.email,
      vip: C.vip,
      allergies: C.allergies,
      mine: sql<boolean>`${clientDici(ctx) ?? sql`true`}`,
    })
    .from(C)
    .where(
      and(
        eq(C.organizationId, ctx.organizationId),
        isNull(C.anonymizedAt),
        or(
          phones.length ? inArray(C.phone, phones) : undefined,
          emails.length ? inArray(sql`lower(trim(${C.email}))`, emails) : undefined,
        ),
      ),
    )
    .orderBy(asc(C.createdAt));
  if (!files.length) return new Map();
  const ids = files.map((f) => f.id);
  const own = ctx.establishmentIds;
  const scope = own === null ? undefined : own.length ? inArray(R.establishmentId, [...own]) : sql`false`;
  const booked = await dbx
    .select({
      id: R.customerId,
      n: sql<number>`count(*) filter (where ${R.status} in ('arrivee', 'terminee') and ${visitNotStamped})::int`,
    })
    .from(R)
    .where(and(eq(R.organizationId, ctx.organizationId), anyUuid(R.customerId, ids), scope))
    .groupBy(R.customerId);
  const sp = stampVisits(dbx, ctx.organizationId, own);
  const stamps = await dbx.select({ id: sp.customerId, n: sp.n }).from(sp).where(anyUuid(sp.customerId, ids));
  // Même règle que la fiche client : une personne limitée à son restaurant ne lit que les clients de ce restaurant.
  const reads = (id: string) => hasPermission(ctx, "customers.view") && files.some((f) => f.id === id && f.mine);
  const out = new Map<string, KnownClient>();
  for (const l of leads) {
    const phone = normalizePhone(l.phone),
      email = mail(l.email);
    const mine = files.filter((f) => (phone && f.phone === phone) || (email && mail(f.email) === email));
    if (!mine.length) continue;
    const readable = mine.filter((f) => reads(f.id));
    // Plusieurs fiches au même contact : celle qui porte une allergie passe devant.
    const f = readable.find((x) => x.allergies) ?? readable[0];
    const allergyHidden = !f?.allergies && mine.some((x) => x.allergies && !reads(x.id));
    if (!f && !allergyHidden) continue;
    out.set(l.id, {
      file: f
        ? {
            id: f.id,
            name: [f.firstName, f.lastName].filter(Boolean).join(" "),
            visits: (booked.find((b) => b.id === f.id)?.n ?? 0) + (stamps.find((x) => x.id === f.id)?.n ?? 0),
            vip: f.vip,
            allergies: f.allergies || null,
          }
        : null,
      allergyHidden,
    });
  }
  return out;
}

/**
 * Clients en discussion pour un groupe, ou dont le groupe accepté arrive (C04-331) : « Clients à faire revenir » leur
 * écrivait qu'on ne les voyait plus. Une demande sans date compte 90 jours. Sans contrôle de droit : l'appelant a le sien.
 */
export async function awaitedForGroup(organizationId: string, establishmentId: string, today: string, dbx: DB) {
  const rows = await dbx
    .select({ customerId: L.customerId, phone: L.phone, email: L.email })
    .from(L)
    .where(
      and(
        eq(L.organizationId, organizationId),
        eq(L.establishmentId, establishmentId),
        ne(L.stage, "perdu"),
        sql`coalesce(${L.eventDate}, (${L.createdAt} at time zone 'Europe/Paris')::date + 90) >= ${today}::date`,
      ),
    );
  const keys = new Set(rows.flatMap((l) => [l.customerId, normalizePhone(l.phone), mail(l.email)].filter(Boolean)));
  return (c: { id: string; phone: string | null; email: string | null }) =>
    keys.has(c.id) || (!!c.phone && keys.has(c.phone)) || (!!mail(c.email) && keys.has(mail(c.email)));
}
