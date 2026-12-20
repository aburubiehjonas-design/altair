/**
 * Maintenance (lot 5, étape 4) : registre des équipements (mêmes équipements que le HACCP, avec fiche technique),
 * pannes signalées par l'équipe (photo facultative), interventions avec coût HT et prochaine échéance d'entretien.
 * Coûts en Decimal (jamais de flottant) ; une intervention ne se modifie pas, elle s'annule avec un motif.
 */
import { and, asc, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, type AccessContext } from "@/lib/auth/permissions";
import { HaccpError as MaintenanceError } from "@/lib/haccp/errors";
import {
  INTERVENTION_KINDS,
  ISSUE_SEVERITIES,
  ISSUE_STATUSES,
  addMonths,
  repairVerdict,
  serviceDue,
  type InterventionKind,
  type IssueSeverity,
  type IssueStatus,
} from "@/lib/ops/rules";
import { toDecimal } from "@/lib/finance";
import { sniffMime } from "@/lib/services/team/employee-space";
import { writeAudit } from "@/lib/services/core/audit";
import { dispatchNotification, membersWith } from "@/lib/services/core/notification-center";
import { requireEstablishment } from "@/lib/services/core/scope";
import { isCalendarDay } from "@/lib/format/date-heure";

export { MaintenanceError };
const isUuid = (v: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
const parisDay = (d: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Paris" }).format(d);
const optText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .optional()
    .nullable()
    .transform((v) => v || null);
const optDate = z
  .string()
  .optional()
  .nullable()
  .transform((v) => v || null)
  .refine((v) => v === null || /^\d{4}-\d{2}-\d{2}$/.test(v), "Date invalide");
const minusDays = (iso: string, n: number) =>
  new Date(Date.parse(`${iso}T00:00:00Z`) - n * 86_400_000).toISOString().slice(0, 10);
const MAX_PHOTO = 5 * 1024 * 1024;

async function loadEquipment(ctx: AccessContext, id: string, dbx: DB) {
  if (!isUuid(id)) throw new MaintenanceError("Équipement introuvable.", { code: "introuvable" });
  const [e] = await dbx
    .select()
    .from(schema.equipment)
    .where(and(eq(schema.equipment.id, id), eq(schema.equipment.organizationId, ctx.organizationId)));
  if (!e) throw new MaintenanceError("Équipement introuvable.", { code: "introuvable" });
  await requireEstablishment(ctx, e.establishmentId, dbx);
  return e;
}

/** Montant HT facultatif saisi à la française (« 180,50 ») : chaîne Decimal à 2 décimales, jamais de flottant. */
export const cost = z
  .string()
  .optional()
  .nullable()
  .transform((v, c) => {
    const s = (v ?? "").replace(/[\s €]/g, "").replace(",", ".");
    if (!s) return null;
    try {
      const d = toDecimal(s, "Coût");
      if (d.isNegative()) throw new Error();
      return d.toDecimalPlaces(2).toFixed(2);
    } catch {
      c.addIssue({ code: "custom", message: "Coût invalide (ex. 180,50)" });
      return z.NEVER;
    }
  });

/* ──────────────── Fiche équipement ──────────────── */

export const detailsSchema = z.object({
  brand: optText(80),
  model: optText(80),
  serialNumber: optText(80),
  installedOn: optDate,
  warrantyUntil: optDate,
  servicePartner: optText(120),
  servicePhone: optText(40),
  serviceEveryMonths: z
    .string()
    .optional()
    .nullable()
    .transform((v, c) => {
      if (!v) return null;
      const n = Number(v);
      if (!Number.isInteger(n) || n < 1 || n > 60) {
        c.addIssue({ code: "custom", message: "Entretien : tous les 1 à 60 mois" });
        return z.NEVER;
      }
      return n;
    }),
  purchasePriceHt: cost,
});

export async function saveEquipmentDetails(
  ctx: AccessContext,
  id: string,
  input: z.input<typeof detailsSchema>,
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "maintenance.manage");
  const before = await loadEquipment(ctx, id, dbx);
  const d = detailsSchema.parse(input);
  return dbx.transaction(async (tx) => {
    const [row] = await tx.update(schema.equipment).set(d).where(eq(schema.equipment.id, id)).returning();
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "equipment.details",
      entityType: "equipment",
      entityId: id,
      before,
      after: row,
    });
    return row!;
  });
}

