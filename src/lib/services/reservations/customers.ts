/**
 * Clientèle (lot 6, étape 3) : fiches clients de l'organisation, historique des réservations, consentements marketing,
 * export et anonymisation (droit à l'effacement).
 * Les fiches sont créées automatiquement à la réservation (téléphone ou e-mail) ou à la main.
 * Un compte limité à certains établissements ne voit que les clients de ses établissements : venus, attendus ou porteurs
 * d'une carte de fidélité.
 */
import { deNom } from "@/lib/format/lieu";
import { consentProof, mergeConsents } from "@/lib/reservations/consent-proof";
import { formatPhone, normalizeEmailLikeDb, normalizePhoneLikeDb } from "@/lib/contact";
import { isCalendarDay } from "@/lib/format/date-heure";
import { allFor } from "@/lib/db/concurrency";
import { and, asc, desc, eq, inArray, isNull, ne, or, sql, type SQL, type SQLWrapper } from "drizzle-orm";
import { z } from "zod";
import { chiffresTelephone } from "@/lib/format/sans-accent";
import { contient, contientMots } from "@/lib/db/contient";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, type AccessContext } from "@/lib/auth/permissions";
import { normalizePhone } from "@/lib/reservations/rules";
import { oublierDansConversations } from "@/lib/services/steering/ialtair-oubli";
import { writeAudit } from "@/lib/services/core/audit";
import { closeGoogleCards } from "@/lib/services/marketing/wallet-close";
import { stampVisits, visitNotStamped } from "@/lib/services/reservations/visits";
import { TagError, mergeTags, normalizeTags } from "@/lib/customers/tags";
import { DomainError, seulementRefus } from "@/lib/errors";
import { unSeulGeste } from "@/lib/services/core/double-geste";

