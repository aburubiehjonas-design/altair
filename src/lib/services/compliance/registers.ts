/**
 * Registres de conformité sans papier (v0.162) : EPI remis, exercices incendie, contrôles réglementaires réels,
 * attestations de vigilance des fournisseurs.
 *
 * Automatique d'abord (CLAUDE.md, ADR-173) :
 * - Contrôles : chaque rapport rangé dans Documents (lignes « Sécurité et contrôles » et catégorie « Contrôles
 *   réglementaires ») devient une ligne du registre, avec sa date, son organisme et son échéance, sans ressaisie.
 * - Vigilance : les fournisseurs concernés sont trouvés dans les achats des 12 derniers mois (seuil de 5 000 € HT) ;
 *   il ne reste qu'à ranger l'attestation reçue.
 * - Prochaine échéance proposée selon une périodicité sourcée, à valider par un professionnel.
 * Jamais supprimé : une ligne erronée est annulée avec un motif (audit conservé).
 */
import { and, desc, eq, gte, inArray, isNotNull, isNull, or, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { z } from "zod";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, hasPermission, type AccessContext } from "@/lib/auth/permissions";
import { canReadSensitivity } from "@/lib/business-docs/rules";
import { Money } from "@/lib/finance";
import { addMonthsClamped } from "@/lib/finance/recurrence";
import {
  REGISTER_KINDS,
  TOPICS,
  latestByTopic,
  proposedNextDue,
  topicOf,
  vigilanceConcerned,
  vigilanceState,
  type RegisterKind,
} from "@/lib/admin/registers";
import { writeAudit } from "@/lib/services/core/audit";
import { requireEstablishment } from "@/lib/services/core/scope";
import { DomainError } from "@/lib/errors";
import { isCalendarDay } from "@/lib/format/date-heure";