/** Registre : équipements avec pannes ouvertes, dernière intervention et prochaine échéance d'entretien. */
export async function equipmentRegister(
  ctx: AccessContext,
  establishmentId: string,
  now: Date = new Date(),
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "maintenance.view");
  await requireEstablishment(ctx, establishmentId, dbx);
  const today = parisDay(now);
  const eqs = await dbx
    .select()
    .from(schema.equipment)
    .where(
      and(
        eq(schema.equipment.organizationId, ctx.organizationId),
        eq(schema.equipment.establishmentId, establishmentId),
        isNull(schema.equipment.archivedAt),
      ),
    )
    .orderBy(asc(schema.equipment.position), asc(schema.equipment.name));
  if (!eqs.length) return [];
  const ids = eqs.map((e) => e.id);
  const i = schema.maintenanceInterventions,
    p = schema.maintenanceIssues;
  const from = minusDays(today, 364);
  const [last, open, spent] = await Promise.all([
    dbx
      .select({
        equipmentId: i.equipmentId,
        lastOn: sql<string | null>`max(${i.performedOn})::text`,
        nextDue: sql<
          string | null
        >`(array_agg(${i.nextDueOn}::text ORDER BY ${i.performedOn} DESC, ${i.createdAt} DESC) FILTER (WHERE ${i.nextDueOn} IS NOT NULL))[1]`,
      })
      .from(i)
      .where(and(inArray(i.equipmentId, ids), isNull(i.cancelledAt)))
      .groupBy(i.equipmentId),
    dbx
      .select({
        equipmentId: p.equipmentId,
        n: sql<number>`count(*)::int`,
        blocking: sql<number>`count(*) filter (where ${p.severity} = 'bloquant')::int`,
      })
      .from(p)
      .where(and(inArray(p.equipmentId, ids), sql`${p.status} <> 'resolu'`))
      .groupBy(p.equipmentId),
    // Coût : factures de réparation et d'entretien rattachées (HT) + interventions chiffrées dont la panne n'a pas de facture (la facture fait foi).
    dbx
      .execute<{ equipment_id: string; total: string | null; priced: number; count: number; repairs: number }>(
        sql`
      SELECT equipment_id, sum(cost)::text AS total, count(cost)::int AS priced, count(*)::int AS count, count(*) FILTER (WHERE repair)::int AS repairs FROM (
        SELECT equipment_id, cost_ht AS cost, (kind = 'curative' OR issue_id IS NOT NULL) AS repair FROM maintenance_interventions iv
        WHERE equipment_id IN (${sql.join(
          ids.map((x) => sql`${x}::uuid`),
          sql`, `,
        )}) AND cancelled_at IS NULL AND performed_on BETWEEN ${from}::date AND ${today}::date
          AND (issue_id IS NULL OR NOT EXISTS (SELECT 1 FROM maintenance_invoices mi WHERE mi.issue_id = iv.issue_id AND mi.cancelled_at IS NULL))
        UNION ALL
        SELECT equipment_id, amount_ht AS cost, kind = 'reparation' AS repair FROM maintenance_invoices
        WHERE equipment_id IN (${sql.join(
          ids.map((x) => sql`${x}::uuid`),
          sql`, `,
        )}) AND cancelled_at IS NULL AND invoice_date BETWEEN ${from}::date AND ${today}::date
      ) c GROUP BY equipment_id`,
      )
      .then((r) =>
        r.rows.map((x) => ({
          equipmentId: x.equipment_id,
          total: x.total,
          priced: Number(x.priced),
          count: Number(x.count),
          repairs: Number(x.repairs),
        })),
      ),
  ]);
  const L = new Map(last.map((x) => [x.equipmentId, x])),
    O = new Map(open.map((x) => [x.equipmentId, x])),
    S = new Map(spent.map((x) => [x.equipmentId, x]));
  return eqs.map((e) => {
    const l = L.get(e.id);
    // Échéance : celle de la dernière intervention, sinon dernière intervention (ou mise en service) + périodicité.
    const base = l?.lastOn ?? e.installedOn;
    const nextDue = l?.nextDue ?? (e.serviceEveryMonths && base ? addMonths(base, e.serviceEveryMonths) : null);
    return {
      equipment: e,
      lastServiceOn: l?.lastOn ?? null,
      nextDue,
      due: serviceDue(nextDue, today),
      openIssues: Number(O.get(e.id)?.n ?? 0),
      blockingIssues: Number(O.get(e.id)?.blocking ?? 0),
      underWarranty: !!e.warrantyUntil && e.warrantyUntil >= today,
      ...costSummary(S.get(e.id), e.purchasePriceHt),
    };
  });
}

