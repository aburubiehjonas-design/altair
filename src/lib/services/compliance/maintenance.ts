/**
 * Maintenance (lot 5, étape 4) : registre des équipements (mêmes équipements que le HACCP, avec fiche technique),
 * pannes signalées par l'équipe (photo facultative), interventions avec coût HT et prochaine échéance d'entretien.
 * Coûts en Decimal (jamais de flottant) ; une intervention ne se modifie pas, elle s'annule avec un motif.
 */
import { eq, sql, and, ne, isNull, type SQL, asc, inArray, desc, isNotNull } from "drizzle-orm";
import { z } from "zod";
import { schema, type DB, db as defaultDb } from "@/lib/db/pool";
import { type AccessContext, assertPermission } from "@/lib/auth/permissions";
import { HaccpError as MaintenanceError } from "@/lib/haccp/errors";
import { addMonths, nextServiceOn, serviceDue, repairVerdict } from "@/lib/ops/rules";
import { writeAudit } from "@/lib/services/core/audit";
import { isPremises } from "@/lib/maintenance/rules";
import { requireEstablishment } from "@/lib/services/core/scope";
import { yearTooFar } from "@/lib/format/echeance-loin";
import {
  optText,
  optDate,
  cost,
  type Tx,
  loadEquipment,
  parisDay,
  minusDays,
} from "@/lib/services/compliance/maintenance-commun";
import { listInterventions } from "@/lib/services/compliance/maintenance-lecture";

export { MaintenanceError };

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
  /** Absents : nom et emplacement gardés. */
  name: z.string().trim().min(1, "Nom de l'équipement obligatoire").max(80, "Nom : 80 caractères au plus").optional(),
  location: z
    .string()
    .trim()
    .max(80, "Emplacement : 80 caractères au plus")
    .optional()
    .transform((v) => (v === undefined ? undefined : v || null)),
});

/**
 * Périodicité changée : le contrôle noté au registre avec le dernier passage avait une date calculée avec l'ancienne, elle suit
 * la nouvelle (C06-077). Une date choisie à la main ne correspond pas au calcul : elle est gardée.
 */
async function replanRegister(tx: Tx, ctx: AccessContext, id: string, before: number | null, after: number | null) {
  if (!before || !after || before === after) return [];
  const i = schema.maintenanceInterventions,
    G = schema.registerEntries;
  const rows = await tx
    .select({ id: G.id, performedOn: G.performedOn, nextDueOn: G.nextDueOn })
    .from(G)
    .innerJoin(i, eq(G.sourceRef, sql`'intervention:' || ${i.id}::text`))
    .where(
      and(
        eq(G.organizationId, ctx.organizationId),
        eq(i.equipmentId, id),
        ne(i.kind, "curative"),
        isNull(i.nextDueOn),
        isNull(G.cancelledAt),
      ),
    );
  const moved: { id: string; before: string; after: string }[] = [];
  for (const x of rows) {
    if (!x.nextDueOn || x.nextDueOn !== addMonths(x.performedOn, before)) continue;
    const nextDueOn = addMonths(x.performedOn, after);
    await tx.update(G).set({ nextDueOn }).where(eq(G.id, x.id));
    moved.push({ id: x.id, before: x.nextDueOn, after: nextDueOn });
  }
  return moved;
}

