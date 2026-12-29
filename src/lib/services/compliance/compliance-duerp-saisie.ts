import { and, eq, sql, isNull, ne, isNotNull, desc } from "drizzle-orm";
import { type DB, db as defaultDb } from "@/lib/db/pool";
import { type AccessContext, assertPermission, PermissionDeniedError } from "@/lib/auth/permissions";
import { ComplianceError } from "@/lib/services/compliance/compliance";
import { dejaSaisi } from "@/lib/services/core/double-geste";
import { requireEstablishment } from "@/lib/services/core/scope";
import {
  type UnitInput,
  unitSchema,
  loadUnit,
  unchanged,
  U,
  audit,
  isUuid,
  uniqueName,
  R,
  type RiskInput,
  riskSchema,
  loadRisk,
} from "@/lib/services/compliance/compliance-duerp-commun";

export async function saveDuerpUnit(
  ctx: AccessContext,
  input: UnitInput & { establishmentId: string; id?: string | null },
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "compliance.manage");
  const v = unitSchema.parse(input);
  try {
    return await dbx.transaction(async (tx) => {
      if (input.id) {
        const before = await loadUnit(ctx, input.id, tx);
        if (unchanged(before, v)) return before;
        const [row] = await tx
          .update(U)
          .set({ ...v, updatedAt: new Date() })
          .where(and(eq(U.id, before.id), eq(U.organizationId, ctx.organizationId)))
          .returning();
        await audit(
          tx,
          ctx,
          "duerp.unit_update",
          "duerp_unit",
          before.id,
          { name: before.name, description: before.description, headcount: before.headcount },
          v,
        );
        return row!;
      }
      if (!isUuid(input.establishmentId)) throw new PermissionDeniedError("establishment");
      const est = await requireEstablishment(ctx, input.establishmentId, tx);
      const [{ max }] = (await tx
        .select({ max: sql<number>`coalesce(max(${U.position}), -1)::int` })
        .from(U)
        .where(and(eq(U.organizationId, ctx.organizationId), eq(U.establishmentId, est.id)))) as [{ max: number }];
      const [row] = await tx
        .insert(U)
        .values({ organizationId: ctx.organizationId, establishmentId: est.id, ...v, position: Number(max) + 1 })
        .returning();
      await audit(tx, ctx, "duerp.unit_create", "duerp_unit", row!.id, null, v);
      return row!;
    });
  } catch (e) {
    if (uniqueName(e)) throw new ComplianceError("Une unité de travail porte déjà ce nom.");
    throw e;
  }
}

/** Suppression d'une unité (archivage, avec ses risques) : les versions publiées gardent leur contenu. */
export async function archiveDuerpUnit(ctx: AccessContext, id: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "compliance.manage");
  return dbx.transaction(async (tx) => {
    const u = await loadUnit(ctx, id, tx);
    const now = new Date();
    await tx
      .update(R)
      .set({ archivedAt: now, updatedAt: now })
      .where(and(eq(R.unitId, u.id), eq(R.organizationId, ctx.organizationId), isNull(R.archivedAt)));
    await tx
      .update(U)
      .set({ archivedAt: now, updatedAt: now })
      .where(and(eq(U.id, u.id), eq(U.organizationId, ctx.organizationId)));
    await audit(tx, ctx, "duerp.unit_archive", "duerp_unit", u.id, { name: u.name }, null);
  });
}