/** Coût des 12 derniers mois d'un équipement et avis « à remplacer ? » (règle pure repairVerdict). */
function costSummary(
  sp: { total: string | null; priced: number; count: number; repairs: number } | undefined,
  purchasePriceHt: string | null,
) {
  const cost12Ht = sp?.total ?? null;
  return {
    cost12Ht,
    interventions12: Number(sp?.count ?? 0),
    priced12: Number(sp?.priced ?? 0),
    repairs12: Number(sp?.repairs ?? 0),
    verdict: repairVerdict(cost12Ht, purchasePriceHt),
  };
}

/** Fiche d'un équipement avec son état de maintenance. */
export async function equipmentCard(ctx: AccessContext, id: string, now: Date = new Date(), dbx: DB = defaultDb) {
  assertPermission(ctx, "maintenance.view");
  const e = await loadEquipment(ctx, id, dbx);
  const r = (await equipmentRegister(ctx, e.establishmentId, now, dbx)).find((x) => x.equipment.id === id);
  if (!r) throw new MaintenanceError("Équipement introuvable.", { code: "introuvable" });
  return r;
}

/* ──────────────── Pannes ──────────────── */

export const issueSchema = z.object({
  equipmentId: z.string().uuid("Choisissez l'équipement"),
  title: z.string().trim().min(3, "Décrivez la panne en quelques mots").max(160),
  description: optText(2000),
  severity: z.enum(ISSUE_SEVERITIES.map((x) => x.code) as [IssueSeverity, ...IssueSeverity[]], {
    message: "Gravité invalide",
  }),
});

export async function reportIssue(
  ctx: AccessContext,
  input: z.input<typeof issueSchema>,
  photo: Uint8Array | null,
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "maintenance.report");
  const d = issueSchema.parse(input);
  const e = await loadEquipment(ctx, d.equipmentId, dbx);
  if (e.archivedAt) throw new MaintenanceError("Cet équipement est archivé.");
  let mime: string | null = null;
  if (photo && photo.length) {
    if (photo.length > MAX_PHOTO) throw new MaintenanceError("Photo trop lourde : 5 Mo au maximum.");
    mime = sniffMime(photo);
    if (!mime || !mime.startsWith("image/"))
      throw new MaintenanceError("La photo doit être une image JPEG, PNG ou WebP.");
  }
  return dbx.transaction(async (tx) => {
    const [row] = await tx
      .insert(schema.maintenanceIssues)
      .values({
        organizationId: ctx.organizationId,
        establishmentId: e.establishmentId,
        equipmentId: e.id,
        title: d.title,
        description: d.description,
        severity: d.severity,
        photo: mime ? Buffer.from(photo!) : null,
        photoMime: mime,
        reportedBy: ctx.userId,
      })
      .returning({ id: schema.maintenanceIssues.id });
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "maintenance_issue.report",
      entityType: "maintenance_issue",
      entityId: row!.id,
      after: { ...d, photo: !!mime },
    });
    // Direction et responsables maintenance de l'établissement prévenus aussitôt (cloche, e-mail, téléphone selon leurs choix).
    const to = [
      ...new Set([
        ...(await membersWith(tx, ctx.organizationId, "maintenance.manage", e.establishmentId, ctx.userId)),
        ...(await membersWith(tx, ctx.organizationId, "maintenance.approve", e.establishmentId, ctx.userId)),
      ]),
    ];
    if (to.length) {
      const [me] = await tx
        .select({ name: schema.users.displayName })
        .from(schema.users)
        .where(eq(schema.users.id, ctx.userId));
      const sev = d.severity === "bloquant" ? "Panne bloquante" : d.severity === "genant" ? "Panne" : "Petite panne";
      await dispatchNotification(tx, ctx.organizationId, to, {
        category: "maintenance",
        kind: "panne_signalee",
        title: `${sev} : ${e.name}`,
        body: `${d.title}${me ? ` · signalée par ${me.name}` : ""}`,
        href: `/maintenance/pannes/${row!.id}`,
      });
    }
    return row!;
  });
}

