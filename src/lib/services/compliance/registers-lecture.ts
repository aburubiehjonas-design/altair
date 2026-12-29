import { and, eq, inArray, isNull, sql, desc, gte, type SQL } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { type DB, db as defaultDb, schema } from "@/lib/db/pool";
import { type AccessContext, assertPermission, hasPermission } from "@/lib/auth/permissions";
import { canReadSensitivity } from "@/lib/business-docs/rules";
import { Money } from "@/lib/finance";
import { addMonthsClamped } from "@/lib/finance/recurrence";
import {
  type RegisterKind,
  TOPICS,
  latestByTopic,
  vigilanceConcerned,
  vigilanceState,
  topicOf,
} from "@/lib/admin/registers";
import { requireEstablishment } from "@/lib/services/core/scope";
import { lastLines } from "@/lib/services/compliance/registers-dernieres";
import { isUuid, isTyped } from "@/lib/services/compliance/registers-commun";
import { syncControlsFromDocuments } from "@/lib/services/compliance/registers-controles";

/**
 * Un document archivé laisse sa ligne au registre : le contrôle a bien eu lieu. Rangé par erreur, il y resterait « À jour »
 * sans que personne le sache : l'archivage le dit (C06-137).
 */
export async function hasRegisterLine(ctx: AccessContext, documentId: string, dbx: DB = defaultDb): Promise<boolean> {
  assertPermission(ctx, "documents.manage");
  if (!isUuid(documentId)) return false;
  const r = schema.registerEntries;
  const [line] = await dbx
    .select({ establishmentId: r.establishmentId })
    .from(r)
    .where(
      and(
        eq(r.organizationId, ctx.organizationId),
        eq(r.documentId, documentId),
        eq(r.kind, "controle"),
        isNull(r.cancelledAt),
      ),
    )
    .limit(1);
  if (!line) return false;
  await requireEstablishment(ctx, line.establishmentId, dbx);
  return true;
}

const creator = alias(schema.users, "creator");

/** Lignes d'un registre (annulées comprises, en fin de liste) et dernière réalisation par type. */
export async function listRegister(
  ctx: AccessContext,
  establishmentId: string,
  kind: RegisterKind,
  today: string,
  dbx: DB = defaultDb,
  limit = 1000,
) {
  assertPermission(ctx, "compliance.view");
  await requireEstablishment(ctx, establishmentId, dbx);
  if (kind === "controle" && hasPermission(ctx, "compliance.manage"))
    await syncControlsFromDocuments(ctx, establishmentId, dbx, today);
  const r = schema.registerEntries,
    e = schema.employees,
    s = schema.suppliers,
    bd = schema.businessDocuments;
  const mine = and(eq(r.organizationId, ctx.organizationId), eq(r.establishmentId, establishmentId), eq(r.kind, kind));
  const read = (where: SQL | undefined, max: number) =>
    dbx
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
        sourceRef: r.sourceRef,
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
        documentFile: sql<boolean>`${bd.fileName} IS NOT NULL`,
        by: creator.displayName,
      })
      .from(r)
      .leftJoin(e, eq(e.id, r.employeeId))
      .leftJoin(s, eq(s.id, r.supplierId))
      .leftJoin(bd, eq(bd.id, r.documentId))
      .innerJoin(creator, eq(creator.id, r.createdBy))
      .where(where)
      .orderBy(sql`${r.cancelledAt} IS NOT NULL`, desc(r.performedOn), desc(r.createdAt))
      .limit(max);
  const rows = await read(mine, limit);
  // Registre plus long que la page : un contrôle rare y garde sa dernière ligne, sinon il devient « Jamais noté » (C06-417).
  if (rows.length === limit && (kind === "controle" || kind === "exercice_incendie")) {
    const shown = new Set(rows.map((x) => x.id));
    const last = await read(inArray(r.id, lastLines(ctx.organizationId, establishmentId, [kind], dbx)), limit);
    const older = last.filter((x) => !shown.has(x.id));
    const end = rows.findIndex((x) => x.cancelledAt);
    rows.splice(end < 0 ? rows.length : end, 0, ...older);
  }
  const entries = rows.map(({ sourceRef, ...x }) => ({
    ...x,
    typed: isTyped({ ...x, sourceRef }),
    documentReadable: !!x.documentId && canReadSensitivity(ctx, x.documentSensitivity ?? "normal"),
  }));
  const active = entries.filter((x) => !x.cancelledAt);
  const expected =
    kind === "exercice_incendie"
      ? ["evacuation"]
      : kind === "controle"
        ? TOPICS.controle.filter((t) => t.months && t.checklistCode).map((t) => t.code)
        : [];
  return {
    entries,
    latest: kind === "epi" || kind === "vigilance" ? [] : latestByTopic(kind, active, expected, today),
  };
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
        isNull(s.archivedAt),
        isNull(s.deletedAt),
      ),
    )
    .groupBy(pi.supplierId, s.name, s.siret);
  const attests = await dbx
    .select({
      id: r.id,
      supplierId: r.supplierId,
      establishmentId: r.establishmentId,
      name: s.name,
      siret: s.siret,
      performedOn: r.performedOn,
      nextDueOn: r.nextDueOn,
      documentId: r.documentId,
    })
    .from(r)
    .innerJoin(s, eq(s.id, r.supplierId))
    .where(
      and(
        eq(r.organizationId, ctx.organizationId),
        eq(r.kind, "vigilance"),
        eq(r.topic, "urssaf"),
        isNull(r.cancelledAt),
        isNull(s.archivedAt),
        isNull(s.deletedAt),
      ),
    )
    .orderBy(desc(r.performedOn), desc(r.createdAt));
  const latest = new Map<string, (typeof attests)[number]>();
  for (const a of attests) if (a.supplierId && !latest.has(a.supplierId)) latest.set(a.supplierId, a);
  // Une attestation demandée avant la première facture restait invisible : le prestataire est suivi dès qu'elle est notée ici.
  const billed = new Set(totals.map((t) => t.supplierId));
  // Suivi ici, il le reste quand l'attestation suivante est notée dans un autre établissement (C06-147).
  const followed = new Set(attests.filter((a) => a.establishmentId === establishmentId).map((a) => a.supplierId));
  const early = [...latest.values()]
    .filter((a) => followed.has(a.supplierId) && !billed.has(a.supplierId!))
    .map((a) => ({ supplierId: a.supplierId!, name: a.name, siret: a.siret, totalHt: "0", invoices: 0 }));
  const rows = [...totals, ...early]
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