export async function saveEquipmentDetails(
  ctx: AccessContext,
  id: string,
  input: z.input<typeof detailsSchema>,
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "maintenance.manage");
  const before = await loadEquipment(ctx, id, dbx);
  // Retiré par un collègue pendant la saisie : la page cache alors ce formulaire, et le registre ne doit plus bouger (C05-119).
  if (before.archivedAt)
    throw new MaintenanceError("Cet équipement vient d'être retiré du suivi : remettez-le en place pour le modifier.");
  const d = detailsSchema.parse(input);
  // Son nom la fait reconnaître : renommée, le signalement suivant en créait une seconde (C06-296).
  if (isPremises(before) && d.name !== undefined && d.name !== before.name)
    throw new MaintenanceError("La ligne des locaux garde son nom : c'est elle qui reçoit les pannes sans équipement.");
  if (d.installedOn && d.warrantyUntil && d.warrantyUntil < d.installedOn)
    throw new MaintenanceError("La garantie ne peut pas finir avant la mise en service.");
  // Le premier entretien se compte depuis cette date : « 2062 » pour « 2026 » éteignait ses rappels (C06-344).
  if (d.installedOn && d.installedOn !== before.installedOn && d.installedOn > parisDay(new Date()))
    throw new MaintenanceError("La mise en service ne peut pas être dans le futur : vérifiez l'année.");
  const far = yearTooFar(d.installedOn ?? parisDay(new Date()), d.warrantyUntil, 30);
  if (far && d.warrantyUntil !== before.warrantyUntil) throw new MaintenanceError(far);
  return dbx.transaction(async (tx) => {
    const [row] = await tx.update(schema.equipment).set(d).where(eq(schema.equipment.id, id)).returning();
    const replanned = await replanRegister(tx, ctx, id, before.serviceEveryMonths, row!.serviceEveryMonths);
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "equipment.details",
      entityType: "equipment",
      entityId: id,
      before,
      after: replanned.length ? { ...row, replanned } : row,
    });
    return row!;
  });
}

/**
 * Visite chiffrée dont la facture est déjà comptée (la facture fait foi). Panne : dès qu'elle a sa facture. Entretien : la
 * facture déposée sur l'équipement avec le même numéro, ou le même montant HT de 7 jours avant à 60 jours après. Une facture
 * ne remplace qu'une visite, la plus proche : deux passages au même prix restent deux dépenses (C06-095).
 */
export const billedVisit = (iv: SQL) => sql`(
  (${iv}.issue_id IS NOT NULL AND EXISTS (
    SELECT 1 FROM maintenance_invoices mi WHERE mi.issue_id = ${iv}.issue_id AND mi.cancelled_at IS NULL))
  OR (${iv}.issue_id IS NULL AND EXISTS (
    SELECT 1 FROM maintenance_invoices mi
    WHERE mi.equipment_id = ${iv}.equipment_id AND mi.issue_id IS NULL AND mi.cancelled_at IS NULL
      AND ${iv}.id = (
        SELECT v.id FROM maintenance_interventions v
        WHERE v.equipment_id = mi.equipment_id AND v.issue_id IS NULL AND v.cancelled_at IS NULL AND v.cost_ht IS NOT NULL
          AND (lower(trim(v.invoice_ref)) = lower(trim(mi.invoice_number))
            OR (v.cost_ht = mi.amount_ht AND mi.invoice_date BETWEEN v.performed_on - 7 AND v.performed_on + 60))
        ORDER BY (lower(trim(v.invoice_ref)) = lower(trim(mi.invoice_number))) IS TRUE DESC,
          abs(mi.invoice_date - v.performed_on), v.created_at
        LIMIT 1)))
)`;