export class RegisterError extends DomainError {}
const isUuid = (v: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
const isoDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Date invalide (AAAA-MM-JJ)")
  .refine(isCalendarDay, "Date invalide (AAAA-MM-JJ)");
const optText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .optional()
    .nullable()
    .transform((v) => v || null);
const optUuid = (msg: string) =>
  z
    .string()
    .optional()
    .nullable()
    .transform((v) => v || null)
    .refine((v) => v === null || isUuid(v), msg);
const optInt = (min: number, max: number, msg: string) =>
  z
    .union([z.literal(""), z.null(), z.coerce.number().int().min(min, msg).max(max, msg)])
    .optional()
    .transform((v) => (v === "" || v === undefined || v === null ? null : v));
const optDate = z
  .string()
  .optional()
  .nullable()
  .transform((v) => v || null)
  .refine((v) => v === null || /^\d{4}-\d{2}-\d{2}$/.test(v), "Date invalide (AAAA-MM-JJ)");

export const registerEntrySchema = z.object({
  establishmentId: z.string().uuid("Établissement obligatoire"),
  kind: z.enum(REGISTER_KINDS.map((k) => k.code) as [RegisterKind, ...RegisterKind[]], { message: "Registre inconnu" }),
  topic: z.string().trim().min(1, "Type obligatoire").max(40),
  title: optText(160),
  employeeId: optUuid("Salarié invalide"),
  supplierId: optUuid("Fournisseur invalide"),
  organism: optText(160),
  performedOn: isoDate,
  /** Vide : échéance proposée par ALTAIR selon la périodicité du type. */
  nextDueOn: optDate,
  quantity: optInt(1, 1000, "Quantité entre 1 et 1 000"),
  size: optText(20),
  result: z
    .enum(["conforme", "reserves", "non_conforme", ""])
    .optional()
    .nullable()
    .transform((v) => v || null),
  participants: optInt(0, 10000, "Nombre de participants invalide"),
  durationMinutes: optInt(1, 1440, "Durée entre 1 et 1 440 minutes"),
  observations: optText(2000),
  documentId: optUuid("Document invalide"),
});
export type RegisterEntryInput = z.input<typeof registerEntrySchema>;

/** Ajoute une ligne à un registre. Droits : conformité (gestion). */
export async function addRegisterEntry(
  ctx: AccessContext,
  input: RegisterEntryInput,
  today: string,
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "compliance.manage");
  const d = registerEntrySchema.parse(input);
  await requireEstablishment(ctx, d.establishmentId, dbx);
  const topic = topicOf(d.kind, d.topic);
  if (!topic) throw new RegisterError("Type inconnu pour ce registre.");
  if (d.performedOn > today)
    throw new RegisterError("La date ne peut pas être dans le futur : le registre consigne ce qui a été fait.");
  if (d.kind === "epi" && !d.employeeId) throw new RegisterError("Indiquez le salarié à qui l'équipement a été remis.");
  if (d.kind === "vigilance" && !d.supplierId) throw new RegisterError("Indiquez le fournisseur de l'attestation.");
  if (d.kind === "exercice_incendie" && d.participants === null)
    throw new RegisterError("Indiquez le nombre de participants à l'exercice.");
  if (d.employeeId) {
    const [e] = await dbx
      .select({ id: schema.employees.id })
      .from(schema.employees)
      .where(
        and(
          eq(schema.employees.id, d.employeeId),
          eq(schema.employees.organizationId, ctx.organizationId),
          eq(schema.employees.establishmentId, d.establishmentId),
        ),
      );
    if (!e) throw new RegisterError("Salarié introuvable dans cet établissement.", { code: "introuvable" });
  }
  if (d.supplierId) {
    const [s] = await dbx
      .select({ id: schema.suppliers.id })
      .from(schema.suppliers)
      .where(and(eq(schema.suppliers.id, d.supplierId), eq(schema.suppliers.organizationId, ctx.organizationId)));
    if (!s) throw new RegisterError("Fournisseur introuvable.", { code: "introuvable" });
  }
  if (d.documentId) await ownDocument(ctx, d.documentId, d.establishmentId, dbx);
  const nextDueOn = d.nextDueOn ?? proposedNextDue(d.kind, d.topic, d.performedOn);
  if (nextDueOn && nextDueOn < d.performedOn)
    throw new RegisterError("L'échéance ne peut pas précéder la date de réalisation.");
  return dbx.transaction(async (tx) => {
    const [row] = await tx
      .insert(schema.registerEntries)
      .values({
        organizationId: ctx.organizationId,
        establishmentId: d.establishmentId,
        kind: d.kind,
        topic: d.topic,
        title: d.title ?? topic.label,
        employeeId: d.employeeId,
        supplierId: d.supplierId,
        organism: d.organism,
        performedOn: d.performedOn,
        nextDueOn,
        quantity: d.quantity,
        size: d.size,
        result: d.result,
        participants: d.participants,
        durationMinutes: d.durationMinutes,
        observations: d.observations,
        documentId: d.documentId,
        source: "saisie",
        createdBy: ctx.userId,
      })
      .returning();
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "register.add",
      entityType: "register_entry",
      entityId: row!.id,
      after: { ...d, nextDueOn },
    });
    return row!;
  });
}

async function ownDocument(ctx: AccessContext, documentId: string, establishmentId: string, dbx: DB) {
  const [doc] = await dbx
    .select({ id: schema.businessDocuments.id })
    .from(schema.businessDocuments)
    .where(
      and(
        eq(schema.businessDocuments.id, documentId),
        eq(schema.businessDocuments.organizationId, ctx.organizationId),
        eq(schema.businessDocuments.establishmentId, establishmentId),
      ),
    );
  if (!doc) throw new RegisterError("Document introuvable dans cet établissement.", { code: "introuvable" });
}