export class CustomerError extends DomainError {}
const isUuid = (v: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
const optText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .optional()
    .nullable()
    .transform((v) => v || null);

type ConsentChoice = "oral" | "ecrit" | "email" | "site";
export const CONSENT_SOURCES = [
  { code: "oral", label: "Accord oral (téléphone ou sur place)" },
  { code: "ecrit", label: "Accord écrit (formulaire, carte)" },
  { code: "email", label: "Accord par e-mail" },
  { code: "site", label: "Case cochée sur le site" },
] as const;
export const consentSourceLabel = (c: string | null) =>
  c === "desabonnement"
    ? "Désabonnement par le lien d'un e-mail"
    : c === "reservation_en_ligne"
      ? "Case cochée en réservant en ligne"
      : (CONSENT_SOURCES.find((x) => x.code === c)?.label ?? c ?? "");

export const CUSTOMER_FILTERS = [
  { code: "tous", label: "Tous" },
  { code: "vip", label: "VIP" },
  { code: "habitues", label: "Habitués (3 visites et +)" },
  { code: "allergies", label: "Allergies" },
  { code: "non_venus", label: "Déjà non venus" },
  { code: "accord_email", label: "Accord e-mail" },
] as const;
export type CustomerFilter = (typeof CUSTOMER_FILTERS)[number]["code"];

export const customerSchema = z.object({
  firstName: optText(60),
  lastName: z.string().trim().min(1, "Nom obligatoire").max(80),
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
  birthday: z
    .string()
    .optional()
    .nullable()
    .transform((v) => v || null)
    .refine(
      (v) => v === null || isCalendarDay(v),
      "Date d'anniversaire incomplète : choisissez le jour, le mois et l'année.",
    ),
  vip: z.boolean().default(false),
  /** Étiquettes : texte séparé par des virgules ou liste. */
  /** Absent : étiquettes inchangées. */
  tags: z
    .union([z.string(), z.array(z.string())])
    .optional()
    .nullable()
    .transform((v, ctx) => {
      if (v === undefined) return undefined;
      try {
        return normalizeTags(v);
      } catch (e) {
        ctx.addIssue({ code: "custom", message: (e as TagError).message });
        return z.NEVER;
      }
    }),
  allergies: optText(500),
  /**
   * Allergies = donnée de santé (RGPD art. 9) : notées seulement avec l'accord explicite du client, coché par le
   * responsable à chaque ajout ou changement (audit ChatGPT JUR-09, v0.564). Journalisé, jamais stocké sur la fiche.
   */
  allergyConsent: z.boolean().optional(),
  preferences: optText(500),
  notes: optText(1000),
});
export const ALLERGY_CONSENT_ERROR =
  "Allergies : cochez « Le client accepte que ses allergies soient notées » (donnée de santé, accord explicite).";
export type CustomerInput = z.input<typeof customerSchema>;

export const consentSchema = z
  .object({
    email: z.boolean(),
    sms: z.boolean(),
    whatsapp: z.boolean().optional(),
    /** Mesure des ouvertures et clics (accord séparé, CNIL) : seulement avec l'accord e-mail. */
    tracking: z.boolean().optional(),
    source: z
      .string()
      .optional()
      .nullable()
      .transform((v) => v || null)
      .pipe(
        z
          .enum(CONSENT_SOURCES.map((s) => s.code) as [ConsentChoice, ...ConsentChoice[]], {
            message: "Indiquez comment le client a donné son accord.",
          })
          .nullable(),
      ),
  })
  .refine((v) => !(v.email || v.sms || v.whatsapp) || CONSENT_SOURCES.some((s) => s.code === v.source), {
    message: "Indiquez comment le client a donné son accord.",
  });

/** Recherche, filtre et étiquette lus dans l'adresse : la liste et son export montrent les mêmes fiches. */
export function customerView(get: (key: string) => unknown): { q: string; filter: CustomerFilter; tag: string } {
  // Caractère nul retiré : PostgreSQL le refuse dans un texte (erreur 500 sinon, tour 8 Marketing).
  const text = (key: string, max: number) => {
    const v = get(key);
    return typeof v === "string" ? v.replace(/\0/g, "").trim().slice(0, max) : "";
  };
  return {
    q: text("q", 60),
    filter: CUSTOMER_FILTERS.find((f) => f.code === get("f"))?.code ?? "tous",
    tag: text("tag", 30),
  };
}

/**
 * Client d'un des restaurants de la personne : une réservation, ou une carte de fidélité (C04-332). Inscrit par le QR du
 * comptoir sans jamais réserver, il manquait à la liste d'un responsable, et sa fiche ouverte depuis Fidélité n'existait pas.
 * Undefined : accès à toute l'organisation.
 */
export function clientDici(ctx: AccessContext): SQL | undefined {
  if (ctx.establishmentIds === null) return undefined;
  if (!ctx.establishmentIds.length) return sql`false`;
  const ici = sql.join(
    ctx.establishmentIds.map((id) => sql`${id}::uuid`),
    sql`, `,
  );
  // Écrit en toutes lettres : sans jointure, Drizzle écrit la colonne seule et la comparerait à celle de la sous-requête.
  const id = sql.raw(`"customers"."id"`);
  return sql`(exists (select 1 from ${schema.reservations} "ici_r" where "ici_r"."customer_id" = ${id} and "ici_r"."establishment_id" in (${ici}))
    or exists (select 1 from ${schema.loyaltyCards} "ici_c" where "ici_c"."customer_id" = ${id} and "ici_c"."establishment_id" in (${ici})))`;
}

/** Statistiques par client sur les établissements accessibles. */
function statsQuery(ctx: AccessContext, dbx: DB, today: string, now: Date) {
  const r = schema.reservations;
  const scope =
    ctx.establishmentIds === null
      ? undefined
      : ctx.establishmentIds.length
        ? inArray(r.establishmentId, [...ctx.establishmentIds])
        : sql`false`;
  return dbx
    .select({
      customerId: r.customerId,
      bookings: sql<number>`count(*)::int`.as("bookings"),
      visits: sql<number>`count(*) filter (where ${r.status} in ('arrivee','terminee') and ${visitNotStamped})::int`.as(
        "visits",
      ),
      covers: sql<number>`coalesce(sum(${r.covers}) filter (where ${r.status} in ('arrivee','terminee')), 0)::int`.as(
        "covers",
      ),
      noShows: sql<number>`count(*) filter (where ${r.status} = 'no_show')::int`.as("no_shows"),
      cancelled: sql<number>`count(*) filter (where ${r.status} = 'annulee')::int`.as("cancelled"),
      firstVisit: sql<string | null>`min(${r.day}) filter (where ${r.status} in ('arrivee','terminee'))`.as(
        "first_visit",
      ),
      lastVisit: sql<string | null>`max(${r.day}) filter (where ${r.status} in ('arrivee','terminee'))`.as(
        "last_visit",
      ),
      nextBooking: sql<
        string | null
      >`min(${r.day}) filter (where ${r.status} in ('en_attente','confirmee') and ${r.day} >= ${today} and ${r.startsAt} > ${now.toISOString()}::timestamptz)`.as(
        "next_booking",
      ),
    })
    .from(r)
    .where(and(eq(r.organizationId, ctx.organizationId), sql`${r.customerId} is not null`, scope))
    .groupBy(r.customerId)
    .as("st");
}

const CUSTOMERS_PER_PAGE = 25;
/** Liste des clients avec leur historique (visites, non-venues, dernière visite), par pages de 25. */
export async function listCustomers(
  ctx: AccessContext,
  opts: {
    q?: string;
    filter?: CustomerFilter;
    tag?: string | null;
    page?: number;
    today: string;
    includeAnonymized?: boolean;
    /** Export : toutes les fiches en une seule requête, sans pages (audit Marketing MK-11). */
    all?: boolean;
  },
  dbx: DB = defaultDb,
  now: Date = new Date(),
) {
  assertPermission(ctx, "customers.view");
  const c = schema.customers;
  const st = statsQuery(ctx, dbx, opts.today, now);
  const sp = stampVisits(dbx, ctx.organizationId, ctx.establishmentIds);
  const visits = sql<number>`coalesce(${st.visits}, 0) + coalesce(${sp.n}, 0)`;
  const lastVisit = sql<string | null>`greatest(${st.lastVisit}, ${sp.last})`;
  const term = (opts.q ?? "").trim().slice(0, 60);
  const digits = chiffresTelephone(term);
  const conds: (SQL | undefined)[] = [eq(c.organizationId, ctx.organizationId)];
  if (!opts.includeAnonymized) conds.push(isNull(c.anonymizedAt));
  conds.push(clientDici(ctx));
  if (term.length >= 2)
    conds.push(
      or(
        contientMots([c.lastName, c.firstName, c.email], term),
        digits.length >= 2 ? contient(c.phone, `%${digits}%`) : undefined,
      ),
    );
  const tag = opts.tag ? opts.tag.replace(/\s+/g, " ").trim().toLocaleLowerCase("fr-FR").slice(0, 30) : "";
  if (tag) conds.push(sql`${tag} = any(${c.tags})`);
  switch (opts.filter) {
    case "vip":
      conds.push(eq(c.vip, true));
      break;
    case "habitues":
      conds.push(sql`${visits} >= 3`);
      break;
    case "allergies":
      conds.push(sql`coalesce(${c.allergies}, '') <> ''`);
      break;
    case "non_venus":
      conds.push(sql`coalesce(${st.noShows}, 0) > 0`);
      break;
    case "accord_email":
      conds.push(and(eq(c.consentEmail, true), sql`${c.email} is not null`));
      break;
  }
  const where = and(...conds);
  const wanted = Math.max(1, Math.min(1000, Math.floor(opts.page ?? 1)));
  const read = (n: number) => {
    const q = dbx
      .select({
        c,
        bookings: st.bookings,
        visits,
        noShows: st.noShows,
        lastVisit,
        nextBooking: st.nextBooking,
      })
      .from(c)
      .leftJoin(st, eq(st.customerId, c.id))
      .leftJoin(sp, eq(sp.customerId, c.id))
      .where(where)
      .orderBy(sql`${lastVisit} desc nulls last`, asc(c.lastName), asc(c.id));
    return opts.all ? q : q.limit(CUSTOMERS_PER_PAGE).offset((n - 1) * CUSTOMERS_PER_PAGE);
  };
  const [asked, totals] = await allFor(dbx, [
    () => read(wanted),
    () =>
      dbx
        .select({ total: sql<number>`count(*)::int` })
        .from(c)
        .leftJoin(st, eq(st.customerId, c.id))
        .leftJoin(sp, eq(sp.customerId, c.id))
        .where(where),
  ]);
  const total = totals[0]?.total ?? 0;
  const pages = Math.max(1, Math.ceil(total / CUSTOMERS_PER_PAGE));
  // Page au-delà de la dernière (adresse gardée, clients effacés depuis) : la dernière page, pas une liste vide (C04-108).
  const page = opts.all ? 1 : Math.min(wanted, pages);
  const rows = page < wanted && !opts.all ? await read(page) : asked;
  return {
    rows: rows.map((r) => ({
      ...r.c,
      bookings: r.bookings ?? 0,
      visits: r.visits,
      noShows: r.noShows ?? 0,
      lastVisit: r.lastVisit,
      nextBooking: r.nextBooking,
    })),
    total,
    page,
    pages,
  };
}

export async function loadCustomer(ctx: AccessContext, id: string, dbx: DB) {
  if (!isUuid(id)) throw new CustomerError("Client introuvable.", { code: "introuvable" });
  const c = schema.customers;
  const [row] = await dbx
    .select()
    .from(c)
    .where(and(eq(c.id, id), eq(c.organizationId, ctx.organizationId), clientDici(ctx)));
  if (!row) throw new CustomerError("Client introuvable.", { code: "introuvable" });
  return row;
}

/** Fiche client : coordonnées, préférences, consentements, statistiques et historique des réservations. */
export async function getCustomer(
  ctx: AccessContext,
  id: string,
  today: string,
  dbx: DB = defaultDb,
  now: Date = new Date(),
) {
  assertPermission(ctx, "customers.view");
  const customer = await loadCustomer(ctx, id, dbx);
  const r = schema.reservations;
  const scope =
    ctx.establishmentIds === null
      ? undefined
      : ctx.establishmentIds.length
        ? inArray(r.establishmentId, [...ctx.establishmentIds])
        : sql`false`;
  const history = await dbx
    .select({ r, establishment: schema.establishments.name })
    .from(r)
    .innerJoin(schema.establishments, eq(schema.establishments.id, r.establishmentId))
    .where(and(eq(r.organizationId, ctx.organizationId), eq(r.customerId, id), scope))
    .orderBy(desc(r.day), desc(r.time))
    .limit(200);
  const ids = history.map((h) => h.r.id);
  // Visites faites sans réserver, carte tamponnée ; une réservation tamponnée ne compte qu'une fois.
  const sp = stampVisits(dbx, ctx.organizationId, ctx.establishmentIds);
  const [stamps] = await dbx.select({ n: sp.n, first: sp.first, last: sp.last }).from(sp).where(eq(sp.customerId, id));
  const reserved = await dbx.$count(
    r,
    and(
      eq(r.organizationId, ctx.organizationId),
      eq(r.customerId, id),
      inArray(r.status, ["arrivee", "terminee"]),
      visitNotStamped,
      scope,
    ),
  );
  const tables = ids.length
    ? await dbx
        .select({
          reservationId: schema.reservationTables.reservationId,
          label: schema.floorItems.label,
          released: schema.reservationTables.releasedAt,
        })
        .from(schema.reservationTables)
        .innerJoin(schema.floorItems, eq(schema.floorItems.id, schema.reservationTables.tableId))
        .where(inArray(schema.reservationTables.reservationId, ids))
    : [];
  const done = history.filter((h) => h.r.status === "arrivee" || h.r.status === "terminee");
  const labelsOf = (rid: string) => [
    ...new Set(tables.filter((t) => t.reservationId === rid).map((t) => t.label ?? "")),
  ];
  const favourite = (() => {
    const n = new Map<string, number>();
    for (const h of done) for (const l of labelsOf(h.r.id)) n.set(l, (n.get(l) ?? 0) + 1);
    const best = [...n.entries()].sort((a, b) => b[1] - a[1])[0];
    return best && best[1] >= 2 ? best[0] : null;
  })();
  return {
    customer,
    history: history.map((h) => ({ ...h.r, establishment: h.establishment, tables: labelsOf(h.r.id) })),
    stats: {
      bookings: history.length,
      visits: reserved + (stamps?.n ?? 0),
      covers: done.reduce((a, h) => a + h.r.covers, 0),
      noShows: history.filter((h) => h.r.status === "no_show").length,
      cancelled: history.filter((h) => h.r.status === "annulee").length,
      firstVisit: [done.at(-1)?.r.day, stamps?.first].flatMap((d) => d ?? []).sort()[0] ?? null,
      lastVisit:
        [done[0]?.r.day, stamps?.last]
          .flatMap((d) => d ?? [])
          .sort()
          .at(-1) ?? null,
      next:
        // La table de ce midi n'est plus la prochaine le soir venu (C04-398).
        history
          .filter((h) => ["confirmee", "en_attente"].includes(h.r.status) && h.r.day >= today && h.r.startsAt > now)
          .at(-1)?.r ?? null,
      favouriteTable: favourite,
    },
  };
}

async function duplicateOf(
  dbx: DB,
  ctx: AccessContext,
  phone: string | null,
  email: string | null,
  exceptId: string | null,
) {
  if (!phone && !email) return null;
  const c = schema.customers;
  const [d] = await dbx
    .select({
      firstName: c.firstName,
      lastName: c.lastName,
      mine: sql<boolean>`${clientDici(ctx) ?? sql`true`}`.as("mine"),
    })
    .from(c)
    .where(
      and(
        eq(c.organizationId, ctx.organizationId),
        isNull(c.anonymizedAt),
        or(phone ? eq(c.phone, phone) : undefined, email ? eq(c.email, email) : undefined),
        exceptId ? sql`${c.id} <> ${exceptId}` : undefined,
      ),
    )
    // Plusieurs fiches possibles : celle que la personne peut ouvrir, puis la plus ancienne.
    .orderBy(sql`"mine" desc`, asc(c.createdAt))
    .limit(1);
  return d ?? null;
}

/** Une seule fiche par téléphone ou e-mail, même si deux personnes enregistrent au même instant (C13-127). */
async function assertNoDuplicate(
  tx: Parameters<Parameters<DB["transaction"]>[0]>[0],
  ctx: AccessContext,
  phone: string | null,
  email: string | null,
  exceptId: string | null,
) {
  if (!phone && !email) return;
  await unSeulGeste(tx, `clients:${ctx.organizationId}`);
  const dup = await duplicateOf(tx, ctx, phone, email, exceptId);
  // Client d'un autre restaurant : taper un numéro au hasard donnait son nom à qui ne peut pas ouvrir sa fiche (C04-335).
  if (dup && !dup.mine)
    throw new CustomerError(
      "Ce téléphone ou cet e-mail est déjà sur une fiche que vous ne pouvez pas ouvrir. Demandez à la direction.",
    );
  if (dup)
    throw new CustomerError(
      `Ce téléphone ou cet e-mail est déjà sur la fiche ${deNom([dup.firstName, dup.lastName].filter(Boolean).join(" "))}.`,
    );
}

export async function createCustomer(ctx: AccessContext, input: CustomerInput, dbx: DB = defaultDb) {
  assertPermission(ctx, "customers.manage");
  const { allergyConsent, ...d } = customerSchema.parse(input);
  if (d.allergies && !allergyConsent) throw new CustomerError(ALLERGY_CONSENT_ERROR);
  const phone = normalizePhone(d.phone);
  return dbx.transaction(async (tx) => {
    await assertNoDuplicate(tx, ctx, phone, d.email, null);
    const [row] = await tx
      .insert(schema.customers)
      .values({ organizationId: ctx.organizationId, ...d, phone })
      .returning();
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "customer.create",
      entityType: "customer",
      entityId: row!.id,
      after: { id: row!.id, ...(d.allergies ? { allergyConsent: true } : {}) },
    });
    return row!;
  });
}

