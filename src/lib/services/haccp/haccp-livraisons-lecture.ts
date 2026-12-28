import { rangerParNom } from "@/lib/format/ordre";
import { serviceDayBetween } from "@/lib/db/service-day";
import { eq, and, asc, sql, inArray, desc, isNull } from "drizzle-orm";
import { type DB, db as defaultDb, schema } from "@/lib/db/pool";
import { type AccessContext, assertPermission } from "@/lib/auth/permissions";
import { type Period } from "@/lib/finance";
import { requireEstablishment } from "@/lib/services/core/scope";
import { HaccpError } from "@/lib/haccp/errors";
import { isUuid } from "@/lib/services/haccp/haccp-commun";

export async function getReceptionControl(ctx: AccessContext, id: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "haccp.view");
  if (!isUuid(id)) throw new HaccpError("Contrôle introuvable.", { code: "introuvable" });
  const [row] = await dbx
    .select({
      control: schema.receptionControls,
      by: schema.users.displayName,
      establishmentName: schema.establishments.name,
    })
    .from(schema.receptionControls)
    .innerJoin(schema.users, eq(schema.users.id, schema.receptionControls.recordedBy))
    .innerJoin(schema.establishments, eq(schema.establishments.id, schema.receptionControls.establishmentId))
    .where(and(eq(schema.receptionControls.id, id), eq(schema.receptionControls.organizationId, ctx.organizationId)));
  if (!row) throw new HaccpError("Contrôle introuvable.", { code: "introuvable" });
  await requireEstablishment(ctx, row.control.establishmentId, dbx);
  const lines = await dbx
    .select()
    .from(schema.receptionControlLines)
    .where(eq(schema.receptionControlLines.controlId, id))
    .orderBy(asc(schema.receptionControlLines.position));
  const [ph] = await dbx
    .select({ id: schema.receptionControlPhotos.controlId })
    .from(schema.receptionControlPhotos)
    .where(eq(schema.receptionControlPhotos.controlId, id));
  const [next] = await dbx
    .select({ id: schema.receptionControls.id })
    .from(schema.receptionControls)
    .where(
      and(eq(schema.receptionControls.replacesId, id), eq(schema.receptionControls.organizationId, ctx.organizationId)),
    );
  return { ...row, lines, hasPhoto: !!ph, replacedById: next?.id ?? null };
}

/** Photo d'un contrôle à réception, pour les personnes qui ont accès à l'établissement. */
export async function readReceptionPhoto(ctx: AccessContext, id: string, dbx: DB = defaultDb) {
  const r = await getReceptionControl(ctx, id, dbx);
  if (!r.hasPhoto) throw new HaccpError("Photo introuvable.", { code: "introuvable" });
  const [p] = await dbx
    .select({ data: schema.receptionControlPhotos.data, mime: schema.receptionControlPhotos.mime })
    .from(schema.receptionControlPhotos)
    .where(
      and(
        eq(schema.receptionControlPhotos.controlId, id),
        eq(schema.receptionControlPhotos.organizationId, ctx.organizationId),
      ),
    );
  if (!p) throw new HaccpError("Photo introuvable.", { code: "introuvable" });
  return p;
}

export async function listReceptionControls(
  ctx: AccessContext,
  establishmentIds: string[],
  period: Period,
  dbx: DB = defaultDb,
  limit = 2000,
  offset = 0,
) {
  assertPermission(ctx, "haccp.view");
  if (!establishmentIds.length) return [];
  for (const id of establishmentIds) await requireEstablishment(ctx, id, dbx);
  const c = schema.receptionControls;
  return (
    dbx
      .select({
        control: c,
        by: schema.users.displayName,
        establishmentName: schema.establishments.name,
        lines: sql<number>`(select count(*)::int from ${schema.receptionControlLines} l where l.control_id = ${c.id})`,
        nonConformLines: sql<number>`(select count(*)::int from ${schema.receptionControlLines} l where l.control_id = ${c.id} and not l.conform)`,
      })
      .from(c)
      .innerJoin(schema.users, eq(schema.users.id, c.recordedBy))
      .innerJoin(schema.establishments, eq(schema.establishments.id, c.establishmentId))
      .where(receptionsWhere(ctx, establishmentIds, period))
      // Deux livraisons notées à la même seconde : toujours le même ordre, sinon l'une manquerait d'une page à l'autre.
      .orderBy(desc(c.receivedAt), desc(c.id))
      .limit(limit)
      .offset(offset)
  );
}

/** Nombre de contrôles à réception de la période, pour les pages de la liste. */
export async function countReceptionControls(
  ctx: AccessContext,
  establishmentIds: string[],
  period: Period,
  dbx: DB = defaultDb,
): Promise<number> {
  assertPermission(ctx, "haccp.view");
  if (!establishmentIds.length) return 0;
  for (const id of establishmentIds) await requireEstablishment(ctx, id, dbx);
  return dbx.$count(schema.receptionControls, receptionsWhere(ctx, establishmentIds, period));
}

