/**
 * Administratif › Annuaire (v0.801) : prestataires et numéros utiles du restaurant. Une seule source par contact : les
 * fournisseurs viennent des Achats et la société de dératisation de l'HACCP, lus en direct ; les sociétés déjà citées dans la
 * maintenance ou les documents sont proposées, il ne manque alors que leur numéro.
 */
import { packsOuverts } from "@/lib/services/account/module-packs";
import { rangerParNom } from "@/lib/format/ordre";
import { and, asc, desc, eq, isNotNull, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, hasPermission, type AccessContext } from "@/lib/auth/permissions";
import {
  TRADE_CODES,
  companyKey,
  addressGaps,
  formatPhone,
  tradeFromApe,
  tradeFromDocument,
  tradeOf,
  tradeFromTopic,
  tradesForEquipment,
  type TradeCode,
} from "@/lib/administratif/directory";
import { readableLevels } from "@/lib/business-docs/rules";
import { compactDigits, isValidSiret } from "@/lib/structure/identifiers";
import { searchDirectory, type DirectoryFetcher, type DirectorySuggestion } from "@/lib/structure/company-directory";
import { writeAudit } from "@/lib/services/core/audit";
import {
  citedProviders,
  equipmentServedBy,
  formerCompanyNames,
  retiredCompanies,
} from "@/lib/services/compliance/maintenance-contacts";
import { requireEstablishment } from "@/lib/services/core/scope";
import { codePostalSerre } from "@/lib/contact";
import { DomainError, NotFoundError } from "@/lib/errors";

const opt = (max: number, label: string) =>
  z
    .string()
    .trim()
    .max(max, `${label} : ${max} caractères au plus.`)
    .nullish()
    .transform((v) => v || null);

export const contactSchema = z
  .object({
    establishmentId: z.string().uuid("Établissement invalide."),
    name: z.string().trim().min(2, "Indiquez le nom de la société.").max(120, "Nom : 120 caractères au plus."),
    trade: z.enum(TRADE_CODES, { message: "Choisissez à quoi sert ce contact." }),
    contactName: opt(80, "Interlocuteur"),
    phone: opt(30, "Téléphone"),
    email: z
      .union([
        z.literal(""),
        z.string().trim().toLowerCase().email("Adresse e-mail incomplète ou mal écrite (ex. nom@exemple.fr).").max(160),
      ])
      .nullish()
      .transform((v) => v || null),
    siret: opt(20, "SIRET"),
    addressLine: opt(160, "Adresse"),
    postalCode: opt(10, "Code postal").transform(codePostalSerre),
    city: opt(80, "Ville"),
    note: opt(200, "Note"),
    urgent: z.boolean().default(false),
  })
  .superRefine((v, c) => {
    if (v.phone && !formatPhone(v.phone))
      c.addIssue({
        code: "custom",
        path: ["phone"],
        message: "Téléphone illisible ou incomplet : écrivez par exemple 01 23 45 67 89.",
      });
    if (!v.phone && !v.email)
      c.addIssue({ code: "custom", path: ["phone"], message: "Indiquez un téléphone ou un e-mail." });
    if (v.urgent && !v.phone)
      c.addIssue({ code: "custom", path: ["phone"], message: "Un contact d'urgence a besoin d'un téléphone." });
    if (v.siret && !isValidSiret(compactDigits(v.siret) ?? ""))
      c.addIssue({ code: "custom", path: ["siret"], message: "SIRET invalide : 14 chiffres." });
  })
  .transform((v) => ({ ...v, phone: formatPhone(v.phone), siret: v.siret ? compactDigits(v.siret) : null }));
export type ContactInput = z.input<typeof contactSchema>;

const C = schema.directoryContacts;
const columns = {
  id: C.id,
  name: C.name,
  trade: C.trade,
  contactName: C.contactName,
  phone: C.phone,
  email: C.email,
  siret: C.siret,
  addressLine: C.addressLine,
  postalCode: C.postalCode,
  city: C.city,
  note: C.note,
  urgent: C.urgent,
};

/** Contacts saisis de l'établissement, sans les données des autres modules (vue d'ensemble, fiche urgences). */
async function ownContacts(ctx: AccessContext, establishmentId: string, dbx: DB) {
  return dbx
    .select(columns)
    .from(C)
    .where(and(eq(C.organizationId, ctx.organizationId), eq(C.establishmentId, establishmentId), isNull(C.archivedAt)))
    .orderBy(asc(C.name))
    .then((l) => rangerParNom(l, (x) => x.name));
}
export type DirectoryContact = Awaited<ReturnType<typeof ownContacts>>[number];