/**
 * Fiche fusionnée ou effacée entre l'ouverture et l'enregistrement (C12-039) : avant, la réponse était un succès, sans rien
 * écrire. Effacée au même instant (C13-131) : le nom et le téléphone revenaient sur la fiche rendue anonyme.
 */
const FICHE_PARTIE =
  "Cette fiche vient d'être fusionnée ou effacée : rien n'a été enregistré. Recherchez le client et recommencez.";

export async function updateCustomer(ctx: AccessContext, id: string, input: CustomerInput, dbx: DB = defaultDb) {
  assertPermission(ctx, "customers.manage");
  const { allergyConsent, ...d } = customerSchema.parse(input);
  const before = await loadCustomer(ctx, id, dbx);
  if (before.anonymizedAt) throw new CustomerError("Fiche anonymisée : elle ne peut plus être modifiée.");
  const newAllergies = !!d.allergies && d.allergies !== before.allergies;
  if (newAllergies && !allergyConsent) throw new CustomerError(ALLERGY_CONSENT_ERROR);
  const phone = normalizePhone(d.phone);
  return dbx.transaction(async (tx) => {
    // Seulement une coordonnée qui change : deux fiches au même téléphone existent (réservation en ligne avec une autre
    // adresse, famille), et plus rien ne s'y enregistrait, pas même une allergie (C04-306).
    const newPhone = phone !== before.phone ? phone : null,
      newEmail = d.email?.toLowerCase() !== before.email?.toLowerCase() ? d.email : null;
    await assertNoDuplicate(tx, ctx, newPhone, newEmail, id);
    const [row] = await tx
      .update(schema.customers)
      .set({ ...d, phone, updatedAt: new Date() })
      .where(and(eq(schema.customers.id, id), isNull(schema.customers.anonymizedAt)))
      .returning();
    if (!row) throw new CustomerError(FICHE_PARTIE, { code: "introuvable" });
    const changed = (Object.keys(d) as (keyof typeof d)[]).filter((k) =>
      k === "tags"
        ? d.tags !== undefined && d.tags.join("|") !== before.tags.join("|")
        : (k === "phone" ? phone : d[k]) !== before[k],
    );
    // Le journal garde quels champs ont changé, pas les données personnelles elles-mêmes.
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "customer.update",
      entityType: "customer",
      entityId: id,
      after: { fields: changed, ...(newAllergies ? { allergyConsent: true } : {}) },
    });
    return row!;
  });
}

