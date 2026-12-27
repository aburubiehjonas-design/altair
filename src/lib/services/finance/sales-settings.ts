/**
 * Réglages du reporting des ventes (v0.83, ADR-087) : familles de reporting (niveau organisation), correspondances
 * catégorie/produit → famille, horaires de service par établissement. Appliqués À LA LECTURE (FIN-SALES-003) : changer
 * une règle requalifie aussi le passé, ce qui est tracé au journal d'audit. Aucun montant n'est créé ni modifié ici.
 *
 * Droits : lecture « sales.view », écriture « sales.import ». Les familles valent pour toute l'organisation : leur
 * écriture est réservée aux membres sans restriction d'établissement.
 */
import { and, asc, eq, gte, inArray, isNull, sql } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { PermissionDeniedError, assertPermission, type AccessContext } from "@/lib/auth/permissions";
import { addDays, isClock, normalizeLabelKey, periodsOverlap } from "@/lib/finance";
import { writeAudit } from "@/lib/services/core/audit";
import { isUuid, requireEstablishment } from "@/lib/services/core/scope";
import { DomainError } from "@/lib/errors";
import { recommenceSiDoublon } from "@/lib/db/deux-personnes";

export class SalesSettingsError extends DomainError {}

export const SUGGESTED_FAMILIES = [
  "Cuisine",
  "Boissons sans alcool",
  "Boissons alcoolisées",
  "Desserts",
  "Autres",
] as const;

function assertOrgWide(ctx: AccessContext) {
  assertPermission(ctx, "sales.import");
  if (ctx.establishmentIds !== null) throw new PermissionDeniedError("establishment");
}

const cleanName = (raw: string, max: number, what: string) => {
  const v = raw.trim().replace(/\s+/g, " ");
  if (!v) throw new SalesSettingsError(`Indiquez le nom ${what}.`);
  if (v.length > max) throw new SalesSettingsError(`Nom ${what} trop long (${max} caractères max.).`);
  return v;
};

// ——— Familles ———

export async function listFamilies(ctx: AccessContext, opts: { includeArchived?: boolean } = {}, dbx: DB = defaultDb) {
  assertPermission(ctx, "sales.view");
  const F = schema.salesFamilies,
    R = schema.salesFamilyRules;
  const families = await dbx
    .select()
    .from(F)
    .where(and(eq(F.organizationId, ctx.organizationId), ...(opts.includeArchived ? [] : [isNull(F.archivedAt)])))
    .orderBy(asc(F.sortOrder), asc(F.name));
  const rules = await dbx
    .select()
    .from(R)
    .where(eq(R.organizationId, ctx.organizationId))
    .orderBy(asc(R.matchKind), asc(R.matchLabel));
  return { families, rules };
}

/** Règles actives (familles non archivées) au format attendu par computeSalesMetrics. */
export async function familyRulesForMetrics(ctx: AccessContext, dbx: DB = defaultDb) {
  const { families, rules } = await listFamilies(ctx, {}, dbx);
  const name = new Map(families.map((f) => [f.id, f.name]));
  return {
    configured: families.length > 0,
    rules: rules
      .filter((r) => name.has(r.familyId))
      .map((r) => ({
        kind: r.matchKind as "category" | "product",
        key: r.matchKey,
        familyName: name.get(r.familyId)!,
      })),
  };
}