const issueCols = {
  id: schema.maintenanceIssues.id,
  establishmentId: schema.maintenanceIssues.establishmentId,
  equipmentId: schema.maintenanceIssues.equipmentId,
  title: schema.maintenanceIssues.title,
  description: schema.maintenanceIssues.description,
  severity: schema.maintenanceIssues.severity,
  status: schema.maintenanceIssues.status,
  reportedAt: schema.maintenanceIssues.reportedAt,
  resolvedAt: schema.maintenanceIssues.resolvedAt,
  resolution: schema.maintenanceIssues.resolution,
  hasPhoto: sql<boolean>`${schema.maintenanceIssues.photo} IS NOT NULL`,
};

export async function listIssues(
  ctx: AccessContext,
  establishmentId: string,
  opts: { openOnly?: boolean; equipmentId?: string } = {},
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "maintenance.view");
  await requireEstablishment(ctx, establishmentId, dbx);
  const p = schema.maintenanceIssues;
  return dbx
    .select({ ...issueCols, equipmentName: schema.equipment.name, by: schema.users.displayName })
    .from(p)
    .innerJoin(schema.equipment, eq(schema.equipment.id, p.equipmentId))
    .innerJoin(schema.users, eq(schema.users.id, p.reportedBy))
    .where(
      and(
        eq(p.organizationId, ctx.organizationId),
        eq(p.establishmentId, establishmentId),
        opts.openOnly ? sql`${p.status} <> 'resolu'` : undefined,
        opts.equipmentId && isUuid(opts.equipmentId) ? eq(p.equipmentId, opts.equipmentId) : undefined,
      ),
    )
    .orderBy(
      sql`case ${p.status} when 'resolu' then 1 else 0 end`,
      sql`case ${p.severity} when 'bloquant' then 0 when 'genant' then 1 else 2 end`,
      desc(p.reportedAt),
    )
    .limit(500);
}

export async function getIssue(ctx: AccessContext, id: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "maintenance.view");
  if (!isUuid(id)) throw new MaintenanceError("Panne introuvable.", { code: "introuvable" });
  const p = schema.maintenanceIssues;
  const [r] = await dbx
    .select({ ...issueCols, equipmentName: schema.equipment.name, by: schema.users.displayName })
    .from(p)
    .innerJoin(schema.equipment, eq(schema.equipment.id, p.equipmentId))
    .innerJoin(schema.users, eq(schema.users.id, p.reportedBy))
    .where(and(eq(p.id, id), eq(p.organizationId, ctx.organizationId)));
  if (!r) throw new MaintenanceError("Panne introuvable.", { code: "introuvable" });
  await requireEstablishment(ctx, r.establishmentId, dbx);
  return r;
}

export async function readIssuePhoto(ctx: AccessContext, id: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "maintenance.view");
  if (!isUuid(id)) throw new MaintenanceError("Photo introuvable.", { code: "introuvable" });
  const [r] = await dbx
    .select({
      establishmentId: schema.maintenanceIssues.establishmentId,
      photo: schema.maintenanceIssues.photo,
      mime: schema.maintenanceIssues.photoMime,
    })
    .from(schema.maintenanceIssues)
    .where(and(eq(schema.maintenanceIssues.id, id), eq(schema.maintenanceIssues.organizationId, ctx.organizationId)));
  if (!r || !r.photo || !r.mime) throw new MaintenanceError("Photo introuvable.", { code: "introuvable" });
  await requireEstablishment(ctx, r.establishmentId, dbx);
  return { data: r.photo, mime: r.mime };
}