/** Consentements marketing : chaque changement enregistre la date et l'origine de l'accord. */
export async function setConsent(
  ctx: AccessContext,
  id: string,
  input: z.input<typeof consentSchema>,
  now: Date = new Date(),
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "customers.manage");
  const d = consentSchema.parse(input);
  const before = await loadCustomer(ctx, id, dbx);
  if (before.anonymizedAt) throw new CustomerError("Fiche anonymisée : elle ne peut plus être modifiée.");
  if (d.email && !before.email) throw new CustomerError("Ajoutez d'abord l'e-mail du client.");
  const whatsapp = d.whatsapp ?? before.consentWhatsapp;
  if ((d.sms || (whatsapp && !before.consentWhatsapp)) && !before.phone)
    throw new CustomerError("Ajoutez d'abord le téléphone du client.");
  const tracking = d.email && (d.tracking ?? before.consentEmailTracking);
  const trackingChanged = tracking !== before.consentEmailTracking;
  if (
    d.email === before.consentEmail &&
    d.sms === before.consentSms &&
    whatsapp === before.consentWhatsapp &&
    !trackingChanged
  )
    return before;
  const any = d.email || d.sms || whatsapp;
  return dbx.transaction(async (tx) => {
    const [row] = await tx
      .update(schema.customers)
      .set({
        consentEmail: d.email,
        consentSms: d.sms,
        consentWhatsapp: whatsapp,
        consentEmailTracking: tracking,
        ...(trackingChanged ? { consentTrackingAt: now } : {}),
        ...consentProof(before, { email: d.email, sms: d.sms, whatsapp }, now, d.source ?? "retrait", "retrait"),
        consentAt: now,
        consentSource: any ? d.source : "retrait",
        updatedAt: now,
      })
      .where(and(eq(schema.customers.id, id), isNull(schema.customers.anonymizedAt)))
      .returning();
    if (!row) throw new CustomerError(FICHE_PARTIE, { code: "introuvable" });
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "customer.consent",
      entityType: "customer",
      entityId: id,
      before: {
        // « email » serait masqué comme une adresse : le journal ne disait plus si l'accord était donné ou retiré (C04-179).
        consentEmail: before.consentEmail,
        consentSms: before.consentSms,
        consentWhatsapp: before.consentWhatsapp,
        consentEmailTracking: before.consentEmailTracking,
      },
      after: {
        consentEmail: d.email,
        consentSms: d.sms,
        consentWhatsapp: whatsapp,
        consentEmailTracking: tracking,
        source: any ? d.source : "retrait",
      },
    });
    await withdrawElsewhere(
      tx,
      ctx,
      before,
      {
        email: before.consentEmail && !d.email,
        sms: before.consentSms && !d.sms,
        whatsapp: before.consentWhatsapp && !whatsapp,
      },
      now,
    );
    return row!;
  });
}

type Tx = Parameters<Parameters<DB["transaction"]>[0]>[0];

/**
 * Condition d'envoi : aucune autre fiche à la même adresse (ou au même numéro) ne porte un refus plus récent que cet accord.
 * Couvre les retraits faits avant qu'ils soient portés sur toutes les fiches, et une fiche ajoutée après coup (C04-176).
 * Tables nommées en toutes lettres : dans une sélection sans jointure, Drizzle écrirait la colonne seule.
 */
export function notRefusedElsewhere(channel: "email" | "sms" | "whatsapp") {
  // La base garde une seule écriture par adresse et par numéro (déclencheur altair_normalize_contacts).
  const contact = channel === "email" ? "email" : "phone";
  const at = `consent_${channel}_at`;
  return sql.raw(`not exists (
  select 1 from "customers" "refus"
  where "refus"."organization_id" = "customers"."organization_id" and "refus"."id" <> "customers"."id"
    and "refus"."anonymized_at" is null and "refus"."${contact}" = "customers"."${contact}"
    and not "refus"."consent_${channel}" and "refus"."consent_${channel}_source" in ('retrait', 'desabonnement')
    and "refus"."${at}" >= coalesce("customers"."${at}", "customers"."consent_at", '-infinity'::timestamptz))`);
}

