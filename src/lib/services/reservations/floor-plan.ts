/**
 * Plan de salle (lot 6, étape 1) : salles et éléments (tables rondes, carrées, rectangulaires ; murs, bar, portes, fenêtres,
 * piliers, plantes, zones, textes). L'éditeur envoie le plan complet d'une salle ; le serveur vérifie tout, enregistre
 * en une transaction et archive les éléments retirés (une table n'est jamais supprimée, pour garder l'historique des réservations).
 * Le numéro de table est libre mais unique dans l'établissement (toutes salles confondues).
 */
import { and, asc, eq, inArray, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, type AccessContext } from "@/lib/auth/permissions";
import {
  FLOOR_KINDS,
  ITEM_LIMITS,
  ROOM_LIMITS,
  TABLE_SHAPES,
  ZONE_COLORS,
  capacity,
  duplicateLabels,
  insideRoom,
  normRotation,
  type FloorKind,
  type TableShape,
} from "@/lib/floor/rules";
import { writeAudit } from "@/lib/services/core/audit";
import { requireEstablishment } from "@/lib/services/core/scope";
import { DomainError } from "@/lib/errors";

export class FloorError extends DomainError {}
const isUuid = (v: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
const cm = z.coerce.number().int("Mesure en centimètres entiers");
const roomSize = cm
  .min(ROOM_LIMITS.min, "Une salle mesure au moins 2 m de côté")
  .max(ROOM_LIMITS.max, "Une salle mesure au plus 100 m de côté");

export const roomSchema = z.object({
  establishmentId: z.string().uuid("Établissement obligatoire"),
  name: z.string().trim().min(1, "Nom de la salle obligatoire").max(60),
  widthCm: roomSize.default(1200),
  heightCm: roomSize.default(800),
});

const itemSchema = z
  .object({
    id: z
      .string()
      .optional()
      .nullable()
      .transform((v) => v || null)
      .refine((v) => v === null || isUuid(v), "Élément invalide"),
    kind: z.enum(FLOOR_KINDS.map((k) => k.code) as [FloorKind, ...FloorKind[]], { message: "Type d'élément invalide" }),
    shape: z
      .enum(TABLE_SHAPES.map((s) => s.code) as [TableShape, ...TableShape[]])
      .optional()
      .nullable(),
    label: z
      .string()
      .trim()
      .max(ITEM_LIMITS.labelMax, `Numéro ou texte : ${ITEM_LIMITS.labelMax} caractères au plus`)
      .optional()
      .nullable()
      .transform((v) => v || null),
    seats: z.coerce
      .number()
      .int()
      .min(1, "Une table a au moins 1 couvert")
      .max(ITEM_LIMITS.maxSeats, `Une table a au plus ${ITEM_LIMITS.maxSeats} couverts`)
      .optional()
      .nullable(),
    x: cm,
    y: cm,
    w: cm.min(ITEM_LIMITS.min, "Élément trop petit").max(ITEM_LIMITS.max, "Élément trop grand"),
    h: cm.min(ITEM_LIMITS.min, "Élément trop petit").max(ITEM_LIMITS.max, "Élément trop grand"),
    rotation: z.coerce.number().transform(normRotation),
    color: z
      .string()
      .optional()
      .nullable()
      .transform((v) => v || null)
      .refine((v) => v === null || (ZONE_COLORS as readonly string[]).includes(v), "Couleur invalide"),
  })
  .superRefine((v, c) => {
    if (v.kind === "table") {
      if (!v.shape) c.addIssue({ code: "custom", message: "Choisissez la forme de la table." });
      if (!v.label) c.addIssue({ code: "custom", message: "Chaque table a un numéro." });
      if (!v.seats) c.addIssue({ code: "custom", message: "Indiquez le nombre de couverts de chaque table." });
    }
  });

export const layoutSchema = z.object({
  version: z.coerce.number().int(),
  name: z.string().trim().min(1, "Nom de la salle obligatoire").max(60),
  widthCm: roomSize,
  heightCm: roomSize,
  items: z.array(itemSchema).max(ITEM_LIMITS.maxItems, `${ITEM_LIMITS.maxItems} éléments au plus par salle`),
});
export type LayoutInput = z.input<typeof layoutSchema>;

async function loadRoom(ctx: AccessContext, id: string, dbx: DB) {
  if (!isUuid(id)) throw new FloorError("Salle introuvable.", { code: "introuvable" });
  const [r] = await dbx
    .select()
    .from(schema.floorRooms)
    .where(and(eq(schema.floorRooms.id, id), eq(schema.floorRooms.organizationId, ctx.organizationId)));
  if (!r) throw new FloorError("Salle introuvable.", { code: "introuvable" });
  await requireEstablishment(ctx, r.establishmentId, dbx);
  return r;
}

const activeItems = (roomIds: string[], dbx: DB) =>
  roomIds.length
    ? dbx
        .select()
        .from(schema.floorItems)
        .where(and(inArray(schema.floorItems.roomId, roomIds), isNull(schema.floorItems.archivedAt)))
        .orderBy(asc(schema.floorItems.createdAt))
    : Promise.resolve([]);

/** Salles d'un établissement, avec leur capacité (tables, couverts). */
export async function listRooms(
  ctx: AccessContext,
  establishmentId: string,
  opts: { includeArchived?: boolean } = {},
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "floor.view");
  await requireEstablishment(ctx, establishmentId, dbx);
  const r = schema.floorRooms;
  const rooms = await dbx
    .select()
    .from(r)
    .where(
      and(
        eq(r.organizationId, ctx.organizationId),
        eq(r.establishmentId, establishmentId),
        opts.includeArchived ? undefined : isNull(r.archivedAt),
      ),
    )
    .orderBy(asc(r.sortOrder), asc(r.createdAt));
  const items = await activeItems(
    rooms.map((x) => x.id),
    dbx,
  );
  return rooms.map((room) => {
    const own = items.filter((i) => i.roomId === room.id);
    return { room, items: own, ...capacity(own) };
  });
}