/** Suivi d'une panne : prise en charge, réparée (avec ce qui a été fait), ou réouverte. */
export async function setIssueStatus(
  ctx: AccessContext,
  input: { id: string; status: string; resolution?: string | null },
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "maintenance.manage");
  const status = z
    .enum(ISSUE_STATUSES.map((x) => x.code) as [IssueStatus, ...IssueStatus[]], { message: "Statut invalide" })
    .parse(input.status);
  const before = await getIssue(ctx, input.id, dbx);
  const resolution = input.resolution?.trim().slice(0, 2000) || null;
  if (status === "resolu" && !resolution) throw new MaintenanceError("Indiquez ce qui a été fait pour réparer.");
  return dbx.transaction(async (tx) => {
    const [row] = await tx
      .update(schema.maintenanceIssues)
      .set(
        status === "resolu"
          ? { status, resolution, resolvedAt: new Date(), resolvedBy: ctx.userId }
          : { status, resolution: null, resolvedAt: null, resolvedBy: null },
      )
      .where(eq(schema.maintenanceIssues.id, before.id))
      .returning({ id: schema.maintenanceIssues.id, status: schema.maintenanceIssues.status });
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "maintenance_issue.status",
      entityType: "maintenance_issue",
      entityId: before.id,
      before: { status: before.status },
      after: { status, resolution },
    });
    if (status === "resolu" && before.status !== "resolu") {
      const [rep] = await tx
        .select({ by: schema.maintenanceIssues.reportedBy })
        .from(schema.maintenanceIssues)
        .where(eq(schema.maintenanceIssues.id, before.id));
      if (rep && rep.by !== ctx.userId)
        await dispatchNotification(tx, ctx.organizationId, [rep.by], {
          category: "maintenance",
          kind: "panne_reparee",
          title: `Panne réparée : ${before.equipmentName}`,
          body: resolution ?? "",
          href: `/maintenance/pannes/${before.id}`,
        });
    }
    return row!;
  });
}

/* ──────────────── Interventions ──────────────── */

export const interventionSchema = z.object({
  equipmentId: z.string().uuid("Choisissez l'équipement"),
  issueId: z
    .string()
    .optional()
    .nullable()
    .transform((v) => v || null)
    .refine((v) => v === null || isUuid(v), "Panne invalide"),
  performedOn: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "Date de l'intervention obligatoire")
    .refine(isCalendarDay, "Date de l'intervention obligatoire"),
  kind: z.enum(INTERVENTION_KINDS.map((x) => x.code) as [InterventionKind, ...InterventionKind[]], {
    message: "Type invalide",
  }),
  provider: optText(120),
  description: z.string().trim().min(3, "Décrivez l'intervention").max(2000),
  costHt: cost,
  invoiceRef: optText(80),
  nextDueOn: optDate,
  resolveIssue: z.boolean().default(false),
});

export async function recordIntervention(
  ctx: AccessContext,
  input: z.input<typeof interventionSchema>,
  now: Date = new Date(),
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "maintenance.manage");
  const d = interventionSchema.parse(input);
  const e = await loadEquipment(ctx, d.equipmentId, dbx);
  const today = parisDay(now);
  if (d.performedOn > today) throw new MaintenanceError("L'intervention ne peut pas être datée dans le futur.");
  if (d.nextDueOn && d.nextDueOn <= d.performedOn)
    throw new MaintenanceError("La prochaine échéance doit être après l'intervention.");
  const nextDueOn =
    d.nextDueOn ??
    (e.serviceEveryMonths && d.kind !== "curative" ? addMonths(d.performedOn, e.serviceEveryMonths) : null);
  if (d.issueId) {
    const iss = await getIssue(ctx, d.issueId, dbx);
    if (iss.equipmentId !== e.id) throw new MaintenanceError("Cette panne concerne un autre équipement.");
  }
  return dbx.transaction(async (tx) => {
    const [row] = await tx
      .insert(schema.maintenanceInterventions)
      .values({
        organizationId: ctx.organizationId,
        establishmentId: e.establishmentId,
        equipmentId: e.id,
        issueId: d.issueId,
        performedOn: d.performedOn,
        kind: d.kind,
        provider: d.provider,
        description: d.description,
        costHt: d.costHt,
        invoiceRef: d.invoiceRef,
        nextDueOn,
        recordedBy: ctx.userId,
      })
      .returning();
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "maintenance_intervention.create",
      entityType: "maintenance_intervention",
      entityId: row!.id,
      after: row,
    });
    if (d.issueId && d.resolveIssue) {
      await tx
        .update(schema.maintenanceIssues)
        .set({ status: "resolu", resolution: d.description, resolvedAt: new Date(), resolvedBy: ctx.userId })
        .where(eq(schema.maintenanceIssues.id, d.issueId));
      await writeAudit(tx, {
        organizationId: ctx.organizationId,
        userId: ctx.userId,
        action: "maintenance_issue.status",
        entityType: "maintenance_issue",
        entityId: d.issueId,
        after: { status: "resolu", interventionId: row!.id },
      });
    }
    return row!;
  });
}