/**
 * Accord retiré : la même personne peut avoir une deuxième fiche à la même adresse ou au même numéro. Sans ce retrait, elle
 * continuait de recevoir les messages par l'autre fiche (C04-171). Le lien de désabonnement faisait déjà ainsi.
 */
async function withdrawElsewhere(
  tx: Tx,
  ctx: AccessContext,
  from: { id: string; email: string | null; phone: string | null },
  gone: { email: boolean; sms: boolean; whatsapp: boolean },
  now: Date,
) {
  const c = schema.customers;
  const all = { consentAt: now, consentSource: "retrait" as const, updatedAt: now };
  const withdraw = async (flag: string, same: SQL, on: SQL | undefined, set: Partial<typeof c.$inferInsert>) => {
    const rows = await tx
      .update(c)
      .set({ ...set, ...all })
      .where(
        and(eq(c.organizationId, ctx.organizationId), sql`${c.id} <> ${from.id}`, isNull(c.anonymizedAt), on, same),
      )
      .returning({ id: c.id });
    for (const r of rows)
      await writeAudit(tx, {
        organizationId: ctx.organizationId,
        userId: ctx.userId,
        action: "customer.consent",
        entityType: "customer",
        entityId: r.id,
        before: { [flag]: true },
        after: { [flag]: false, source: "retrait" },
      });
  };
  if (gone.email && from.email)
    await withdraw("consentEmail", eq(c.email, from.email), eq(c.consentEmail, true), {
      consentEmail: false,
      consentEmailTracking: false,
      consentTrackingAt: now,
      consentEmailAt: now,
      consentEmailSource: "retrait",
    });
  if (gone.sms && from.phone)
    await withdraw("consentSms", eq(c.phone, from.phone), eq(c.consentSms, true), {
      consentSms: false,
      consentSmsAt: now,
      consentSmsSource: "retrait",
    });
  if (gone.whatsapp && from.phone)
    await withdraw("consentWhatsapp", eq(c.phone, from.phone), eq(c.consentWhatsapp, true), {
      consentWhatsapp: false,
      consentWhatsappAt: now,
      consentWhatsappSource: "retrait",
    });
}

/**
 * Alertes de l'équipe (cloche, historique d'envoi, e-mail) : elles gardent le jour et les couverts, sans le nom du client effacé.
 * Seulement le nom en entier, et seulement dans les alertes de réservation et de demande de groupe en ligne.
 */
async function forgetNameInAlerts(tx: Tx, org: string, name: string) {
  const N = schema.notifications,
    D = schema.notificationDeliveries,
    O = schema.emailOutbox;
  const marked = ` : ${name}, `,
    neutral = " : Client anonymisé, ",
    erased = "Demande effacée à la demande du client.";
  const inTitle = await tx
    .update(N)
    .set({ title: sql`replace(${N.title}, ${marked}, ${neutral})` })
    .where(
      and(
        eq(N.organizationId, org),
        inArray(N.kind, ["reservation_en_ligne", "reservation_annulee_client", "reservation_non_remise"]),
        sql`position(${marked} in ${N.title}) > 0`,
      ),
    )
    .returning({ id: N.id });
  const inBody = await tx
    .update(N)
    .set({ body: erased })
    .where(and(eq(N.organizationId, org), eq(N.kind, "groupe_en_ligne"), sql`starts_with(${N.body}, ${`${name} · `})`))
    .returning({ id: N.id });
  const ids = [...inTitle, ...inBody].map((n) => n.id);
  const sent = await tx
    .update(D)
    .set({
      title: sql`replace(${D.title}, ${marked}, ${neutral})`,
      payload: sql`case when ${D.payload} is null then null else jsonb_set(${D.payload}, '{body}', to_jsonb(${erased}::text)) end`,
    })
    .where(
      and(
        eq(D.organizationId, org),
        or(
          ids.length ? inArray(D.notificationId, ids) : undefined,
          and(sql`starts_with(${D.title}, 'Réservation ')`, sql`position(${marked} in ${D.title}) > 0`),
        ),
      ),
    )
    .returning({ mail: D.emailOutboxId });
  const mails = sent.flatMap((d) => (d.mail ? [d.mail] : []));
  if (mails.length) await tx.delete(O).where(and(eq(O.organizationId, org), inArray(O.id, mails)));
}

/**
 * Lignes sans fiche liée (formulaire de groupe, liste d'attente) retrouvées par l'adresse ou le numéro du client. Partagé par
 * l'effacement et par l'archive remise au client : ce qui serait effacé est aussi ce qui est remis (C12-136).
 */
export function memesCoordonnees(
  { email, phone }: Pick<typeof schema.customers.$inferSelect, "email" | "phone">,
  mail: SQLWrapper,
  num: SQLWrapper,
) {
  const tel = (phone ?? "").replace(/\D/g, "").slice(-9);
  return or(
    email ? sql`lower(trim(${mail})) = ${email.trim().toLowerCase()}` : undefined,
    tel.length === 9 ? sql`right(regexp_replace(${num}, '\\D', '', 'g'), 9) = ${tel}` : undefined,
  );
}

/**
 * Le reste de ce qui porte le nom ou l'adresse d'un client effacé (audit du 23/12/2026) : adresse des newsletters reçues, copies
 * d'e-mails (ceux en attente ne partent plus), demandes commerciales et devis non acceptés. Un devis accepté est une pièce
 * comptable (10 ans) : il est gardé, la règle de conservation « Devis acceptés » le traite à son terme.
 */