/** Annule une ligne (jamais supprimée) avec un motif. */
export async function cancelRegisterEntry(ctx: AccessContext, id: string, reason: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "compliance.manage");
  if (!isUuid(id)) throw new RegisterError("Ligne introuvable.", { code: "introuvable" });
  const why = reason.trim();
  if (why.length < 3) throw new RegisterError("Indiquez le motif de l'annulation.");
  const r = schema.registerEntries;
  const [row] = await dbx
    .select()
    .from(r)
    .where(and(eq(r.id, id), eq(r.organizationId, ctx.organizationId)));
  if (!row) throw new RegisterError("Ligne introuvable.", { code: "introuvable" });
  await requireEstablishment(ctx, row.establishmentId, dbx);
  if (row.cancelledAt) throw new RegisterError("Cette ligne est déjà annulée.");
  await dbx.transaction(async (tx) => {
    await tx
      .update(r)
      .set({ cancelledAt: new Date(), cancelledBy: ctx.userId, cancelReason: why.slice(0, 500) })
      .where(eq(r.id, id));
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "register.cancel",
      entityType: "register_entry",
      entityId: id,
      before: { cancelledAt: null },
      after: { reason: why },
    });
  });
}

/** Lignes de la liste des pièces (Documents) qui alimentent chaque type de contrôle. */
const CONTROL_BY_CHECKLIST = new Map(
  TOPICS.controle.filter((t) => t.checklistCode).map((t) => [t.checklistCode!, t.code]),
);

/**
 * Contrôles remplis tout seuls depuis Documents : chaque rapport daté (date d'émission) d'une ligne « Sécurité et
 * contrôles », de la dératisation, des analyses ou de la catégorie « Contrôles réglementaires » devient une ligne du
 * registre (une seule fois par document, versions remplacées comprises). Renvoie le nombre de lignes créées.
 */
export async function syncControlsFromDocuments(
  ctx: AccessContext,
  establishmentId: string,
  dbx: DB = defaultDb,
): Promise<number> {
  assertPermission(ctx, "compliance.manage");
  await requireEstablishment(ctx, establishmentId, dbx);
  const bd = schema.businessDocuments;
  const docs = await dbx
    .select({
      id: bd.id,
      title: bd.title,
      category: bd.category,
      checklistCode: bd.checklistCode,
      party: bd.party,
      issuedOn: bd.issuedOn,
      expiresOn: bd.expiresOn,
    })
    .from(bd)
    .where(
      and(
        eq(bd.organizationId, ctx.organizationId),
        eq(bd.establishmentId, establishmentId),
        isNotNull(bd.issuedOn),
        or(eq(bd.category, "controle"), inArray(bd.checklistCode, [...CONTROL_BY_CHECKLIST.keys()])),
      ),
    );
  if (!docs.length) return 0;
  const r = schema.registerEntries;
  const known = new Set(
    (
      await dbx
        .select({ ref: r.sourceRef })
        .from(r)
        .where(and(eq(r.organizationId, ctx.organizationId), eq(r.kind, "controle"), eq(r.source, "document")))
    ).map((x) => x.ref),
  );
  // Le registre d'accessibilité n'est pas un contrôle daté : il reste dans Documents.
  const todo = docs.filter(
    (d) => !known.has(d.id) && d.checklistCode !== "accessibilite" && d.checklistCode !== "registre_securite",
  );
  if (!todo.length) return 0;
  return dbx.transaction(async (tx) => {
    let n = 0;
    for (const d of todo) {
      const topic = (d.checklistCode && CONTROL_BY_CHECKLIST.get(d.checklistCode)) || "autre";
      const performedOn = d.issuedOn!;
      const nextDueOn =
        d.expiresOn && d.expiresOn >= performedOn ? d.expiresOn : proposedNextDue("controle", topic, performedOn);
      const ins = await tx
        .insert(schema.registerEntries)
        .values({
          organizationId: ctx.organizationId,
          establishmentId,
          kind: "controle",
          topic,
          title: topic === "autre" ? d.title : topicOf("controle", topic)!.label,
          organism: d.party,
          performedOn,
          nextDueOn,
          documentId: d.id,
          source: "document",
          sourceRef: d.id,
          createdBy: ctx.userId,
        })
        .onConflictDoNothing()
        .returning({ id: schema.registerEntries.id });
      n += ins.length;
    }
    if (n)
      await writeAudit(tx, {
        organizationId: ctx.organizationId,
        userId: ctx.userId,
        action: "register.sync_documents",
        entityType: "establishment",
        entityId: establishmentId,
        after: { created: n },
      });
    return n;
  });
}

const creator = alias(schema.users, "creator");

