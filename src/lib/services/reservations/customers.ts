/**
 * Clientèle (lot 6, étape 3) : fiches clients de l'organisation, historique des réservations, consentements marketing,
 * export et anonymisation (droit à l'effacement).
 * Les fiches sont créées automatiquement à la réservation (téléphone ou e-mail) ou à la main.
 * Un compte limité à certains établissements ne voit que les clients de ses établissements : venus, attendus ou porteurs
 * d'une carte de fidélité.
 */
import { deNom } from "@/lib/format/lieu";
import { consentProof } from "@/lib/reservations/consent-proof";
import { isCalendarDay } from "@/lib/format/date-heure";
import { allFor } from "@/lib/db/concurrency";
import { inArray, sql, and, eq, type SQL, isNull, or, asc, desc } from "drizzle-orm";
import { z } from "zod";
import { chiffresTelephone } from "@/lib/format/sans-accent";
import { contientMots, contient } from "@/lib/db/contient";
import { type DB, schema, db as defaultDb } from "@/lib/db/pool";
import { type AccessContext, assertPermission } from "@/lib/auth/permissions";
import { normalizePhone } from "@/lib/reservations/rules";
import { writeAudit } from "@/lib/services/core/audit";
import { visitNotStamped, stampVisits } from "@/lib/services/reservations/visits";
import { normalizeTags, TagError } from "@/lib/customers/tags";
import { unSeulGeste } from "@/lib/services/core/double-geste";
import { clientDici, loadCustomer, CustomerError } from "@/lib/services/reservations/customers-commun";
import { withdrawElsewhere } from "@/lib/services/reservations/customers-effacement";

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
  // Comptés dans la base : au-delà de 200 réservations, l'historique est coupé et les chiffres du client l'étaient aussi (C04-443).
  const venue = sql`${r.status} in ('arrivee', 'terminee')`;
  const [total] = await dbx
    .select({
      bookings: sql<number>`count(*)::int`,
      covers: sql<number>`coalesce(sum(${r.covers}) filter (where ${venue}), 0)::int`,
      noShows: sql<number>`count(*) filter (where ${r.status} = 'no_show')::int`,
      cancelled: sql<number>`count(*) filter (where ${r.status} = 'annulee')::int`,
      first: sql<string | null>`(min(${r.day}) filter (where ${venue}))::text`,
      last: sql<string | null>`(max(${r.day}) filter (where ${venue}))::text`,
    })
    .from(r)
    .where(and(eq(r.organizationId, ctx.organizationId), eq(r.customerId, id), scope));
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
      bookings: total!.bookings,
      visits: reserved + (stamps?.n ?? 0),
      covers: total!.covers,
      noShows: total!.noShows,
      cancelled: total!.cancelled,
      firstVisit: [total!.first, stamps?.first].flatMap((d) => d ?? []).sort()[0] ?? null,
      lastVisit:
        [total!.last, stamps?.last]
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
