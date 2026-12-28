/** Équipements de sécurité (extincteurs, alarme, etc.) : ajout, modification, retrait et remise en service. */
import { and, eq, isNull, isNotNull, desc } from "drizzle-orm";
import { z } from "zod";
import { type DB, db as defaultDb } from "@/lib/db/pool";
import { type AccessContext, assertPermission } from "@/lib/auth/permissions";
import { DEVICE_KINDS, type DeviceKind } from "@/lib/admin/safety";
import { isCalendarDay } from "@/lib/format/date-heure";
import { NotFoundError } from "@/lib/errors";
import { writeAudit } from "@/lib/services/core/audit";
import { requireEstablishment } from "@/lib/services/core/scope";
import { todayParis } from "@/lib/web/scope";
import { must, opt, SafetyError, D, nameKey, uuid } from "@/lib/services/administratif/administratif-registre-commun";

/* ───────────── Moyens de secours ───────────── */

const deviceSchema = z.object({
  establishmentId: z.string().uuid("Établissement obligatoire"),
  kind: z.enum(DEVICE_KINDS.map((k) => k.code) as [DeviceKind, ...DeviceKind[]], { message: "Choisissez le type." }),
  location: must(120, "Emplacement"),
  detail: opt(160, "Précision"),
  installedOn: z
    .string()
    .nullish()
    .transform((v) => v || null)
    .refine((v) => v === null || isCalendarDay(v), "Date incomplète : choisissez le jour, le mois et l'année."),
});

function pastDay(installedOn: string | null) {
  if (installedOn && installedOn > todayParis())
    throw new SafetyError("La date d'installation ne peut pas être dans le futur.");
}

export async function addSafetyDevice(ctx: AccessContext, input: z.input<typeof deviceSchema>, dbx: DB = defaultDb) {
  assertPermission(ctx, "compliance.manage");
  const d = deviceSchema.parse(input);
  await requireEstablishment(ctx, d.establishmentId, dbx);
  pastDay(d.installedOn);
  return dbx.transaction(async (tx) => {
    const [row] = await tx
      .insert(D)
      .values({ ...d, organizationId: ctx.organizationId, createdBy: ctx.userId })
      .returning();
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "safety_device.add",
      entityType: "safety_device",
      entityId: row!.id,
      after: d,
    });
    return row!;
  });
}

/** Emplacements écrits un par ligne : les lignes vides et les doublons ne comptent pas. */
export const deviceLocations = (text: string) => [
  ...new Set(
    text
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean),
  ),
];

/** Plusieurs moyens de secours du même type, un par emplacement : tous ajoutés, ou aucun (C06-191). */
export async function addSafetyDevices(
  ctx: AccessContext,
  input: Omit<z.input<typeof deviceSchema>, "location">,
  locations: readonly string[],
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "compliance.manage");
  if (!locations.length) throw new SafetyError("Écrivez au moins un emplacement.");
  if (locations.length > 50) throw new SafetyError("50 emplacements au plus en une fois.");
  return dbx.transaction(async (tx) => {
    const rows = [];
    for (const location of locations)
      rows.push(await addSafetyDevice(ctx, { ...input, location }, tx as unknown as DB));
    return rows;
  });
}

/**
 * Emplacements qui avaient déjà un moyen de secours du même type : la même liste collée deux fois doublait le registre sans
 * un mot (C06-222). Deux extincteurs au même endroit restent permis.
 */
export async function alreadyPlaced(
  ctx: AccessContext,
  written: readonly { id: string; establishmentId: string; kind: string; location: string }[],
  dbx: DB = defaultDb,
): Promise<string[]> {
  assertPermission(ctx, "compliance.manage");
  const [first] = written;
  if (!first) return [];
  await requireEstablishment(ctx, first.establishmentId, dbx);
  const there = await dbx
    .select({ id: D.id, location: D.location })
    .from(D)
    .where(
      and(
        eq(D.organizationId, ctx.organizationId),
        eq(D.establishmentId, first.establishmentId),
        eq(D.kind, first.kind),
        isNull(D.archivedAt),
      ),
    );
  const mine = new Set(written.map((x) => x.id));
  const known = new Set(there.filter((x) => !mine.has(x.id)).map((x) => nameKey(x.location)));
  return written.filter((x) => known.has(nameKey(x.location))).map((x) => x.location);
}