/** Lignes d'un registre (annulées comprises, en fin de liste) et dernière réalisation par type. */
export async function listRegister(
  ctx: AccessContext,
  establishmentId: string,
  kind: RegisterKind,
  today: string,
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "compliance.view");
  await requireEstablishment(ctx, establishmentId, dbx);
  if (kind === "controle" && hasPermission(ctx, "compliance.manage"))
    await syncControlsFromDocuments(ctx, establishmentId, dbx);
  const r = schema.registerEntries,
    e = schema.employees,
    s = schema.suppliers,
    bd = schema.businessDocuments;
  const rows = await dbx
    .select({
      id: r.id,
      topic: r.topic,
      title: r.title,
      organism: r.organism,
      performedOn: r.performedOn,
      nextDueOn: r.nextDueOn,
      quantity: r.quantity,
      size: r.size,
      result: r.result,
      participants: r.participants,
      durationMinutes: r.durationMinutes,
      observations: r.observations,
      source: r.source,
      cancelledAt: r.cancelledAt,
      cancelReason: r.cancelReason,
      createdAt: r.createdAt,
      employeeId: r.employeeId,
      employeeName: sql<
        string | null
      >`CASE WHEN ${e.id} IS NULL THEN NULL ELSE ${e.firstName} || ' ' || ${e.lastName} END`,
      supplierId: r.supplierId,
      supplierName: s.name,
      documentId: r.documentId,
      documentTitle: bd.title,
      documentSensitivity: bd.sensitivity,
      by: creator.displayName,
    })
    .from(r)
    .leftJoin(e, eq(e.id, r.employeeId))
    .leftJoin(s, eq(s.id, r.supplierId))
    .leftJoin(bd, eq(bd.id, r.documentId))
    .innerJoin(creator, eq(creator.id, r.createdBy))
    .where(and(eq(r.organizationId, ctx.organizationId), eq(r.establishmentId, establishmentId), eq(r.kind, kind)))
    .orderBy(sql`${r.cancelledAt} IS NOT NULL`, desc(r.performedOn), desc(r.createdAt))
    .limit(1000);
  const entries = rows.map((x) => ({
    ...x,
    documentReadable: !!x.documentId && canReadSensitivity(ctx, x.documentSensitivity ?? "normal"),
  }));
  const active = entries.filter((x) => !x.cancelledAt);
  const expected =
    kind === "exercice_incendie"
      ? ["evacuation"]
      : kind === "controle"
        ? TOPICS.controle.filter((t) => t.months && t.checklistCode).map((t) => t.code)
        : [];
  return { entries, latest: kind === "epi" || kind === "vigilance" ? [] : latestByTopic(active, expected, today) };
}

/**
 * Attestations de vigilance : fournisseurs dont les achats HT des 12 derniers mois (factures moins avoirs, toutes les
 * entreprises de l'organisation) atteignent le seuil, avec l'état de leur dernière attestation URSSAF.
 */
export async function vigilanceOverview(
  ctx: AccessContext,
  establishmentId: string,
  today: string,
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "compliance.view");
  await requireEstablishment(ctx, establishmentId, dbx);
  const pi = schema.purchaseInvoices,
    s = schema.suppliers,
    r = schema.registerEntries;
  const since = addMonthsClamped(today, -12);
  const totals = await dbx
    .select({
      supplierId: pi.supplierId,
      name: s.name,
      siret: s.siret,
      totalHt: sql<string>`coalesce(sum(CASE WHEN ${pi.kind} = 'credit_note' THEN -${pi.totalHt} ELSE ${pi.totalHt} END), 0)::text`,
      invoices: sql<number>`count(*)::int`,
    })
    .from(pi)
    .innerJoin(s, eq(s.id, pi.supplierId))
    .where(
      and(
        eq(pi.organizationId, ctx.organizationId),
        eq(pi.establishmentId, establishmentId),
        isNull(pi.cancelledAt),
        gte(pi.invoiceDate, since),
      ),
    )
    .groupBy(pi.supplierId, s.name, s.siret);
  const attests = await dbx
    .select({ supplierId: r.supplierId, performedOn: r.performedOn, nextDueOn: r.nextDueOn, documentId: r.documentId })
    .from(r)
    .where(
      and(
        eq(r.organizationId, ctx.organizationId),
        eq(r.kind, "vigilance"),
        eq(r.topic, "urssaf"),
        isNull(r.cancelledAt),
      ),
    )
    .orderBy(desc(r.performedOn));
  const latest = new Map<string, (typeof attests)[number]>();
  for (const a of attests) if (a.supplierId && !latest.has(a.supplierId)) latest.set(a.supplierId, a);
  const rows = totals
    .map((t) => ({
      ...t,
      totalHt: Money.of(t.totalHt).toFixed(),
      concerned: vigilanceConcerned(t.totalHt),
      attestation: latest.get(t.supplierId) ?? null,
    }))
    .filter((t) => t.concerned || t.attestation)
    .map((t) => ({ ...t, ...vigilanceState(t.attestation, today) }))
    .sort((a, b) => Number(b.concerned) - Number(a.concerned) || Money.of(b.totalHt).compare(Money.of(a.totalHt)));
  return { since, rows };
}