async function eraseCustomerTraces(
  tx: Tx,
  org: string,
  id: string,
  {
    email,
    phone,
    firstName,
    lastName,
  }: Pick<typeof schema.customers.$inferSelect, "email" | "phone" | "firstName" | "lastName">,
  now: Date,
) {
  const r = schema.reservations;
  const booked = await tx
    .select({ id: r.id, name: r.name, email: r.email })
    .from(r)
    .where(and(eq(r.customerId, id), eq(r.organizationId, org)));
  const reachedBy = (mail: SQLWrapper, num: SQLWrapper) => memesCoordonnees({ email, phone }, mail, num);
  const L = schema.leads,
    W = schema.reservationWaitlist;
  const loose = reachedBy(L.email, L.phone);
  const names = new Set([...booked.map((b) => b.name), [firstName, lastName].filter(Boolean).join(" ")]);
  if (loose) {
    const gone = await tx
      .delete(L)
      .where(and(eq(L.organizationId, org), isNull(L.customerId), loose))
      .returning({ name: L.contactName });
    for (const g of gone) names.add(g.name);
  }
  const ids = booked.map((b) => b.id);
  const waiting = or(reachedBy(W.email, W.phone), ids.length ? inArray(W.reservationId, ids) : undefined);
  if (waiting) await tx.delete(W).where(and(eq(W.organizationId, org), waiting));
  for (const name of [...names].filter((n) => n.trim().length >= 2)) await forgetNameInAlerts(tx, org, name);
  await oublierDansConversations(tx, org, names);
  const mine = <T extends { customerId: unknown; organizationId: unknown }>(t: T) =>
    and(eq(t.customerId as never, id), eq(t.organizationId as never, org));
  await tx.update(schema.campaignRecipients).set({ email: "" }).where(mine(schema.campaignRecipients));
  await tx.delete(schema.leads).where(mine(schema.leads));
  await tx
    .update(schema.quotes)
    .set({
      clientName: "Client anonymisé",
      clientCompany: null,
      clientEmail: null,
      clientPhone: null,
      clientAddress: null,
      updatedAt: now,
    })
    .where(and(mine(schema.quotes), ne(schema.quotes.status, "accepte")));
  // Adresses laissées sur ses réservations (fiches fusionnées, adresse changée) : leurs e-mails de réservation restaient (C04-313).
  // Pas celles qui sont sur la fiche d'un autre client.
  const others = [...new Set(booked.flatMap((b) => b.email?.trim().toLowerCase() || []))].filter(
    (x) => x !== email?.trim().toLowerCase(),
  );
  if (others.length)
    await tx
      .delete(schema.emailOutbox)
      .where(
        and(
          eq(schema.emailOutbox.organizationId, org),
          sql`starts_with(${schema.emailOutbox.kind}, 'reservation')`,
          inArray(sql`lower(${schema.emailOutbox.toEmail})`, others),
          sql`NOT EXISTS (SELECT 1 FROM customers autre WHERE autre.organization_id = ${org} AND autre.id <> ${id} AND autre.anonymized_at IS NULL AND lower(autre.email) = lower(${schema.emailOutbox.toEmail}))`,
          sql`NOT EXISTS (SELECT 1 FROM users u WHERE lower(u.email) = lower(${schema.emailOutbox.toEmail}))`,
        ),
      );
  if (!email) return;
  // Une adresse qui est aussi celle d'un compte ou d'un salarié garde ses e-mails de service (planning, contrats).
  const O = schema.emailOutbox;
  await tx
    .delete(O)
    .where(
      and(
        eq(O.organizationId, org),
        sql`lower(${O.toEmail}) = lower(${email})`,
        sql`NOT EXISTS (SELECT 1 FROM users u WHERE lower(u.email) = lower(${email}))`,
        sql`NOT EXISTS (SELECT 1 FROM employees e WHERE e.organization_id = ${org} AND lower(e.email) = lower(${email}))`,
      ),
    );
}

/**
 * Anonymisation (droit à l'effacement, RGPD art. 17) : nom, coordonnées, notes, allergies et préférences sont effacés de la fiche,
 * de ses réservations et de ses échanges. Les réservations restent (date, couverts, statut) pour les statistiques. Irréversible.
 */
export async function anonymizeCustomer(ctx: AccessContext, id: string, now: Date = new Date(), dbx: DB = defaultDb) {
  assertPermission(ctx, "customers.manage");
  const before = await loadCustomer(ctx, id, dbx);
  if (before.anonymizedAt) throw new CustomerError("Fiche déjà anonymisée.");
  const done = await dbx.transaction(async (tx) => {
    const label = "Client anonymisé";
    // D'abord les traces : elles se retrouvent par le nom des réservations, effacé juste après.
    await eraseCustomerTraces(tx, ctx.organizationId, id, before, now);
    await tx
      .update(schema.customers)
      .set({
        firstName: null,
        lastName: label,
        phone: null,
        email: null,
        notes: null,
        allergies: null,
        preferences: null,
        birthday: null,
        vip: false,
        tags: [],
        consentEmail: false,
        consentSms: false,
        consentWhatsapp: false,
        consentEmailTracking: false,
        ...consentProof(before, { email: false, sms: false, whatsapp: false }, now, "effacement"),
        consentAt: now,
        consentSource: "effacement",
        anonymizedAt: now,
        updatedAt: now,
      })
      .where(eq(schema.customers.id, id));
    const res = await tx
      .update(schema.reservations)
      .set({ name: label, phone: null, email: null, request: null, internalNote: null, updatedAt: now })
      .where(and(eq(schema.reservations.customerId, id), eq(schema.reservations.organizationId, ctx.organizationId)))
      .returning({ id: schema.reservations.id });
    // WhatsApp : numéro effacé des envois, messages encore en file annulés.
    const WS = schema.whatsappSends;
    await tx
      .update(WS)
      .set({
        status: sql`case when ${WS.status} = 'en_attente' then 'annule' else ${WS.status} end`,
        phone: "",
        params: [],
      })
      .where(and(eq(WS.customerId, id), eq(WS.organizationId, ctx.organizationId)));
    // Audit Marketing 23/12 (RGPD) : la carte de fidélité et les téléphones Wallet abonnés (cascade) sont supprimés.
    const cards = await tx
      .delete(schema.loyaltyCards)
      .where(and(eq(schema.loyaltyCards.customerId, id), eq(schema.loyaltyCards.organizationId, ctx.organizationId)))
      .returning({ id: schema.loyaltyCards.id, google: schema.loyaltyCards.googleWalletAt });
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "customer.anonymize",
      entityType: "customer",
      entityId: id,
      after: { reservations: res.length, loyaltyCards: cards.length },
    });
    return { reservations: res.length, google: cards.filter((c) => c.google).map((c) => c.id) };
  });
  // La copie rangée dans Google Wallet garde le prénom tant qu'elle n'est pas vidée (C21-127).
  const wallet = await closeGoogleCards(ctx, done.google, dbx);
  return { reservations: done.reservations, walletFailed: wallet.failed };
}