export async function saveFamily(
  ctx: AccessContext,
  input: { id?: string; name: string; sortOrder?: number },
  dbx: DB = defaultDb,
) {
  assertOrgWide(ctx);
  if (input.id && !isUuid(input.id)) throw new SalesSettingsError("Famille introuvable.", { code: "introuvable" });
  const name = cleanName(input.name, 60, "de la famille");
  const F = schema.salesFamilies;
  const renaming = !!input.id;
  const [clash] = await dbx
    .select({ id: F.id, archivedAt: F.archivedAt })
    .from(F)
    .where(and(eq(F.organizationId, ctx.organizationId), sql`lower(${F.name}) = lower(${name})`));
  // Revue v0.83 : recréer une famille archivée la restaure (avec ses anciennes correspondances) au lieu d'un refus
  // « existe déjà » pour une famille invisible à l'écran.
  if (clash && clash.archivedAt && !input.id) input = { ...input, id: clash.id };
  else if (clash && clash.id !== input.id)
    throw new SalesSettingsError(`La famille « ${name} » existe déjà${clash.archivedAt ? " (archivée)" : ""}.`);
  const asked = Number.isInteger(input.sortOrder) ? input.sortOrder! : null;
  return dbx.transaction(async (tx) => {
    if (input.id) {
      const [before] = await tx
        .select()
        .from(F)
        .where(and(eq(F.id, input.id), eq(F.organizationId, ctx.organizationId)))
        .for("update");
      if (!before) throw new SalesSettingsError("Famille introuvable.", { code: "introuvable" });
      // C07-074 : renommer depuis une page restée ouverte remettait la famille en service et reclassait les ventes passées.
      if (renaming && before.archivedAt)
        throw new SalesSettingsError(
          `La famille « ${before.name} » vient d'être archivée. Pour la remettre en service, ajoutez-la de nouveau.`,
        );
      const sortOrder = asked ?? before.sortOrder;
      await tx
        .update(F)
        .set({ name, sortOrder, archivedAt: null })
        .where(and(eq(F.id, before.id), eq(F.organizationId, ctx.organizationId)));
      await writeAudit(tx, {
        organizationId: ctx.organizationId,
        userId: ctx.userId,
        action: "sales.family.save",
        entityType: "sales_family",
        entityId: before.id,
        before: { name: before.name, sortOrder: before.sortOrder, archivedAt: before.archivedAt },
        after: { name, sortOrder, archivedAt: null },
      });
      return before.id;
    }
    // Une nouvelle famille se range après les autres, pas en tête (C07-075).
    const [last] = await tx
      .select({ n: sql<number>`coalesce(max(${F.sortOrder}), 0)::int` })
      .from(F)
      .where(and(eq(F.organizationId, ctx.organizationId), isNull(F.archivedAt)));
    const sortOrder = asked ?? (last?.n ?? 0) + 10;
    const [row] = await tx
      .insert(F)
      .values({ organizationId: ctx.organizationId, name, sortOrder, createdBy: ctx.userId })
      .onConflictDoNothing()
      .returning({ id: F.id });
    if (!row) throw new SalesSettingsError(`La famille « ${name} » existe déjà.`);
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "sales.family.save",
      entityType: "sales_family",
      entityId: row!.id,
      after: { name, sortOrder },
    });
    return row!.id;
  });
}

/** Crée les familles proposées absentes (au clic seulement) : aucune règle, aucun montant. */
export async function createSuggestedFamilies(ctx: AccessContext, dbx: DB = defaultDb) {
  assertOrgWide(ctx);
  // Une famille archivée est restaurée (saveFamily) : sinon le bouton répondait « 0 famille créée ».
  const { families } = await listFamilies(ctx, {}, dbx);
  const have = new Set(families.map((f) => f.name.toLowerCase()));
  let created = 0;
  for (const [i, name] of SUGGESTED_FAMILIES.entries()) {
    if (have.has(name.toLowerCase())) continue;
    await saveFamily(ctx, { name, sortOrder: (i + 1) * 10 }, dbx);
    created++;
  }
  return created;
}

export async function archiveFamily(ctx: AccessContext, id: string, now: Date = new Date(), dbx: DB = defaultDb) {
  assertOrgWide(ctx);
  if (!isUuid(id)) throw new SalesSettingsError("Famille introuvable.", { code: "introuvable" });
  const F = schema.salesFamilies;
  const [f] = await dbx
    .select()
    .from(F)
    .where(and(eq(F.id, id), eq(F.organizationId, ctx.organizationId)));
  if (!f) throw new SalesSettingsError("Famille introuvable.", { code: "introuvable" });
  await dbx.transaction(async (tx) => {
    await tx
      .update(F)
      .set({ archivedAt: now })
      .where(and(eq(F.id, f.id), eq(F.organizationId, ctx.organizationId)));
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "sales.family.archive",
      entityType: "sales_family",
      entityId: f.id,
      before: { name: f.name },
      after: { archivedAt: now.toISOString() },
    });
  });
}

export const setFamilyRule = recommenceSiDoublon(setFamilyRuleUneFois);
async function setFamilyRuleUneFois(
  ctx: AccessContext,
  input: { kind: "category" | "product"; label: string; familyId: string },
  dbx: DB = defaultDb,
) {
  assertOrgWide(ctx);
  if (input.kind !== "category" && input.kind !== "product")
    throw new SalesSettingsError("Type de correspondance inconnu.");
  const label = cleanName(input.label, 120, input.kind === "category" ? "de la catégorie" : "du produit");
  const key = normalizeLabelKey(label);
  const F = schema.salesFamilies,
    R = schema.salesFamilyRules;
  const [fam] = await dbx
    .select()
    .from(F)
    .where(and(eq(F.id, input.familyId), eq(F.organizationId, ctx.organizationId), isNull(F.archivedAt)));
  if (!fam) throw new SalesSettingsError("Famille introuvable ou archivée.", { code: "introuvable" });
  return dbx.transaction(async (tx) => {
    const [before] = await tx
      .select()
      .from(R)
      .where(and(eq(R.organizationId, ctx.organizationId), eq(R.matchKind, input.kind), eq(R.matchKey, key)));
    let id: string;
    if (before) {
      await tx
        .update(R)
        .set({ familyId: fam.id, matchLabel: label })
        .where(and(eq(R.id, before.id), eq(R.organizationId, ctx.organizationId)));
      id = before.id;
    } else {
      const [row] = await tx
        .insert(R)
        .values({
          organizationId: ctx.organizationId,
          familyId: fam.id,
          matchKind: input.kind,
          matchKey: key,
          matchLabel: label,
          createdBy: ctx.userId,
        })
        .returning({ id: R.id });
      id = row!.id;
    }
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "sales.family_rule.set",
      entityType: "sales_family_rule",
      entityId: id,
      before: before ? { familyId: before.familyId, label: before.matchLabel } : null,
      after: { kind: input.kind, label, key, familyId: fam.id, family: fam.name },
    });
    return id;
  });
}