/** Ligne tenue par un autre module : lue en direct, modifiée là-bas. */
export interface LinkedContact {
  id: string;
  name: string;
  trade: TradeCode;
  detail: string | null;
  phone: string | null;
  email: string | null;
  href: string;
  source: "Achats" | "HACCP";
}
export interface ContactLead {
  name: string;
  trade: TradeCode;
  source: string;
  /** Déjà noté sur la fiche d'un équipement : repris tel quel. */
  phone: string | null;
}

/** Modules ouverts sur le compte. */
export async function openPacks(ctx: AccessContext, dbx: DB): Promise<readonly string[]> {
  return packsOuverts(ctx.organizationId, dbx);
}

export async function contactDirectory(ctx: AccessContext, establishmentId: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "compliance.view");
  const est = await requireEstablishment(ctx, establishmentId, dbx);
  const packs = await openPacks(ctx, dbx);
  const org = ctx.organizationId;
  const S = schema.suppliers,
    P = schema.pestControlContracts,
    I = schema.maintenanceInterventions,
    Q = schema.maintenanceQuotes,
    B = schema.businessDocuments;
  const levels = readableLevels(ctx);
  const maintenance = hasPermission(ctx, "maintenance.view");
  const [contacts, suppliers, pest, interventions, quotes, documents, cited, former, retired] = await Promise.all([
    ownContacts(ctx, est.id, dbx),
    packs.includes("achats") && hasPermission(ctx, "purchases.view")
      ? dbx
          .select({
            id: S.id,
            name: S.name,
            family: S.family,
            phone: S.phone,
            email: S.email,
            contactName: S.contactName,
          })
          .from(S)
          .where(and(eq(S.organizationId, org), isNull(S.archivedAt), isNull(S.deletedAt)))
          .orderBy(asc(S.name))
          .then((l) => rangerParNom(l, (x) => x.name))
      : [],
    packs.includes("haccp") && hasPermission(ctx, "haccp.view")
      ? dbx
          .select({
            id: P.id,
            name: P.providerName,
            phone: P.contactPhone,
            email: P.contactEmail,
            visits: P.visitsPerYear,
          })
          .from(P)
          .where(and(eq(P.organizationId, org), eq(P.establishmentId, est.id), isNull(P.archivedAt)))
          .orderBy(asc(P.providerName))
      : [],
    maintenance
      ? dbx
          .selectDistinct({ name: I.provider })
          .from(I)
          .where(
            and(eq(I.organizationId, org), eq(I.establishmentId, est.id), isNull(I.cancelledAt), isNotNull(I.provider)),
          )
          .orderBy(asc(I.provider))
      : [],
    maintenance
      ? dbx
          .selectDistinct({ name: Q.repairer })
          .from(Q)
          .where(and(eq(Q.organizationId, org), eq(Q.establishmentId, est.id)))
          .orderBy(asc(Q.repairer))
      : [],
    levels.length
      ? dbx
          .selectDistinct({ name: B.party, category: B.category, sensitivity: B.sensitivity })
          .from(B)
          .where(
            and(eq(B.organizationId, org), eq(B.establishmentId, est.id), isNull(B.archivedAt), isNotNull(B.party)),
          )
          .orderBy(asc(B.party), asc(B.category))
      : [],
    citedProviders(ctx, est.id, dbx),
    formerCompanyNames(org, est.id, dbx),
    retiredCompanies(org, est.id, dbx),
  ]);
  const linked: LinkedContact[] = [
    ...pest.map((p) => ({
      id: p.id,
      name: p.name,
      trade: "nuisibles" as const,
      detail: p.visits ? `Contrat, ${p.visits} passage${p.visits > 1 ? "s" : ""} par an` : "Contrat",
      phone: formatPhone(p.phone) ?? p.phone,
      email: p.email,
      href: `/haccp/nuisibles?e=${est.id}`,
      source: "HACCP" as const,
    })),
    ...suppliers.map((x) => ({
      id: x.id,
      name: x.name,
      trade: "autre" as const,
      detail: [x.family, x.contactName].filter(Boolean).join(" · ") || null,
      phone: formatPhone(x.phone) ?? x.phone,
      email: x.email,
      href: `/fournisseurs/${x.id}`,
      source: "Achats" as const,
    })),
  ];
  // Sociétés déjà citées ailleurs dans ALTAIR et absentes de l'annuaire : proposées une seule fois.
  // L'ancien nom d'une société renommée reste au registre et sur les passages : il ne se propose pas comme une autre (C06-388).
  // Une société retirée ne se propose pas à nouveau aussitôt : elle attend dans « Contacts retirés » (C06-415).
  const known = new Set([
    ...[...contacts, ...linked].map((x) => companyKey(x.name)),
    ...former.keys(),
    ...retired.keys(),
  ]);
  const leads: ContactLead[] = [];
  const lead = (name: string | null, trade: TradeCode, source: string, phone: string | null = null) => {
    const k = companyKey(name ?? "");
    if (!name || k.length < 2 || known.has(k)) return;
    known.add(k);
    leads.push({ name: name.trim(), trade, source, phone: formatPhone(phone) });
  };
  // La fiche d'un équipement connaît le métier et souvent le numéro : elle passe avant les autres sources.
  if (maintenance)
    for (const x of [...cited.equipment].sort((a, b) => Number(!formatPhone(a.phone)) - Number(!formatPhone(b.phone))))
      lead(x.name, tradesForEquipment(x.kind)[0]!, "vos équipements", x.phone);
  for (const x of cited.register) lead(x.name, tradeFromTopic(x.topic), "le registre de sécurité");
  for (const d of documents)
    if ((levels as string[]).includes(d.sensitivity)) lead(d.name, tradeFromDocument(d.category), "vos documents");
  for (const x of [...interventions, ...quotes]) lead(x.name, "materiel", "la maintenance");
  return {
    contacts,
    linked,
    leads,
    // Ce qui rendrait la fiche urgences fausse une fois imprimée.
    sheetGaps: {
      address: addressGaps(est),
      phones: contacts.filter((c) => c.urgent && c.phone && !formatPhone(c.phone)).map((c) => c.name),
    },
  };
}