/** Lignes d'export (fiches non anonymisées, établissements accessibles). */
export async function exportCustomers(
  ctx: AccessContext,
  today: string,
  dbx: DB = defaultDb,
  view: { q?: string; filter?: CustomerFilter; tag?: string } = {},
) {
  assertPermission(ctx, "customers.manage");
  // Une seule requête, toutes les fiches (audit Marketing MK-11 : avant, 200 pages de 50 au plus, coupées sans prévenir).
  const { rows: all } = await listCustomers(ctx, { ...view, today, all: true }, dbx);
  await writeAudit(dbx, {
    organizationId: ctx.organizationId,
    userId: ctx.userId,
    action: "customer.export",
    entityType: "customer",
    entityId: null,
    after: {
      count: all.length,
      ...(view.filter && view.filter !== "tous" ? { filter: view.filter } : {}),
      ...(view.tag ? { tag: view.tag } : {}),
      ...(view.q ? { search: true } : {}),
    },
  });
  return all;
}

const ACCENTS = "àâäáãéèêëíìîïóòôöõúùûüçñÀÂÄÁÃÉÈÊËÍÌÎÏÓÒÔÖÕÚÙÛÜÇÑ";
const PLAIN = "aaaaaeeeeiiiiooooouuuucnAAAAAEEEEIIIIOOOOOUUUUCN";

/**
 * Fiches qui sont sans doute la même personne : même téléphone, même e-mail, ou même nom de famille avec un prénom
 * identique, absent ou réduit à l'initiale (sans tenir compte des majuscules ni des accents). Deux « Dupont » aux prénoms
 * différents ne sont pas des doublons.
 */
export async function possibleDuplicates(ctx: AccessContext, id: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "customers.manage");
  const me = await loadCustomer(ctx, id, dbx);
  if (me.anonymizedAt) return [];
  const c = schema.customers;
  const plain = (x: SQL | typeof c.lastName | typeof c.firstName) =>
    sql`lower(trim(translate(coalesce(${x}, ''), ${ACCENTS}, ${PLAIN})))`;
  const mine = (v: string | null) => plain(sql`${v ?? ""}::text`);
  // « M. », « A » : un prénom réduit à une initiale compte comme un début de prénom.
  const theirs = sql`rtrim(${plain(c.firstName)}, '.')`,
    own = sql`rtrim(${mine(me.firstName)}, '.')`;
  const phone = (me.phone ?? "").replace(/\D/g, "").slice(-9);
  const rows = await dbx
    .select({ id: c.id, firstName: c.firstName, lastName: c.lastName, phone: c.phone, email: c.email })
    .from(c)
    .where(
      and(
        eq(c.organizationId, ctx.organizationId),
        isNull(c.anonymizedAt),
        sql`${c.id} <> ${id}`,
        or(
          sql`${plain(c.lastName)} = ${mine(me.lastName)} AND (${theirs} = ${own} OR ${theirs} = '' OR ${own} = '' OR (length(${theirs}) = 1 AND left(${own}, 1) = ${theirs}) OR (length(${own}) = 1 AND left(${theirs}, 1) = ${own}))`,
          me.email?.trim() ? sql`lower(trim(${c.email})) = ${me.email.trim().toLowerCase()}` : undefined,
          phone.length === 9 ? sql`right(regexp_replace(${c.phone}, '\\D', '', 'g'), 9) = ${phone}` : undefined,
        ),
      ),
    )
    .orderBy(asc(c.firstName))
    .limit(10);
  const visible = [];
  for (const r of rows) {
    try {
      await loadCustomer(ctx, r.id, dbx);
      visible.push(r);
    } catch (e) {
      seulementRefus(e); // hors périmètre
    }
  }
  return visible;
}

const joinText = (a: string | null, b: string | null) =>
  a && b && a.trim() !== b.trim() ? `${a}\n${b}` : a || b || null;

/**
 * Numéro et adresse de la fiche retirée, quand la fiche gardée en a d'autres : ils disparaissaient sans un mot, alors que le
 * client appelle ou réserve parfois avec eux (C04-309). Écrits dans les notes, effacées avec le reste sur demande RGPD.
 */
function otherContacts(
  keep: Pick<typeof schema.customers.$inferSelect, "phone" | "email">,
  drop: Pick<typeof schema.customers.$inferSelect, "phone" | "email">,
): string | null {
  const phone =
    keep.phone && drop.phone && normalizePhoneLikeDb(keep.phone) !== normalizePhoneLikeDb(drop.phone)
      ? `Autre téléphone : ${formatPhone(drop.phone)}`
      : null;
  const email =
    keep.email && drop.email && normalizeEmailLikeDb(keep.email) !== normalizeEmailLikeDb(drop.email)
      ? `Autre e-mail : ${drop.email}`
      : null;
  return joinText(phone, email);
}

/**
 * Cartes de fidélité lors d'une fusion (C12-023) : elles partaient avec la fiche retirée, et la carte du client (QR, Wallet)
 * ne s'ouvrait plus. Elles passent sur la fiche gardée. Un restaurant n'a qu'une carte par client : si les deux fiches en
 * avaient une, celle qui a servi en dernier reste. Rend le nombre de cartes déplacées et celles à désactiver chez Google.
 */
async function moveLoyaltyCards(tx: Tx, org: string, keepId: string, dropId: string) {
  const lc = schema.loyaltyCards;
  const rows = await tx
    .select()
    .from(lc)
    .where(and(eq(lc.organizationId, org), inArray(lc.customerId, [keepId, dropId])));
  const used = (c: (typeof rows)[number]) =>
    Math.max(...[c.lastStampAt, c.appleWalletAt, c.googleWalletAt].map((d) => d?.getTime() ?? 0));
  let moved = 0;
  const google: string[] = [];
  const gone = (c: (typeof rows)[number]) => c.googleWalletAt && google.push(c.id);
  for (const moving of rows.filter((c) => c.customerId === dropId)) {
    const own = rows.find((c) => c.customerId === keepId && c.establishmentId === moving.establishmentId);
    if (own && used(own) >= used(moving)) {
      gone(moving); // la carte la moins utilisée part avec la fiche retirée
      continue;
    }
    if (own) {
      await tx.delete(lc).where(eq(lc.id, own.id));
      gone(own);
    }
    await tx.update(lc).set({ customerId: keepId }).where(eq(lc.id, moving.id));
    moved++;
  }
  return { moved, google };
}

/**
 * Fusion de deux fiches du même client : la fiche `dropId` disparaît, ses réservations, devis, demandes commerciales, cartes de
 * fidélité, demandes RGPD et envois passent sur `keepId`. Les champs vides de la fiche gardée sont complétés ; notes, allergies et préférences sont mises bout à bout
 * (une allergie n'est jamais perdue). Canal par canal, l'accord ou le retrait le plus récent l'emporte. Irréversible, tracé dans le journal.
 */