export async function deleteFamilyRule(ctx: AccessContext, id: string, dbx: DB = defaultDb) {
  assertOrgWide(ctx);
  const R = schema.salesFamilyRules;
  const [r] = await dbx
    .select()
    .from(R)
    .where(and(eq(R.id, id), eq(R.organizationId, ctx.organizationId)));
  if (!r) throw new SalesSettingsError("Correspondance introuvable.", { code: "introuvable" });
  await dbx.transaction(async (tx) => {
    await tx.delete(R).where(and(eq(R.id, r.id), eq(R.organizationId, ctx.organizationId)));
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "sales.family_rule.delete",
      entityType: "sales_family_rule",
      entityId: r.id,
      before: { kind: r.matchKind, label: r.matchLabel, familyId: r.familyId },
    });
  });
}

/** Catégories et produits vus dans les ventes depuis `since` et sans correspondance (pour un mappage rapide). */
export async function listUnmappedLabels(
  ctx: AccessContext,
  establishmentIds: string[],
  since: string,
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "sales.view");
  for (const id of establishmentIds) await requireEstablishment(ctx, id, dbx);
  if (!establishmentIds.length) return { categories: [] as string[], products: [] as string[] };
  const S = schema.salesEntries,
    R = schema.salesFamilyRules;
  const where = and(
    eq(S.organizationId, ctx.organizationId),
    inArray(S.establishmentId, establishmentIds),
    gte(S.businessDate, since),
  );
  const [labels, rules] = await Promise.all([
    // Catégories et produits en une seule lecture des ventes (deux avant, C10-056).
    dbx
      .select({
        category: S.category,
        product: S.product,
        isProduct: sql<boolean>`grouping(${S.category}) = 1`,
      })
      .from(S)
      .where(where)
      .groupBy(sql`grouping sets ((${S.category}), (${S.product}))`)
      .orderBy(asc(S.category), asc(S.product)),
    // C19-055 : une correspondance vers une famille archivée ne classe plus rien, le libellé redevient à classer.
    dbx
      .select({ kind: R.matchKind, key: R.matchKey })
      .from(R)
      .innerJoin(schema.salesFamilies, eq(schema.salesFamilies.id, R.familyId))
      .where(and(eq(R.organizationId, ctx.organizationId), isNull(schema.salesFamilies.archivedAt))),
  ]);
  const mapped = new Set(rules.map((r) => `${r.kind}|${r.key}`));
  const pick = (kind: string, vals: { v: string | null }[]) => {
    const out = new Map<string, string>();
    for (const { v } of vals) {
      if (!v?.trim()) continue;
      const k = normalizeLabelKey(v);
      if (!mapped.has(`${kind}|${k}`) && !out.has(k)) out.set(k, v.trim());
    }
    return [...out.values()].sort((a, b) => a.localeCompare(b, "fr"));
  };
  return {
    categories: pick(
      "category",
      labels.filter((l) => !l.isProduct).map((l) => ({ v: l.category })),
    ),
    products: pick(
      "product",
      labels.filter((l) => l.isProduct).map((l) => ({ v: l.product })),
    ),
  };
}

export const since90Days = (today: string) => addDays(today, -90);

// ——— Horaires de service ———

export async function listServicePeriods(ctx: AccessContext, establishmentIds: string[], dbx: DB = defaultDb) {
  assertPermission(ctx, "sales.view");
  for (const id of establishmentIds) await requireEstablishment(ctx, id, dbx);
  if (!establishmentIds.length) return [];
  const P = schema.salesServicePeriods;
  return dbx
    .select()
    .from(P)
    .where(and(eq(P.organizationId, ctx.organizationId), inArray(P.establishmentId, establishmentIds)))
    .orderBy(asc(P.establishmentId), asc(P.sortOrder), asc(P.startTime));
}