export async function getRoom(ctx: AccessContext, id: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "floor.view");
  const room = await loadRoom(ctx, id, dbx);
  const items = await activeItems([room.id], dbx);
  return { room, items, ...capacity(items) };
}

export async function createRoom(ctx: AccessContext, input: z.input<typeof roomSchema>, dbx: DB = defaultDb) {
  assertPermission(ctx, "floor.manage");
  const d = roomSchema.parse(input);
  await requireEstablishment(ctx, d.establishmentId, dbx);
  return dbx.transaction(async (tx) => {
    const [{ n }] = (await tx
      .select({ n: sql<number>`coalesce(max(${schema.floorRooms.sortOrder}), -1)::int + 1` })
      .from(schema.floorRooms)
      .where(eq(schema.floorRooms.establishmentId, d.establishmentId))) as [{ n: number }];
    const [row] = await tx
      .insert(schema.floorRooms)
      .values({
        organizationId: ctx.organizationId,
        establishmentId: d.establishmentId,
        name: d.name,
        widthCm: d.widthCm,
        heightCm: d.heightCm,
        sortOrder: n,
        createdBy: ctx.userId,
      })
      .returning();
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "floor_room.create",
      entityType: "floor_room",
      entityId: row!.id,
      after: row,
    });
    return row!;
  });
}

/** Copie une salle et sa structure ; les tables copiées reçoivent de nouveaux numéros libres. */
export async function duplicateRoom(ctx: AccessContext, id: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "floor.manage");
  const src = await getRoom(ctx, id, dbx);
  const taken = (
    await dbx
      .select({ label: schema.floorItems.label })
      .from(schema.floorItems)
      .where(
        and(
          eq(schema.floorItems.establishmentId, src.room.establishmentId),
          eq(schema.floorItems.kind, "table"),
          isNull(schema.floorItems.archivedAt),
        ),
      )
  ).map((x) => x.label!.toLowerCase());
  const used = new Set(taken);
  let n = 1;
  const fresh = () => {
    while (used.has(String(n))) n++;
    used.add(String(n));
    return String(n);
  };
  const copy = await createRoom(
    ctx,
    {
      establishmentId: src.room.establishmentId,
      name: `${src.room.name} (copie)`.slice(0, 60),
      widthCm: src.room.widthCm,
      heightCm: src.room.heightCm,
    },
    dbx,
  );
  return saveLayout(
    ctx,
    copy.id,
    {
      version: copy.version,
      name: copy.name,
      widthCm: copy.widthCm,
      heightCm: copy.heightCm,
      items: src.items.map((i) => ({
        kind: i.kind as FloorKind,
        shape: i.shape as TableShape | null,
        label: i.kind === "table" ? fresh() : i.label,
        seats: i.seats,
        x: i.x,
        y: i.y,
        w: i.w,
        h: i.h,
        rotation: i.rotation,
        color: i.color,
      })),
    },
    dbx,
  );
}

/**
 * Enregistre le plan complet d'une salle (nom, dimensions, éléments). Refuse si le plan a été enregistré entre-temps
 * par quelqu'un d'autre (numéro de version), si un numéro de table est en double, ou si un élément est hors de la salle.
 */