/** Registre : équipements avec pannes ouvertes, dernière intervention et prochaine échéance d'entretien. */
export async function equipmentRegister(
  ctx: AccessContext,
  establishmentId: string,
  now: Date = new Date(),
  dbx: DB = defaultDb,
  /** Équipement retiré à montrer quand même (sa fiche). */
  retiredId: string | null = null,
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
        retiredId ? eq(schema.equipment.id, retiredId) : isNull(schema.equipment.archivedAt),
      ),
    )
    .orderBy(asc(schema.equipment.position), asc(schema.equipment.name));
  if (!eqs.length) return [];
  const ids = eqs.map((e) => e.id);
  const i = schema.maintenanceInterventions,
    p = schema.maintenanceIssues;
  const from = minusDays(today, 364);
  const [done, open, spent] = await Promise.all([
    dbx
      .select({ equipmentId: i.equipmentId, kind: i.kind, performedOn: i.performedOn, nextDueOn: i.nextDueOn })
      .from(i)
      .where(and(inArray(i.equipmentId, ids), isNull(i.cancelledAt)))
      .orderBy(desc(i.performedOn), desc(i.createdAt)),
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
          AND NOT ${billedVisit(sql`iv`)}
        UNION ALL
        SELECT equipment_id, CASE WHEN amount_ht IS NULL AND amount_ttc = 0 THEN 0 ELSE amount_ht END AS cost, kind = 'reparation' AS repair FROM maintenance_invoices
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
  const D = new Map<string, typeof done>();
  for (const x of done) {
    const l = D.get(x.equipmentId);
    if (l) l.push(x);
    else D.set(x.equipmentId, [x]);
  }
  const O = new Map(open.map((x) => [x.equipmentId, x])),
    S = new Map(spent.map((x) => [x.equipmentId, x]));
  return eqs.map((e) => {
    const passages = D.get(e.id) ?? [];
    const nextDue = nextServiceOn(passages, e);
    return {
      equipment: e,
      lastServiceOn: passages[0]?.performedOn ?? null,
      nextDue,
      due: serviceDue(nextDue, today),
      openIssues: Number(O.get(e.id)?.n ?? 0),
      blockingIssues: Number(O.get(e.id)?.blocking ?? 0),
      underWarranty: !!e.warrantyUntil && e.warrantyUntil >= today,
      ...costSummary(S.get(e.id), e.purchasePriceHt),
    };
  });
}

/**
 * Entretiens dont la date est passée, ou prévue dans les `within` jours (`late` faux) : le plus ancien d'abord. Rappels de
 * l'accueil et de la cloche. L'appelant a vérifié les droits.
 */
export async function servicesToPlan(
  organizationId: string,
  establishmentId: string,
  today: string,
  within: number,
  dbx: DB,
) {
  const horizon = minusDays(today, -within);
  const e = schema.equipment,
    i = schema.maintenanceInterventions;
  const eqs = await dbx
    .select({
      id: e.id,
      name: e.name,
      serviceEveryMonths: e.serviceEveryMonths,
      installedOn: e.installedOn,
    })
    .from(e)
    .where(and(eq(e.organizationId, organizationId), eq(e.establishmentId, establishmentId), isNull(e.archivedAt)));
  if (!eqs.length) return [];
  const done = await dbx
    .select({ equipmentId: i.equipmentId, kind: i.kind, performedOn: i.performedOn, nextDueOn: i.nextDueOn })
    .from(i)
    .where(
      and(
        eq(i.organizationId, organizationId),
        inArray(
          i.equipmentId,
          eqs.map((x) => x.id),
        ),
        isNull(i.cancelledAt),
      ),
    )
    .orderBy(desc(i.performedOn), desc(i.createdAt));
  const byEquipment = new Map<string, typeof done>();
  for (const x of done) byEquipment.set(x.equipmentId, [...(byEquipment.get(x.equipmentId) ?? []), x]);
  return eqs
    .flatMap((x) => {
      const dueOn = nextServiceOn(byEquipment.get(x.id) ?? [], x);
      return dueOn && dueOn <= horizon ? [{ id: x.id, name: x.name, dueOn, late: dueOn < today }] : [];
    })
    .sort((a, b) => a.dueOn.localeCompare(b.dueOn));
}

/** Équipements retirés : leur fiche et leur historique restent consultables, le plus récent d'abord (C06-079). */
export async function retiredEquipment(ctx: AccessContext, establishmentId: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "maintenance.view");
  await requireEstablishment(ctx, establishmentId, dbx);
  const e = schema.equipment;
  return dbx
    .select({ id: e.id, name: e.name, archivedAt: e.archivedAt })
    .from(e)
    .where(
      and(eq(e.organizationId, ctx.organizationId), eq(e.establishmentId, establishmentId), isNotNull(e.archivedAt)),
    )
    .orderBy(desc(e.archivedAt))
    .limit(100);
}

/** Fiche d'un équipement, retiré compris : son état dans le registre et toutes ses interventions, annulées comprises. */
export async function equipmentSheet(ctx: AccessContext, id: string, now: Date = new Date(), dbx: DB = defaultDb) {
  assertPermission(ctx, "maintenance.view");
  const e = await loadEquipment(ctx, id, dbx);
  const [register, interventions] = await Promise.all([
    equipmentRegister(ctx, e.establishmentId, now, dbx, e.id),
    listInterventions(ctx, e.establishmentId, { equipmentId: e.id }, dbx),
  ]);
  const row = register.find((r) => r.equipment.id === e.id);
  if (!row) throw new MaintenanceError("Équipement introuvable.", { code: "introuvable" });
  return { ...row, interventions };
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