export const saveServicePeriod = recommenceSiDoublon(saveServicePeriodUneFois);
async function saveServicePeriodUneFois(
  ctx: AccessContext,
  establishmentId: string,
  input: { id?: string; name: string; start: string; end: string },
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "sales.import");
  await requireEstablishment(ctx, establishmentId, dbx);
  const name = cleanName(input.name, 40, "du service");
  const start = input.start.trim().slice(0, 5),
    end = input.end.trim().slice(0, 5);
  if (!isClock(start) || !isClock(end)) throw new SalesSettingsError("Heures attendues au format HH:MM (ex. 11:30).");
  if (start === end) throw new SalesSettingsError("Le début et la fin du service doivent être différents.");
  if (input.id && !isUuid(input.id)) throw new SalesSettingsError("Service introuvable.", { code: "introuvable" });
  const P = schema.salesServicePeriods;
  return dbx.transaction(async (tx) => {
    // Deux personnes au même instant (C07-047) : l'une après l'autre, sinon deux services se chevauchent.
    await tx
      .select({ id: schema.establishments.id })
      .from(schema.establishments)
      .where(
        and(
          eq(schema.establishments.id, establishmentId),
          eq(schema.establishments.organizationId, ctx.organizationId),
        ),
      )
      .for("no key update");
    const others = (
      await tx
        .select()
        .from(P)
        .where(and(eq(P.organizationId, ctx.organizationId), eq(P.establishmentId, establishmentId)))
    ).filter((p) => p.id !== input.id);
    const clash = others.find((p) => p.name.toLowerCase() === name.toLowerCase());
    if (clash) throw new SalesSettingsError(`Le service « ${name} » existe déjà pour cet établissement.`);
    const overlap = others.find((p) => periodsOverlap({ start, end }, { start: p.startTime, end: p.endTime }));
    if (overlap)
      throw new SalesSettingsError(`Chevauchement avec « ${overlap.name} » (${overlap.startTime}–${overlap.endTime}).`);
    if (input.id) {
      const [before] = await tx
        .select()
        .from(P)
        .where(
          and(eq(P.id, input.id), eq(P.organizationId, ctx.organizationId), eq(P.establishmentId, establishmentId)),
        );
      if (!before) throw new SalesSettingsError("Service introuvable.", { code: "introuvable" });
      await tx
        .update(P)
        .set({ name, startTime: start, endTime: end })
        .where(and(eq(P.id, before.id), eq(P.organizationId, ctx.organizationId)));
      await writeAudit(tx, {
        organizationId: ctx.organizationId,
        userId: ctx.userId,
        action: "sales.service_period.save",
        entityType: "sales_service_period",
        entityId: before.id,
        before: { name: before.name, start: before.startTime, end: before.endTime },
        after: { establishmentId, name, start, end },
      });
      return before.id;
    }
    const [row] = await tx
      .insert(P)
      .values({
        organizationId: ctx.organizationId,
        establishmentId,
        name,
        startTime: start,
        endTime: end,
        sortOrder: others.length * 10 + 10,
        createdBy: ctx.userId,
      })
      .returning({ id: P.id });
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "sales.service_period.save",
      entityType: "sales_service_period",
      entityId: row!.id,
      after: { establishmentId, name, start, end },
    });
    return row!.id;
  });
}

export async function deleteServicePeriod(
  ctx: AccessContext,
  establishmentId: string,
  id: string,
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "sales.import");
  await requireEstablishment(ctx, establishmentId, dbx);
  if (!isUuid(id)) throw new SalesSettingsError("Service introuvable.", { code: "introuvable" });
  const P = schema.salesServicePeriods;
  const [p] = await dbx
    .select()
    .from(P)
    .where(and(eq(P.id, id), eq(P.organizationId, ctx.organizationId), eq(P.establishmentId, establishmentId)));
  if (!p) throw new SalesSettingsError("Service introuvable.", { code: "introuvable" });
  await dbx.transaction(async (tx) => {
    await tx.delete(P).where(and(eq(P.id, p.id), eq(P.organizationId, ctx.organizationId)));
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "sales.service_period.delete",
      entityType: "sales_service_period",
      entityId: p.id,
      before: { establishmentId, name: p.name, start: p.startTime, end: p.endTime },
    });
  });
}

/** Horaires au format attendu par computeSalesMetrics. */
export async function servicePeriodsForMetrics(ctx: AccessContext, establishmentIds: string[], dbx: DB = defaultDb) {
  const rows = await listServicePeriods(ctx, establishmentIds, dbx);
  const out = new Map<string, { name: string; start: string; end: string }[]>();
  for (const r of rows)
    out.set(r.establishmentId, [
      ...(out.get(r.establishmentId) ?? []),
      { name: r.name, start: r.startTime, end: r.endTime },
    ]);
  return out;
}