const receptionsWhere = (ctx: AccessContext, establishmentIds: string[], period: Period) =>
  and(
    eq(schema.receptionControls.organizationId, ctx.organizationId),
    inArray(schema.receptionControls.establishmentId, establishmentIds),
    serviceDayBetween(schema.receptionControls.receivedAt, period.from, period.to),
  );

const ID_BATCH = 5000;

/**
 * Lignes de plusieurs contrôles à réception en une requête (HACCP-06, dossier PDF et lien contrôleur) : les contrôles
 * viennent de `listReceptionControls`, déjà filtrés par organisation et établissements autorisés.
 */
export async function receptionLinesFor<T extends { control: { id: string; organizationId: string } }>(
  rows: readonly T[],
  dbx: DB = defaultDb,
): Promise<(T & { lines: (typeof schema.receptionControlLines.$inferSelect)[] })[]> {
  if (!rows.length) return [];
  const L = schema.receptionControlLines;
  const by = new Map<string, (typeof L.$inferSelect)[]>();
  // Par paquets : PostgreSQL refuse plus de 65 535 paramètres dans une requête.
  for (let i = 0; i < rows.length; i += ID_BATCH) {
    const lines = await dbx
      .select()
      .from(L)
      .where(
        and(
          eq(L.organizationId, rows[0]!.control.organizationId),
          inArray(
            L.controlId,
            rows.slice(i, i + ID_BATCH).map((r) => r.control.id),
          ),
        ),
      )
      .orderBy(asc(L.controlId), asc(L.position));
    for (const l of lines) {
      const known = by.get(l.controlId);
      if (known) known.push(l);
      else by.set(l.controlId, [l]);
    }
  }
  return rows.map((r) => ({ ...r, lines: by.get(r.control.id) ?? [] }));
}

/** Contrôles qui ont une photo du bon de livraison, parmi ceux de `listReceptionControls` (déjà filtrés). */
export async function receptionPhotosFor(
  rows: readonly { control: { id: string; organizationId: string } }[],
  dbx: DB = defaultDb,
): Promise<Set<string>> {
  const out = new Set<string>();
  const P = schema.receptionControlPhotos;
  for (let i = 0; i < rows.length; i += ID_BATCH) {
    const found = await dbx
      .select({ id: P.controlId })
      .from(P)
      .where(
        and(
          eq(P.organizationId, rows[0]!.control.organizationId),
          inArray(
            P.controlId,
            rows.slice(i, i + ID_BATCH).map((r) => r.control.id),
          ),
        ),
      );
    for (const f of found) out.add(f.id);
  }
  return out;
}

/** Listes de choix pour la saisie à réception (noms seulement, aucune donnée d'achat) : accessibles à qui fait les contrôles. */
export async function receptionChoices(ctx: AccessContext, dbx: DB = defaultDb) {
  assertPermission(ctx, "haccp.record");
  const [suppliers, items] = await Promise.all([
    dbx
      .select({ id: schema.suppliers.id, name: schema.suppliers.name })
      .from(schema.suppliers)
      .where(and(eq(schema.suppliers.organizationId, ctx.organizationId), isNull(schema.suppliers.archivedAt)))
      .orderBy(asc(schema.suppliers.name)),
    dbx
      .select({ id: schema.purchaseItems.id, name: schema.purchaseItems.name })
      .from(schema.purchaseItems)
      .where(and(eq(schema.purchaseItems.organizationId, ctx.organizationId), isNull(schema.purchaseItems.archivedAt)))
      .orderBy(asc(schema.purchaseItems.name)),
  ]);
  // Fournisseurs saisis à la main lors des réceptions précédentes (sans fiche Achats) : proposés dans la liste.
  const known = new Set(suppliers.map((x) => x.name.toLowerCase()));
  const free = await dbx
    .selectDistinct({ name: schema.receptionControls.supplierName })
    .from(schema.receptionControls)
    .where(
      and(
        eq(schema.receptionControls.organizationId, ctx.organizationId),
        isNull(schema.receptionControls.supplierId),
        isNull(schema.receptionControls.cancelledAt),
      ),
    )
    .orderBy(asc(schema.receptionControls.supplierName))
    // C01-099 : à 50, les fournisseurs de la fin de l'alphabet n'étaient jamais proposés.
    .limit(500);
  return {
    suppliers: rangerParNom(suppliers, (x) => x.name),
    items: rangerParNom(items, (x) => x.name),
    otherSuppliers: rangerParNom(
      free.map((f) => f.name).filter((n) => !known.has(n.toLowerCase())),
      (n) => n,
    ),
  };
}