/** Synthèse par établissement pour la page Conformité et les alertes. */
export async function registersSummary(
  ctx: AccessContext,
  establishmentIds: string[],
  today: string,
  dbx: DB = defaultDb,
) {
  const out = new Map<
    string,
    {
      fireDrill: { state: string; lastOn: string | null; days: number | null };
      controlsLate: string[];
      controlsSoon: string[];
      vigilanceMissing: string[];
    }
  >();
  if (!hasPermission(ctx, "compliance.view")) return out;
  for (const id of establishmentIds) {
    const fire = await listRegister(ctx, id, "exercice_incendie", today, dbx);
    const ctrl = await listRegister(ctx, id, "controle", today, dbx);
    const vig = await vigilanceOverview(ctx, id, today, dbx);
    const evac = fire.latest.find((l) => l.topic === "evacuation");
    const label = (t: string) => topicOf("controle", t)?.label ?? t;
    out.set(id, {
      fireDrill: { state: evac?.state ?? "never", lastOn: evac?.last?.performedOn ?? null, days: evac?.days ?? null },
      controlsLate: ctrl.latest.filter((l) => l.state === "expired" && l.last).map((l) => label(l.topic)),
      controlsSoon: ctrl.latest.filter((l) => l.state === "soon").map((l) => label(l.topic)),
      vigilanceMissing: vig.rows
        .filter((v) => v.concerned && (v.state === "manquante" || v.state === "echue"))
        .map((v) => v.name),
    });
  }
  return out;
}

/** Salariés de l'établissement (EPI) et fournisseurs de l'organisation (vigilance), pour les formulaires. */
export async function registerChoices(ctx: AccessContext, establishmentId: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "compliance.view");
  await requireEstablishment(ctx, establishmentId, dbx);
  const e = schema.employees,
    s = schema.suppliers,
    bd = schema.businessDocuments;
  const employees = await dbx
    .select({ id: e.id, name: sql<string>`${e.firstName} || ' ' || ${e.lastName}`, team: e.team })
    .from(e)
    .where(and(eq(e.organizationId, ctx.organizationId), eq(e.establishmentId, establishmentId), isNull(e.archivedAt)))
    .orderBy(e.lastName, e.firstName);
  const suppliers = await dbx
    .select({ id: s.id, name: s.name })
    .from(s)
    .where(and(eq(s.organizationId, ctx.organizationId), isNull(s.archivedAt)))
    .orderBy(s.name);
  const documents = hasPermission(ctx, "documents.view")
    ? (
        await dbx
          .select({ id: bd.id, title: bd.title, sensitivity: bd.sensitivity })
          .from(bd)
          .where(
            and(
              eq(bd.organizationId, ctx.organizationId),
              eq(bd.establishmentId, establishmentId),
              isNull(bd.archivedAt),
            ),
          )
          .orderBy(desc(bd.createdAt))
          .limit(300)
      ).filter((d) => canReadSensitivity(ctx, d.sensitivity))
    : [];
  return { employees, suppliers, documents };
}