export async function saveDuerpRisk(
  ctx: AccessContext,
  input: RiskInput & { unitId: string; id?: string | null },
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "compliance.manage");
  const v = riskSchema.parse(input);
  return dbx.transaction(async (tx) => {
    if (input.id) {
      const before = await loadRisk(ctx, input.id, tx);
      if (unchanged(before, v)) return { ...before, reopened: false };
      // Une autre action, avec une autre échéance, écrite à la place d'une action faite : l'état « Faite » restait et la
      // nouvelle n'était ni suivie ni rappelée (C06-101). Corriger seulement le texte ou la date ne rouvre rien.
      const reopened =
        before.actionStatus === "faite" &&
        v.actionStatus === "faite" &&
        !!v.actionDue &&
        v.actionDue !== before.actionDue &&
        v.plannedAction !== before.plannedAction;
      // Un texte de mesures écrit en même temps par la personne l'emporte.
      const existingMeasures =
        v.actionStatus === "faite" && before.actionStatus !== "faite" && v.existingMeasures === before.existingMeasures
          ? withDoneAction(v.existingMeasures, v.plannedAction!)
          : before.actionStatus === "faite" &&
              v.actionStatus !== "faite" &&
              v.plannedAction === before.plannedAction &&
              v.actionDue === before.actionDue &&
              v.existingMeasures === before.existingMeasures
            ? withoutDoneAction(v.existingMeasures, v.plannedAction)
            : v.existingMeasures;
      const [row] = await tx
        .update(R)
        .set({ ...v, existingMeasures, actionStatus: reopened ? "a_faire" : v.actionStatus, updatedAt: new Date() })
        .where(and(eq(R.id, before.id), eq(R.organizationId, ctx.organizationId)))
        .returning();
      const pick = (r: typeof before) => ({
        hazard: r.hazard,
        situation: r.situation,
        existingMeasures: r.existingMeasures,
        gravity: r.gravity,
        probability: r.probability,
        plannedAction: r.plannedAction,
        actionOwner: r.actionOwner,
        actionDue: r.actionDue,
        actionStatus: r.actionStatus,
      });
      await audit(tx, ctx, "duerp.risk_update", "duerp_risk", before.id, pick(before), pick(row!));
      return { ...row!, reopened };
    }
    const u = await loadUnit(ctx, input.unitId, tx);
    const saisie = { organizationId: ctx.organizationId, establishmentId: u.establishmentId, unitId: u.id, ...v };
    const deja = await dejaSaisi(tx, R, `risque:${u.id}`, { ...saisie, archivedAt: null });
    if (deja) return { ...deja, reopened: false };
    const [row] = await tx.insert(R).values(saisie).returning();
    await audit(tx, ctx, "duerp.risk_create", "duerp_risk", row!.id, null, v);
    return { ...row!, reopened: false };
  });
}

/**
 * Une action faite devient une mesure existante : la version publiée ensuite disait encore « Mesures existantes : à
 * compléter » (C06-192). Trop long pour le champ, ou déjà écrit : le texte ne change pas.
 */
export function withDoneAction(measures: string | null, action: string): string | null {
  if (!measures) return action;
  if (measures.toLowerCase().includes(action.toLowerCase())) return measures;
  const next = `${measures.replace(/[.;\s]+$/, "")}. ${action}`;
  return next.length <= 1000 ? next : measures;
}

/**
 * L'inverse, pour une action marquée faite par erreur : la même action, à la même date, redevient à faire. Sa phrase restait
 * dans les mesures existantes, et la version publiée ensuite annonçait une protection qui n'existe pas (C06-263).
 */
export function withoutDoneAction(measures: string | null, action: string | null): string | null {
  if (!measures || !action) return measures;
  if (measures === action) return null;
  return measures.endsWith(`. ${action}`) ? measures.slice(0, -action.length - 1) : measures;
}

/** Action de prévention terminée, en un geste depuis la liste des actions. La cotation reste à revoir par la personne. */
export async function completeDuerpAction(ctx: AccessContext, id: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "compliance.manage");
  return dbx.transaction(async (tx) => {
    const r = await loadRisk(ctx, id, tx);
    if (!r.plannedAction) throw new ComplianceError("Ce risque n'a pas d'action prévue.");
    const existingMeasures = withDoneAction(r.existingMeasures, r.plannedAction);
    const [row] = await tx
      .update(R)
      .set({ actionStatus: "faite", existingMeasures, updatedAt: new Date() })
      .where(and(eq(R.id, r.id), eq(R.organizationId, ctx.organizationId), ne(R.actionStatus, "faite")))
      .returning({ id: R.id });
    // Déjà terminée (double appui, deux personnes) : rien à refaire ni à journaliser.
    if (row)
      await audit(
        tx,
        ctx,
        "duerp.risk_update",
        "duerp_risk",
        r.id,
        { actionStatus: r.actionStatus, existingMeasures: r.existingMeasures },
        { actionStatus: "faite", existingMeasures },
      );
  });
}

export async function archiveDuerpRisk(ctx: AccessContext, id: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "compliance.manage");
  return dbx.transaction(async (tx) => {
    const r = await loadRisk(ctx, id, tx);
    await tx
      .update(R)
      .set({ archivedAt: new Date(), updatedAt: new Date() })
      .where(and(eq(R.id, r.id), eq(R.organizationId, ctx.organizationId)));
    await audit(tx, ctx, "duerp.risk_archive", "duerp_risk", r.id, { hazard: r.hazard, situation: r.situation }, null);
  });
}