/** Nombres de la vue d'ensemble. */
export async function directorySummary(ctx: AccessContext, establishmentId: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "compliance.view");
  const est = await requireEstablishment(ctx, establishmentId, dbx);
  const P = schema.pestControlContracts;
  const [rows, packs] = await Promise.all([ownContacts(ctx, est.id, dbx), openPacks(ctx, dbx)]);
  // Comme la page Annuaire : la dératisation tenue dans HACCP compte aussi (C11-097).
  const pest =
    packs.includes("haccp") && hasPermission(ctx, "haccp.view")
      ? await dbx.$count(
          P,
          and(eq(P.organizationId, ctx.organizationId), eq(P.establishmentId, est.id), isNull(P.archivedAt)),
        )
      : 0;
  return { contacts: rows.length + pest, urgent: rows.filter((r) => r.urgent && r.phone).length };
}

/** Fiche à imprimer près du téléphone : contacts marqués « En urgence » qui ont un numéro. */
export async function emergencySheet(ctx: AccessContext, establishmentId: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "compliance.view");
  const est = await requireEstablishment(ctx, establishmentId, dbx);
  const contacts = (await ownContacts(ctx, est.id, dbx)).filter((c) => c.urgent && c.phone);
  return {
    establishment: est.name,
    address: [est.addressLine, [est.postalCode, est.city].filter(Boolean).join(" ")].filter(Boolean).join(", ") || null,
    missing: addressGaps(est),
    contacts,
  };
}

async function mustContact(ctx: AccessContext, id: string, dbx: DB, retired = false) {
  const [c] = z.string().uuid().safeParse(id).success
    ? await dbx
        .select()
        .from(C)
        .where(
          and(eq(C.id, id), eq(C.organizationId, ctx.organizationId), (retired ? isNotNull : isNull)(C.archivedAt)),
        )
    : [];
  if (!c) throw new NotFoundError("Contact introuvable.");
  await requireEstablishment(ctx, c.establishmentId, dbx);
  return c;
}

/**
 * Même société et même numéro (ou même e-mail quand l'un des deux n'a pas de numéro) : déjà dans l'annuaire. Un second numéro de
 * la même société reste permis. Un enregistrement à la fois par établissement, sinon deux ajouts simultanés passent.
 */
async function assertNew(
  ctx: AccessContext,
  establishmentId: string,
  v: { name: string; phone: string | null; email: string | null },
  id: string | null,
  tx: DB,
) {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`annuaire:${establishmentId}`}))`);
  const key = (name: string) => companyKey(name) || name.trim().toLowerCase();
  const twin = (await ownContacts(ctx, establishmentId, tx)).find(
    (c) =>
      c.id !== id &&
      key(c.name) === key(v.name) &&
      (c.phone && v.phone ? c.phone === v.phone : !!c.email && c.email === v.email),
  );
  if (twin)
    throw new DomainError(
      `« ${twin.name} » est déjà dans l'annuaire avec ${twin.phone && v.phone ? "ce numéro" : "cet e-mail"} (${tradeOf(twin.trade).label}).`,
    );
}