export async function saveLayout(ctx: AccessContext, roomId: string, input: LayoutInput, dbx: DB = defaultDb) {
  assertPermission(ctx, "floor.manage");
  const d = layoutSchema.parse(input);
  const room = await loadRoom(ctx, roomId, dbx);
  if (room.archivedAt) throw new FloorError("Cette salle est archivée : réactivez-la avant de la modifier.");
  const dims = { widthCm: d.widthCm, heightCm: d.heightCm };
  const outside = d.items.filter((i) => !insideRoom(i, dims));
  if (outside.length)
    throw new FloorError(`${outside.length} élément(s) hors de la salle : rapprochez-les ou agrandissez la salle.`);
  const dup = duplicateLabels(d.items);
  if (dup.length) throw new FloorError(`Numéro de table en double : ${dup.join(", ")}.`);
  const items = d.items.map((i) =>
    i.kind === "table"
      ? { ...i, color: null, h: i.shape === "square" ? i.w : i.h }
      : {
          ...i,
          shape: null,
          seats: null,
          label: i.kind === "zone" || i.kind === "text" || i.kind === "bar" ? i.label : null,
          color: i.kind === "zone" ? (i.color ?? ZONE_COLORS[0]) : null,
        },
  );

  return dbx
    .transaction(async (tx) => {
      const t = schema.floorItems;
      // Verrou sur la salle : deux enregistrements simultanés ne peuvent pas passer tous les deux.
      const [locked] = await tx
        .select({ version: schema.floorRooms.version })
        .from(schema.floorRooms)
        .where(eq(schema.floorRooms.id, room.id))
        .for("update");
      if (locked!.version !== d.version)
        throw new FloorError(
          "Ce plan a été modifié entre-temps (autre écran ou autre personne). Rechargez la page pour repartir de la dernière version.",
        );
      const current = await tx
        .select()
        .from(t)
        .where(and(eq(t.roomId, room.id), isNull(t.archivedAt)));
      const currentIds = new Set(current.map((c) => c.id));
      for (const i of items)
        if (i.id && !currentIds.has(i.id))
          throw new FloorError("Un élément du plan n'existe plus : rechargez la page.");
      const keep = new Set(items.map((i) => i.id).filter(Boolean));
      const removed = current.filter((c) => !keep.has(c.id));
      const now = new Date();
      if (removed.length)
        await tx
          .update(t)
          .set({ archivedAt: now, updatedAt: now })
          .where(
            inArray(
              t.id,
              removed.map((r) => r.id),
            ),
          );
      // Numéros déjà pris dans les autres salles de l'établissement.
      const labels = items.filter((i) => i.kind === "table").map((i) => i.label!.toLowerCase());
      if (labels.length) {
        const clash = await tx
          .select({ label: t.label, room: schema.floorRooms.name })
          .from(t)
          .innerJoin(schema.floorRooms, eq(schema.floorRooms.id, t.roomId))
          .where(
            and(
              eq(t.establishmentId, room.establishmentId),
              eq(t.kind, "table"),
              isNull(t.archivedAt),
              sql`${t.roomId} <> ${room.id}`,
              inArray(sql`lower(${t.label})`, labels),
            ),
          );
        if (clash.length)
          throw new FloorError(`Table ${clash[0]!.label} : ce numéro existe déjà dans « ${clash[0]!.room} ».`);
      }
      // Libère d'abord les numéros des tables modifiées (un échange 1 ⇄ 2 ne doit pas heurter l'index unique).
      const updated = items.filter((i) => i.id);
      if (updated.some((i) => i.kind === "table"))
        await tx
          .update(t)
          .set({ label: sql`'~' || ${t.id}::text` })
          .where(
            and(
              inArray(
                t.id,
                updated.map((i) => i.id!),
              ),
              eq(t.kind, "table"),
            ),
          );
      for (const i of updated) {
        await tx
          .update(t)
          .set({
            kind: i.kind,
            shape: i.shape ?? null,
            label: i.label,
            seats: i.seats ?? null,
            x: i.x,
            y: i.y,
            w: i.w,
            h: i.h,
            rotation: i.rotation,
            color: i.color,
            updatedAt: now,
          })
          .where(eq(t.id, i.id!));
      }
      const created = items.filter((i) => !i.id);
      if (created.length)
        await tx.insert(t).values(
          created.map((i) => ({
            organizationId: ctx.organizationId,
            establishmentId: room.establishmentId,
            roomId: room.id,
            kind: i.kind,
            shape: i.shape ?? null,
            label: i.label,
            seats: i.seats ?? null,
            x: i.x,
            y: i.y,
            w: i.w,
            h: i.h,
            rotation: i.rotation,
            color: i.color,
          })),
        );
      const [saved] = await tx
        .update(schema.floorRooms)
        .set({ name: d.name, widthCm: d.widthCm, heightCm: d.heightCm, version: locked!.version + 1, updatedAt: now })
        .where(eq(schema.floorRooms.id, room.id))
        .returning();
      const cap = capacity(items);
      await writeAudit(tx, {
        organizationId: ctx.organizationId,
        userId: ctx.userId,
        action: "floor_room.save_layout",
        entityType: "floor_room",
        entityId: room.id,
        before: { name: room.name, widthCm: room.widthCm, heightCm: room.heightCm, items: current.length },
        after: {
          name: d.name,
          widthCm: d.widthCm,
          heightCm: d.heightCm,
          items: items.length,
          added: created.length,
          removed: removed.length,
          ...cap,
        },
      });
      return { room: saved!, ...cap };
    })
    .catch((e) => {
      if (String((e as { code?: string }).code ?? (e as { cause?: { code?: string } }).cause?.code) === "23505")
        throw new FloorError("Numéro de table déjà utilisé dans cet établissement.");
      throw e;
    });
}