/** Retirés du brouillon et encore récupérables : unités, puis risques dont l'unité est toujours là (C06-080). */
export async function removedFromDuerp(ctx: AccessContext, establishmentId: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "compliance.manage");
  const est = await requireEstablishment(ctx, establishmentId, dbx);
  const units = await dbx
    .select({
      id: U.id,
      name: U.name,
      at: U.archivedAt,
      risks: sql<number>`(select count(*)::int from duerp_risks x where x.unit_id = duerp_units.id and x.archived_at = duerp_units.archived_at)`,
    })
    .from(U)
    .where(and(eq(U.organizationId, ctx.organizationId), eq(U.establishmentId, est.id), isNotNull(U.archivedAt)))
    .orderBy(desc(U.archivedAt))
    .limit(20);
  const risks = await dbx
    .select({ id: R.id, situation: R.situation, hazard: R.hazard, unit: U.name, at: R.archivedAt })
    .from(R)
    .innerJoin(U, eq(U.id, R.unitId))
    .where(
      and(
        eq(R.organizationId, ctx.organizationId),
        eq(R.establishmentId, est.id),
        isNotNull(R.archivedAt),
        isNull(U.archivedAt),
      ),
    )
    .orderBy(desc(R.archivedAt))
    .limit(20);
  return { units, risks };
}

/** Remet un risque retiré par erreur, avec son évaluation et son action. */
export async function restoreDuerpRisk(ctx: AccessContext, id: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "compliance.manage");
  if (!isUuid(id)) throw new PermissionDeniedError("establishment");
  return dbx.transaction(async (tx) => {
    const [r] = await tx
      .select({
        establishmentId: R.establishmentId,
        hazard: R.hazard,
        situation: R.situation,
        unitId: R.unitId,
        unitGone: U.archivedAt,
      })
      .from(R)
      .innerJoin(U, eq(U.id, R.unitId))
      .where(and(eq(R.id, id), eq(R.organizationId, ctx.organizationId)))
      .for("no key update", { of: U });
    if (!r) throw new ComplianceError("Risque introuvable.", { code: "introuvable" });
    await requireEstablishment(ctx, r.establishmentId, tx);
    if (r.unitGone) throw new ComplianceError("Remettez d'abord l'unité de travail de ce risque.");
    // Réécrit entre-temps : le remettre le ferait compter et évaluer deux fois (C06-305).
    const [twin] = await tx
      .select({ id: R.id })
      .from(R)
      .where(
        and(
          eq(R.unitId, r.unitId),
          eq(R.organizationId, ctx.organizationId),
          eq(R.hazard, r.hazard),
          eq(R.situation, r.situation),
          isNull(R.archivedAt),
          ne(R.id, id),
        ),
      )
      .limit(1);
    if (twin) throw new ComplianceError("Ce risque est déjà dans ce lieu de travail : complétez celui qui y est.");
    const [row] = await tx
      .update(R)
      .set({ archivedAt: null, updatedAt: new Date() })
      .where(and(eq(R.id, id), eq(R.organizationId, ctx.organizationId), isNotNull(R.archivedAt)))
      .returning({ id: R.id });
    if (row)
      await audit(tx, ctx, "duerp.risk_restore", "duerp_risk", id, null, { hazard: r.hazard, situation: r.situation });
  });
}

/** Remet une unité avec les risques partis en même temps ; un risque retiré avant elle reste retiré. */
export async function restoreDuerpUnit(ctx: AccessContext, id: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "compliance.manage");
  if (!isUuid(id)) throw new PermissionDeniedError("establishment");
  try {
    await dbx.transaction(async (tx) => {
      const [u] = await tx
        .select()
        .from(U)
        .where(and(eq(U.id, id), eq(U.organizationId, ctx.organizationId)))
        .for("no key update");
      if (!u) throw new ComplianceError("Unité de travail introuvable.", { code: "introuvable" });
      await requireEstablishment(ctx, u.establishmentId, tx);
      if (!u.archivedAt) return;
      const back = { archivedAt: null, updatedAt: new Date() };
      const risks = await tx
        .update(R)
        .set(back)
        .where(and(eq(R.unitId, u.id), eq(R.organizationId, ctx.organizationId), eq(R.archivedAt, u.archivedAt)))
        .returning({ id: R.id });
      await tx
        .update(U)
        .set(back)
        .where(and(eq(U.id, u.id), eq(U.organizationId, ctx.organizationId)));
      await audit(tx, ctx, "duerp.unit_restore", "duerp_unit", u.id, null, { name: u.name, risks: risks.length });
    });
  } catch (e) {
    if (uniqueName(e))
      throw new ComplianceError("Une autre unité porte déjà ce nom : renommez-la d'abord, puis remettez celle-ci.");
    throw e;
  }
}