/** Ajoute (sans id) ou modifie un contact. */
export async function saveContact(
  ctx: AccessContext,
  input: ContactInput,
  id: string | null = null,
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "compliance.manage");
  const v = contactSchema.parse(input);
  const est = await requireEstablishment(ctx, v.establishmentId, dbx);
  const before = id ? await mustContact(ctx, id, dbx) : null;
  const { establishmentId: _e, ...data } = v;
  return dbx.transaction(async (tx) => {
    await assertNew(ctx, before?.establishmentId ?? est.id, v, id, tx);
    const [row] = before
      ? await tx
          .update(C)
          .set({ ...data, updatedAt: new Date() })
          .where(and(eq(C.id, before.id), eq(C.organizationId, ctx.organizationId)))
          .returning({ id: C.id })
      : await tx
          .insert(C)
          .values({ ...data, organizationId: ctx.organizationId, establishmentId: est.id, createdBy: ctx.userId })
          .returning({ id: C.id });
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: before ? "directory_contact.update" : "directory_contact.create",
      entityType: "directory_contact",
      entityId: row!.id,
      ...(before ? { before: { name: before.name, trade: before.trade, phone: before.phone } } : {}),
      after: { name: v.name, trade: v.trade, phone: v.phone, urgent: v.urgent },
    });
    return { id: row!.id };
  });
}

/** Retire un contact de l'annuaire (archivé, jamais effacé). Rend les équipements dont il reste le dépanneur (C06-416). */
export async function archiveContact(ctx: AccessContext, id: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "compliance.manage");
  const c = await mustContact(ctx, id, dbx);
  // Lu avant le retrait : une fois retirée, la société perd ses anciens noms.
  const served = await equipmentServedBy(ctx.organizationId, c.establishmentId, c.name, dbx);
  await dbx.transaction(async (tx) => {
    await tx
      .update(C)
      .set({ archivedAt: new Date(), updatedAt: new Date() })
      .where(and(eq(C.id, c.id), eq(C.organizationId, ctx.organizationId)));
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "directory_contact.archive",
      entityType: "directory_contact",
      entityId: c.id,
      after: { name: c.name },
    });
  });
  // Un second numéro de la même société : elle reste à l'annuaire, rien à changer sur les fiches.
  const still = (await ownContacts(ctx, c.establishmentId, dbx)).some((x) => companyKey(x.name) === companyKey(c.name));
  return { equipment: hasPermission(ctx, "maintenance.view") && !still ? served : [] };
}

/** Contacts retirés, les plus récents d'abord : un retrait par erreur se rattrape sans tout retaper. */
export async function retiredContacts(ctx: AccessContext, establishmentId: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "compliance.manage");
  const est = await requireEstablishment(ctx, establishmentId, dbx);
  return dbx
    .select({ id: C.id, name: C.name, phone: C.phone, email: C.email, archivedAt: C.archivedAt })
    .from(C)
    .where(and(eq(C.organizationId, ctx.organizationId), eq(C.establishmentId, est.id), isNotNull(C.archivedAt)))
    .orderBy(desc(C.archivedAt))
    .limit(50);
}

/** Remet un contact retiré dans l'annuaire, tel qu'il était. */
export async function restoreContact(ctx: AccessContext, id: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "compliance.manage");
  const c = await mustContact(ctx, id, dbx, true);
  await dbx.transaction(async (tx) => {
    await assertNew(ctx, c.establishmentId, c, c.id, tx);
    await tx
      .update(C)
      .set({ archivedAt: null, updatedAt: new Date() })
      .where(and(eq(C.id, c.id), eq(C.organizationId, ctx.organizationId)));
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "directory_contact.restore",
      entityType: "directory_contact",
      entityId: c.id,
      after: { name: c.name },
    });
  });
  return { name: c.name };
}

/** Recherche par nom ou SIRET dans l'annuaire public des entreprises : rien n'est enregistré. */
export async function findCompanies(
  ctx: AccessContext,
  q: string,
  fetcher?: DirectoryFetcher,
): Promise<(DirectorySuggestion & { trade: TradeCode | null })[]> {
  assertPermission(ctx, "compliance.manage");
  const rows = await searchDirectory(q, fetcher);
  return rows.filter((r) => !r.closed).map((r) => ({ ...r, trade: tradeFromApe(r.apeCode) }));
}