export async function setRoomArchived(ctx: AccessContext, id: string, archived: boolean, dbx: DB = defaultDb) {
  assertPermission(ctx, "floor.manage");
  const room = await loadRoom(ctx, id, dbx);
  // Les tables d'une salle archivée sont archivées avec elle et ne reviennent pas à la réactivation (leurs numéros ont pu être repris).
  await dbx.transaction(async (tx) => {
    const now = new Date();
    await tx
      .update(schema.floorRooms)
      .set({ archivedAt: archived ? now : null, version: room.version + 1, updatedAt: now })
      .where(eq(schema.floorRooms.id, room.id));
    if (archived)
      await tx
        .update(schema.floorItems)
        .set({ archivedAt: now })
        .where(and(eq(schema.floorItems.roomId, room.id), isNull(schema.floorItems.archivedAt)));
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: archived ? "floor_room.archive" : "floor_room.restore",
      entityType: "floor_room",
      entityId: room.id,
    });
  });
}

/**
 * Suppression définitive d'une salle (plan de salle) et de tous ses éléments.
 * Refusée si une réservation, même passée, a utilisé l'une de ses tables : l'historique des réservations
 * doit rester rattaché à sa table. Dans ce cas, la salle peut être archivée.
 */
export async function deleteRoom(ctx: AccessContext, id: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "floor.manage");
  const room = await loadRoom(ctx, id, dbx);
  return dbx.transaction(async (tx) => {
    await tx.execute(sql`SELECT id FROM floor_rooms WHERE id = ${room.id} FOR UPDATE`);
    const items = await tx
      .select({ id: schema.floorItems.id })
      .from(schema.floorItems)
      .where(and(eq(schema.floorItems.roomId, room.id), eq(schema.floorItems.organizationId, ctx.organizationId)));
    const itemIds = items.map((i) => i.id);
    if (itemIds.length) {
      const used = await tx
        .select({ n: sql<number>`count(*)::int` })
        .from(schema.reservationTables)
        .where(inArray(schema.reservationTables.tableId, itemIds));
      if ((used[0]?.n ?? 0) > 0)
        throw new FloorError(
          "Des réservations ont déjà utilisé les tables de cette salle : elle ne peut pas être supprimée, pour garder leur historique. Archivez-la à la place.",
        );
      await tx
        .delete(schema.floorItems)
        .where(and(eq(schema.floorItems.roomId, room.id), eq(schema.floorItems.organizationId, ctx.organizationId)));
    }
    await tx
      .delete(schema.floorRooms)
      .where(and(eq(schema.floorRooms.id, room.id), eq(schema.floorRooms.organizationId, ctx.organizationId)));
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "floor_room.delete",
      entityType: "floor_room",
      entityId: room.id,
      before: { name: room.name, establishmentId: room.establishmentId, items: itemIds.length },
    });
    return { items: itemIds.length };
  });
}

/** Tables actives d'un établissement (pour les réservations). */
export async function establishmentTables(ctx: AccessContext, establishmentId: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "floor.view");
  await requireEstablishment(ctx, establishmentId, dbx);
  const t = schema.floorItems;
  return dbx
    .select({
      id: t.id,
      label: t.label,
      seats: t.seats,
      shape: t.shape,
      roomId: t.roomId,
      room: schema.floorRooms.name,
    })
    .from(t)
    .innerJoin(schema.floorRooms, eq(schema.floorRooms.id, t.roomId))
    .where(
      and(
        eq(t.organizationId, ctx.organizationId),
        eq(t.establishmentId, establishmentId),
        eq(t.kind, "table"),
        isNull(t.archivedAt),
        isNull(schema.floorRooms.archivedAt),
      ),
    )
    .orderBy(asc(schema.floorRooms.sortOrder), sql`length(${t.label})`, asc(t.label));
}