export async function mergeCustomers(ctx: AccessContext, keepId: string, dropId: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "customers.manage");
  if (keepId === dropId) throw new CustomerError("Choisissez deux fiches différentes.");
  const { moved, google } = await dbx.transaction(async (tx) => {
    // Fiches tenues, toujours dans le même ordre (C12-023) : un désabonnement ou une allergie notée au même instant n'est pas perdu.
    if (isUuid(keepId) && isUuid(dropId))
      await tx
        .select({ id: schema.customers.id })
        .from(schema.customers)
        .where(
          and(eq(schema.customers.organizationId, ctx.organizationId), inArray(schema.customers.id, [keepId, dropId])),
        )
        .orderBy(asc(schema.customers.id))
        .for("update");
    const keep = await loadCustomer(ctx, keepId, tx);
    const drop = await loadCustomer(ctx, dropId, tx);
    if (keep.anonymizedAt || drop.anonymizedAt)
      throw new CustomerError("Une fiche anonymisée ne peut pas être fusionnée.");
    const keepConsentNewer = (keep.consentAt?.getTime() ?? -1) >= (drop.consentAt?.getTime() ?? -1);
    const consent = keepConsentNewer ? keep : drop;
    const now = new Date();
    const org = ctx.organizationId;
    const moved = { reservations: 0, quotes: 0, leads: 0, campaigns: 0 };
    moved.reservations = (
      await tx
        .update(schema.reservations)
        .set({ customerId: keepId })
        .where(and(eq(schema.reservations.organizationId, org), eq(schema.reservations.customerId, dropId)))
        .returning({ id: schema.reservations.id })
    ).length;
    moved.quotes = (
      await tx
        .update(schema.quotes)
        .set({ customerId: keepId })
        .where(and(eq(schema.quotes.organizationId, org), eq(schema.quotes.customerId, dropId)))
        .returning({ id: schema.quotes.id })
    ).length;
    moved.leads = (
      await tx
        .update(schema.leads)
        .set({ customerId: keepId })
        .where(and(eq(schema.leads.organizationId, org), eq(schema.leads.customerId, dropId)))
        .returning({ id: schema.leads.id })
    ).length;
    // Fidélité : les mouvements suivent la fiche conservée (les visites suivent déjà les réservations).
    await tx
      .update(schema.loyaltyEvents)
      .set({ customerId: keepId })
      .where(and(eq(schema.loyaltyEvents.organizationId, org), eq(schema.loyaltyEvents.customerId, dropId)));
    const cards = await moveLoyaltyCards(tx, org, keepId, dropId);
    await tx
      .update(schema.privacyRequests)
      .set({ customerId: keepId })
      .where(and(eq(schema.privacyRequests.organizationId, org), eq(schema.privacyRequests.customerId, dropId)));
    await tx
      .update(schema.whatsappSends)
      .set({ customerId: keepId })
      .where(and(eq(schema.whatsappSends.organizationId, org), eq(schema.whatsappSends.customerId, dropId)));
    // Fiche gardée au-delà de la durée de conservation (litige) : la protection disparaissait avec la fiche retirée (C04-310).
    const rh = schema.retentionHolds;
    const held = and(eq(rh.organizationId, org), eq(rh.ruleKey, "clients"), eq(rh.entityId, dropId));
    await tx
      .update(rh)
      .set({ entityId: keepId })
      .where(
        and(
          held,
          sql`not exists (select 1 from retention_holds x where x.organization_id = ${org} and x.rule_key = 'clients' and x.entity_id = ${keepId})`,
        ),
      );
    await tx.delete(rh).where(held);
    // Un même envoi ne peut pas compter deux fois le client : on garde la ligne de la fiche conservée.
    const cr = schema.campaignRecipients;
    moved.campaigns = (
      await tx
        .update(cr)
        .set({ customerId: keepId })
        .where(
          and(
            eq(cr.organizationId, org),
            eq(cr.customerId, dropId),
            sql`not exists (select 1 from campaign_recipients x where x.campaign_id = ${cr.campaignId} and x.customer_id = ${keepId})`,
          ),
        )
        .returning({ id: cr.id })
    ).length;
    await tx
      .update(schema.customers)
      .set({
        firstName: keep.firstName ?? drop.firstName,
        phone: keep.phone ?? drop.phone,
        email: keep.email ?? drop.email,
        birthday: keep.birthday ?? drop.birthday,
        notes: joinText(joinText(keep.notes, drop.notes), otherContacts(keep, drop)),
        allergies: joinText(keep.allergies, drop.allergies),
        preferences: joinText(keep.preferences, drop.preferences),
        vip: keep.vip || drop.vip,
        tags: mergeTags(keep.tags, drop.tags),
        ...mergeConsents(keep, drop, {
          sameEmail: !keep.email || normalizeEmailLikeDb(keep.email) === normalizeEmailLikeDb(drop.email),
          samePhone: !keep.phone || normalizePhoneLikeDb(keep.phone) === normalizePhoneLikeDb(drop.phone),
          hasEmail: !!(keep.email ?? drop.email),
          hasPhone: !!(keep.phone ?? drop.phone),
        }),
        consentAt: consent.consentAt,
        consentSource: consent.consentSource,
        updatedAt: now,
      })
      .where(eq(schema.customers.id, keepId));
    await tx
      .delete(schema.customers)
      .where(and(eq(schema.customers.id, dropId), eq(schema.customers.organizationId, org)));
    await writeAudit(tx, {
      organizationId: org,
      userId: ctx.userId,
      action: "customer.merge",
      entityType: "customer",
      entityId: keepId,
      after: { merged: dropId, ...moved, loyaltyCards: cards.moved },
    });
    return { moved, google: cards.google };
  });
  await closeGoogleCards(ctx, google, dbx);
  return moved;
}

/** Étiquettes utilisées dans l'organisation, avec le nombre de fiches (les plus fréquentes d'abord), pour les filtres et les suggestions. */
export async function customerTags(ctx: AccessContext, dbx: DB = defaultDb): Promise<{ tag: string; count: number }[]> {
  assertPermission(ctx, "customers.view");
  const c = schema.customers;
  const rows = await dbx
    .select({ tag: sql<string>`t.tag`, count: sql<number>`count(*)::int` })
    .from(sql`${c} cross join lateral unnest(${c.tags}) as t(tag)`)
    .where(and(eq(c.organizationId, ctx.organizationId), isNull(c.anonymizedAt), clientDici(ctx)))
    .groupBy(sql`t.tag`)
    .orderBy(sql`count(*) desc`, sql`t.tag`)
    .limit(60);
  return rows;
}