/** Corrige un moyen de secours (emplacement, précision, date) sans le retirer puis le ressaisir. */
export async function updateSafetyDevice(
  ctx: AccessContext,
  id: string,
  input: Omit<z.input<typeof deviceSchema>, "establishmentId">,
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "compliance.manage");
  const before = await loadDevice(ctx, id, dbx);
  const d = deviceSchema.omit({ establishmentId: true }).parse(input);
  pastDay(d.installedOn);
  await dbx.transaction(async (tx) => {
    const [row] = await tx
      .update(D)
      .set(d)
      .where(and(eq(D.id, before.id), isNull(D.archivedAt)))
      .returning({ id: D.id });
    if (!row) throw new NotFoundError("Moyen de secours introuvable.");
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "safety_device.update",
      entityType: "safety_device",
      entityId: before.id,
      before: {
        kind: before.kind,
        location: before.location,
        detail: before.detail,
        installedOn: before.installedOn,
      },
      after: d,
    });
  });
}

async function loadDevice(ctx: AccessContext, id: string, dbx: DB, retired = false) {
  if (!uuid.safeParse(id).success) throw new NotFoundError("Moyen de secours introuvable.");
  const [row] = await dbx
    .select()
    .from(D)
    .where(
      and(
        eq(D.id, id),
        eq(D.organizationId, ctx.organizationId),
        retired ? isNotNull(D.archivedAt) : isNull(D.archivedAt),
      ),
    );
  if (!row) throw new NotFoundError("Moyen de secours introuvable.");
  await requireEstablishment(ctx, row.establishmentId, dbx);
  return row;
}

export async function archiveSafetyDevice(ctx: AccessContext, id: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "compliance.manage");
  const row = await loadDevice(ctx, id, dbx);
  await dbx.transaction(async (tx) => {
    const [done] = await tx
      .update(D)
      .set({ archivedAt: new Date() })
      .where(and(eq(D.id, id), isNull(D.archivedAt)))
      .returning({ id: D.id });
    if (!done) throw new NotFoundError("Moyen de secours introuvable.");
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "safety_device.archive",
      entityType: "safety_device",
      entityId: id,
      before: { kind: row.kind, location: row.location },
    });
  });
}

/** Moyen de secours retiré par erreur : remis avec son emplacement, sa précision et sa date (C06-086). */
export async function restoreSafetyDevice(ctx: AccessContext, id: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "compliance.manage");
  const row = await loadDevice(ctx, id, dbx, true);
  await dbx.transaction(async (tx) => {
    const [done] = await tx
      .update(D)
      .set({ archivedAt: null })
      .where(and(eq(D.id, id), isNotNull(D.archivedAt)))
      .returning({ id: D.id });
    if (!done) throw new SafetyError("Ce moyen de secours est déjà au registre.");
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "safety_device.restore",
      entityType: "safety_device",
      entityId: id,
      after: { kind: row.kind, location: row.location },
    });
  });
  return row;
}

/** Moyens de secours retirés, le plus récent d'abord : pour les remettre sans les ressaisir. */
export async function retiredSafetyDevices(ctx: AccessContext, establishmentId: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "compliance.manage");
  await requireEstablishment(ctx, establishmentId, dbx);
  return dbx
    .select({ id: D.id, kind: D.kind, location: D.location, archivedAt: D.archivedAt })
    .from(D)
    .where(
      and(eq(D.organizationId, ctx.organizationId), eq(D.establishmentId, establishmentId), isNotNull(D.archivedAt)),
    )
    .orderBy(desc(D.archivedAt))
    .limit(100);
}