export async function listInterventions(
  ctx: AccessContext,
  establishmentId: string,
  opts: { equipmentId?: string; issueId?: string } = {},
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "maintenance.view");
  await requireEstablishment(ctx, establishmentId, dbx);
  const i = schema.maintenanceInterventions;
  return dbx
    .select({ i, equipmentName: schema.equipment.name, by: schema.users.displayName })
    .from(i)
    .innerJoin(schema.equipment, eq(schema.equipment.id, i.equipmentId))
    .innerJoin(schema.users, eq(schema.users.id, i.recordedBy))
    .where(
      and(
        eq(i.organizationId, ctx.organizationId),
        eq(i.establishmentId, establishmentId),
        opts.equipmentId && isUuid(opts.equipmentId) ? eq(i.equipmentId, opts.equipmentId) : undefined,
        opts.issueId && isUuid(opts.issueId) ? eq(i.issueId, opts.issueId) : undefined,
      ),
    )
    .orderBy(desc(i.performedOn), desc(i.createdAt))
    .limit(1000);
}

export async function cancelIntervention(ctx: AccessContext, id: string, reason: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "maintenance.manage");
  const why = reason.trim();
  if (why.length < 3) throw new MaintenanceError("Indiquez le motif de l'annulation.");
  if (!isUuid(id)) throw new MaintenanceError("Intervention introuvable.", { code: "introuvable" });
  const [r] = await dbx
    .select()
    .from(schema.maintenanceInterventions)
    .where(
      and(
        eq(schema.maintenanceInterventions.id, id),
        eq(schema.maintenanceInterventions.organizationId, ctx.organizationId),
      ),
    );
  if (!r) throw new MaintenanceError("Intervention introuvable.", { code: "introuvable" });
  await requireEstablishment(ctx, r.establishmentId, dbx);
  if (r.cancelledAt) throw new MaintenanceError("Déjà annulée.");
  await dbx.transaction(async (tx) => {
    await tx
      .update(schema.maintenanceInterventions)
      .set({ cancelledAt: new Date(), cancelledBy: ctx.userId, cancelReason: why.slice(0, 300) })
      .where(eq(schema.maintenanceInterventions.id, id));
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "maintenance_intervention.cancel",
      entityType: "maintenance_intervention",
      entityId: id,
      before: r,
      after: { cancelReason: why },
    });
  });
}

/** Coût HT des factures de maintenance et des interventions sans facture sur une période (somme SQL exacte), null si rien n'est chiffré (« Donnée manquante »). */
export async function maintenanceCost(
  ctx: AccessContext,
  establishmentId: string,
  from: string,
  to: string,
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "maintenance.view");
  await requireEstablishment(ctx, establishmentId, dbx);
  const r = (
    await dbx.execute<{ total: string | null; priced: number; count: number }>(sql`
    SELECT sum(cost)::text AS total, count(cost)::int AS priced, count(*)::int AS count FROM (
      SELECT cost_ht AS cost FROM maintenance_interventions iv
      WHERE organization_id = ${ctx.organizationId} AND establishment_id = ${establishmentId} AND cancelled_at IS NULL AND performed_on BETWEEN ${from}::date AND ${to}::date
        AND (issue_id IS NULL OR NOT EXISTS (SELECT 1 FROM maintenance_invoices mi WHERE mi.issue_id = iv.issue_id AND mi.cancelled_at IS NULL))
      UNION ALL
      SELECT amount_ht FROM maintenance_invoices
      WHERE organization_id = ${ctx.organizationId} AND establishment_id = ${establishmentId} AND cancelled_at IS NULL AND invoice_date BETWEEN ${from}::date AND ${to}::date
    ) c`)
  ).rows[0];
  return { totalHt: r?.total ?? null, priced: Number(r?.priced ?? 0), count: Number(r?.count ?? 0) };
}

/** Synthèse pour le tableau de bord et les alertes. */
export async function maintenanceStats(
  ctx: AccessContext,
  establishmentId: string,
  now: Date = new Date(),
  dbx: DB = defaultDb,
) {
  const reg = await equipmentRegister(ctx, establishmentId, now, dbx);
  return {
    equipment: reg.length,
    openIssues: reg.reduce((a, r) => a + r.openIssues, 0),
    blockingIssues: reg.reduce((a, r) => a + r.blockingIssues, 0),
    overdue: reg.filter((r) => r.due === "overdue").map((r) => r.equipment.name),
    soon: reg.filter((r) => r.due === "soon").map((r) => r.equipment.name),
  };
}
