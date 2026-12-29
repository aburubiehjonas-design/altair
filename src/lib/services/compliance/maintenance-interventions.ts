/** Interventions et entretiens : enregistrement et annulation. */
import { and, eq, isNull, or, sql } from "drizzle-orm";
import { z } from "zod";
import { type DB, db as defaultDb, schema } from "@/lib/db/pool";
import { type AccessContext, assertPermission } from "@/lib/auth/permissions";
import { HaccpError as MaintenanceError } from "@/lib/haccp/errors";
import { INTERVENTION_KINDS, type InterventionKind, addMonths } from "@/lib/ops/rules";
import { writeAudit } from "@/lib/services/core/audit";
import { dejaSaisi } from "@/lib/services/core/double-geste";
import { requireEstablishment } from "@/lib/services/core/scope";
import { yearTooFar } from "@/lib/format/echeance-loin";
import { isCalendarDay } from "@/lib/format/date-heure";
import { motifSaisi } from "@/lib/format/motif";
import { isNamedTopic } from "@/lib/admin/registers";
import { isSafetyTopic } from "@/lib/admin/safety";
import { addRegisterEntry } from "./registers";
import { registreTenu, uncompleteReport } from "./registers-corrections";
import {
  isUuid,
  optText,
  cost,
  optDate,
  loadEquipment,
  parisDay,
  type Tx,
} from "@/lib/services/compliance/maintenance-commun";
import { getIssue } from "@/lib/services/compliance/maintenance-lecture";
import { markRepaired, reopenIfRepairedBy } from "@/lib/services/compliance/maintenance-etat";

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
  /** Contrôle du registre de sécurité à noter en même temps (nettoyage de la hotte, extincteurs…) ; vide : aucun. */
  registerTopic: optText(40).refine((v) => v === null || (isSafetyTopic(v) && !isNamedTopic(v)), "Contrôle inconnu"),
});

export async function recordIntervention(
  ctx: AccessContext,
  input: z.input<typeof interventionSchema>,
  now: Date = new Date(),
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "maintenance.manage");
  const d = interventionSchema.parse(input);
  if (d.registerTopic) assertPermission(ctx, "compliance.manage");
  const e = await loadEquipment(ctx, d.equipmentId, dbx);
  const today = parisDay(now);
  if (d.performedOn > today) throw new MaintenanceError("L'intervention ne peut pas être datée dans le futur.");
  if (d.nextDueOn && d.nextDueOn <= d.performedOn)
    throw new MaintenanceError("La prochaine échéance doit être après l'intervention.");
  const far = yearTooFar(d.performedOn, d.nextDueOn);
  if (far) throw new MaintenanceError(far);
  // La date calculée n'est pas écrite sur l'intervention, qui ne se modifie plus : elle suit la périodicité de la fiche.
  const nextDueOn =
    d.nextDueOn ??
    (e.serviceEveryMonths && d.kind !== "curative" ? addMonths(d.performedOn, e.serviceEveryMonths) : null);
  const issue = d.issueId ? await getIssue(ctx, d.issueId, dbx) : null;
  if (issue) {
    if (issue.equipmentId !== e.id) throw new MaintenanceError("Cette panne concerne un autre équipement.");
  }
  return dbx.transaction(async (tx) => {
    const saisie = {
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
      nextDueOn: d.nextDueOn,
      recordedBy: ctx.userId,
      cancelledAt: null,
    };
    const deja = await dejaSaisi(tx, schema.maintenanceInterventions, `intervention:${e.id}`, saisie);
    const [row] = deja ? [deja] : await tx.insert(schema.maintenanceInterventions).values(saisie).returning();
    if (!deja)
      await writeAudit(tx, {
        organizationId: ctx.organizationId,
        userId: ctx.userId,
        action: "maintenance_intervention.create",
        entityType: "maintenance_intervention",
        entityId: row!.id,
        after: row,
      });
    // Renvoyée en cochant « panne réparée » ou un contrôle (C12-034) : la visite existe, ce qui manque est ajouté.
    if (issue && d.resolveIssue) await markRepaired(tx, ctx, issue, d.description, row!);
    else if (issue) await takeCharge(tx, ctx, issue.id, row!.id);
    const observations = `${e.name} : ${d.description}`.slice(0, 2000);
    if (d.registerTopic && !(deja && (await auRegistre(tx, ctx, row!, d.registerTopic, observations))))
      await addRegisterEntry(
        ctx,
        {
          establishmentId: e.establishmentId,
          kind: "controle",
          topic: d.registerTopic,
          organism: d.provider,
          performedOn: d.performedOn,
          nextDueOn,
          observations,
        },
        today,
        tx,
        interventionRef(row!.id),
      );
    // Date annoncée à la personne, calculée ou choisie.
    return { ...row!, nextDueOn };
  });
}

/** Lien entre une ligne du registre de sécurité et l'intervention qui l'a écrite. */
export const interventionRef = (id: string) => `intervention:${id}`;

/** Contrôle déjà noté pour cette visite : sa propre ligne, ou celle du rapport qu'elle a complétée. */
async function auRegistre(
  tx: Tx,
  ctx: AccessContext,
  visite: { id: string; establishmentId: string; performedOn: string },
  topic: string,
  observations: string,
) {
  const r = schema.registerEntries;
  const [ligne] = await tx
    .select({ id: r.id })
    .from(r)
    .where(
      and(
        eq(r.organizationId, ctx.organizationId),
        isNull(r.cancelledAt),
        or(
          eq(r.sourceRef, interventionRef(visite.id)),
          and(
            eq(r.establishmentId, visite.establishmentId),
            eq(r.topic, topic),
            eq(r.performedOn, visite.performedOn),
            sql`position(${observations} in coalesce(${r.observations}, '')) > 0`,
          ),
        ),
      ),
    )
    .limit(1);
  return !!ligne;
}

/** Le réparateur est passé sans finir (pièce à commander) : la panne n'est plus « à prendre en charge » (C06-056). */
async function takeCharge(tx: Tx, ctx: AccessContext, issueId: string, interventionId: string) {
  const p = schema.maintenanceIssues;
  const [row] = await tx
    .update(p)
    .set({ status: "en_cours" })
    .where(and(eq(p.id, issueId), eq(p.status, "ouvert")))
    .returning({ id: p.id });
  if (!row) return;
  await writeAudit(tx, {
    organizationId: ctx.organizationId,
    userId: ctx.userId,
    action: "maintenance_issue.status",
    entityType: "maintenance_issue",
    entityId: issueId,
    before: { status: "ouvert" },
    after: { status: "en_cours", visitId: interventionId },
  });
}

/** Intervention saisie par erreur : elle reste visible avec le motif, mais ne compte plus (coût, prochain entretien). */
export async function cancelIntervention(ctx: AccessContext, id: string, reason: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "maintenance.manage");
  const why = motifSaisi(reason).slice(0, 300);
  if (why.length < 3) throw new MaintenanceError("Indiquez pourquoi l'intervention est annulée.");
  if (!isUuid(id)) throw new MaintenanceError("Intervention introuvable.", { code: "introuvable" });
  const i = schema.maintenanceInterventions;
  const [r] = await dbx
    .select({ id: i.id, createdAt: i.createdAt, establishmentId: i.establishmentId, issueId: i.issueId })
    .from(i)
    .where(and(eq(i.id, id), eq(i.organizationId, ctx.organizationId)));
  if (!r) throw new MaintenanceError("Intervention introuvable.", { code: "introuvable" });
  await requireEstablishment(ctx, r.establishmentId, dbx);
  return dbx.transaction(async (tx) => {
    const [row] = await tx
      .update(i)
      .set({ cancelledAt: new Date(), cancelledBy: ctx.userId, cancelReason: why })
      .where(and(eq(i.id, id), isNull(i.cancelledAt)))
      .returning({ id: i.id });
    if (!row) throw new MaintenanceError("Cette intervention est déjà annulée.");
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "maintenance_intervention.cancel",
      entityType: "maintenance_intervention",
      entityId: id,
      after: { reason: why },
    });
    // La panne, puis le registre : même ordre que l'enregistrement d'une intervention (C12-365).
    const reopened = r.issueId ? await reopenIfRepairedBy(tx, ctx, r, r.issueId, why) : false;
    await registreTenu(tx, r.establishmentId);
    const G = schema.registerEntries;
    const lines = await tx
      .update(G)
      .set({ cancelledAt: new Date(), cancelledBy: ctx.userId, cancelReason: `Intervention annulée : ${why}` })
      .where(and(eq(G.organizationId, ctx.organizationId), eq(G.sourceRef, interventionRef(id)), isNull(G.cancelledAt)))
      .returning({ id: G.id });
    for (const x of lines)
      await writeAudit(tx, {
        organizationId: ctx.organizationId,
        userId: ctx.userId,
        action: "register.cancel",
        entityType: "register_entry",
        entityId: x.id,
        before: { cancelledAt: null },
        after: { reason: why, interventionId: id },
      });
    await uncompleteReport(ctx, r.establishmentId, interventionRef(id), tx);
    return { reopened };
  });
}
