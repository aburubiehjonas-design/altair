/**
 * Journal complet, registres tenus à part (C01-359) : décongélation et plats témoins, thermomètres, écarts et actions
 * correctives, nuisibles, laboratoire. La page annonçait « toutes les saisies HACCP » et n'en avait que huit registres.
 * Lecture seule, mêmes droits et même forme de ligne que `haccp-history.ts`.
 */
import { and, between, desc, eq, inArray, sql } from "drizzle-orm";
import { schema, type DB } from "@/lib/db/pool";
import { serviceDayBetween } from "@/lib/db/service-day";
import { assertPermission, type AccessContext } from "@/lib/auth/permissions";
import { jourSeul } from "@/lib/format/date-heure";
import type { Period } from "@/lib/finance";
import { correctiveSourceLabel } from "@/lib/haccp/automation";
import { kitchenLabelKindLabel } from "@/lib/haccp/kitchen-labels";
import { formatTemperature } from "@/lib/haccp/rules";
import { thermoActionLabel, thermometerKindLabel } from "@/lib/haccp/thermometers";
import type { HistoryRow } from "@/lib/services/haccp/haccp-history";
import { scopeAll } from "@/lib/services/haccp/haccp-routines-commun";
import { labResultLabel } from "@/lib/services/haccp/lab-sampling";
import { activityLabel, pestLabel } from "@/lib/services/haccp/pest-control";

export const HISTORY_SUIVIS = [
  { code: "decongelation", label: "Décongélation, plats témoins", search: "Un produit, un lot" },
  { code: "thermometres", label: "Thermomètres", search: "Un thermomètre" },
  { code: "ecarts", label: "Actions correctives", search: "Un écart, son origine" },
  { code: "nuisibles", label: "Nuisibles", search: "Un prestataire, un nuisible" },
  { code: "laboratoire", label: "Laboratoire", search: "Un laboratoire, un prélèvement" },
] as const;
export type HistorySuivi = (typeof HISTORY_SUIVIS)[number]["code"];
export const isHistorySuivi = (m: string): m is HistorySuivi => HISTORY_SUIVIS.some((x) => x.code === m);

const fr = (d: string) => d.split("-").reverse().join("/");
const join = (...parts: (string | null | undefined)[]) => parts.filter(Boolean).join(" · ");
/** Un passage de prestataire est noté au jour : midi à Paris, sans heure affichée. */
const noon = (day: string) => new Date(`${day}T11:00:00Z`);

const E = schema.establishments,
  U = schema.users;

export async function suiviHistory(
  ctx: AccessContext,
  establishmentIds: string[],
  module: HistorySuivi,
  period: Period,
  dbx: DB,
  max: number,
): Promise<HistoryRow[]> {
  assertPermission(ctx, "haccp.view");
  if (!establishmentIds.length) return [];
  await scopeAll(ctx, establishmentIds, dbx);
  switch (module) {
    case "decongelation":
      return thawsAndWitnesses(ctx.organizationId, establishmentIds, period, dbx, max);
    case "thermometres":
      return thermometers(ctx.organizationId, establishmentIds, period, dbx, max);
    case "ecarts":
      return gaps(ctx.organizationId, establishmentIds, period, dbx, max);
    case "nuisibles":
      return pests(ctx.organizationId, establishmentIds, period, dbx, max);
    case "laboratoire":
      return labs(ctx.organizationId, establishmentIds, period, dbx, max);
  }
}

/** Préparations et produits entamés n'y sont pas : leur étiquette crée déjà une ligne de traçabilité. */
async function thawsAndWitnesses(org: string, ids: string[], period: Period, dbx: DB, max: number) {
  const K = schema.kitchenLabels;
  const rows = await dbx
    .select({ k: K, est: E.name, by: sql<string>`COALESCE(${K.preparedBy}, ${U.displayName})` })
    .from(K)
    .innerJoin(E, eq(E.id, K.establishmentId))
    .innerJoin(U, eq(U.id, K.printedBy))
    .where(
      and(
        eq(K.organizationId, org),
        inArray(K.establishmentId, ids),
        inArray(K.kind, ["decongelation", "temoin"]),
        serviceDayBetween(K.producedAt, period.from, period.to),
      ),
    )
    .orderBy(desc(K.producedAt), desc(K.id))
    .limit(max);
  return rows.map(({ k, est, by }): HistoryRow => ({
    id: k.id,
    at: k.producedAt,
    hasTime: !jourSeul(k.producedAt),
    establishmentName: est,
    item: k.productLabel,
    detail: join(
      kitchenLabelKindLabel(k.kind),
      k.service,
      k.quantity,
      k.lotNumber && `lot ${k.lotNumber}`,
      k.supplierLot && `lot ${k.supplierLot} (fournisseur)`,
    ),
    // Court : la nature de l'étiquette est déjà dans le détail, et la ligne tient sur un téléphone.
    value: `Jusqu'au ${fr(k.dlc)}`,
    conform: null,
    action: null,
    comment: null,
    by,
    cancelledAt: k.cancelledAt,
    cancelReason: k.cancelReason,
  }));
}

async function thermometers(org: string, ids: string[], period: Period, dbx: DB, max: number) {
  const C = schema.thermometerChecks,
    H = schema.haccpThermometers;
  const rows = await dbx
    .select({
      c: C,
      name: H.name,
      kind: H.kind,
      est: E.name,
      by: sql<string>`COALESCE(${C.performedBy}, ${U.displayName})`,
    })
    .from(C)
    .innerJoin(H, eq(H.id, C.thermometerId))
    .innerJoin(E, eq(E.id, C.establishmentId))
    .innerJoin(U, eq(U.id, C.recordedBy))
    .where(
      and(
        eq(C.organizationId, org),
        inArray(C.establishmentId, ids),
        serviceDayBetween(C.checkedAt, period.from, period.to),
      ),
    )
    .orderBy(desc(C.checkedAt), desc(C.id))
    .limit(max);
  return rows.map(({ c, name, kind, est, by }): HistoryRow => ({
    id: c.id,
    at: c.checkedAt,
    establishmentName: est,
    item: name,
    detail: `${thermometerKindLabel(kind)} · eau glacée`,
    value: formatTemperature(c.measured),
    conform: c.conform,
    action: c.action ? thermoActionLabel(c.action) : null,
    comment: c.comment,
    by,
    cancelledAt: c.cancelledAt,
    cancelReason: c.cancelReason,
  }));
}

async function gaps(org: string, ids: string[], period: Period, dbx: DB, max: number) {
  const CA = schema.haccpCorrectiveActions;
  const name = (col: typeof CA.closedBy | typeof CA.createdBy | typeof CA.proposedBy) =>
    sql<string | null>`(select u.display_name from users u where u.id = ${col})`;
  const rows = await dbx
    .select({
      a: CA,
      est: E.name,
      closer: name(CA.closedBy),
      author: name(CA.createdBy),
      proposer: name(CA.proposedBy),
    })
    .from(CA)
    .innerJoin(E, eq(E.id, CA.establishmentId))
    .where(
      and(
        eq(CA.organizationId, org),
        inArray(CA.establishmentId, ids),
        serviceDayBetween(CA.detectedAt, period.from, period.to),
      ),
    )
    .orderBy(desc(CA.detectedAt), desc(CA.id))
    .limit(max);
  return rows.map(({ a, est, closer, author, proposer }): HistoryRow => ({
    id: a.id,
    at: a.detectedAt,
    establishmentName: est,
    item: a.title,
    detail: join(correctiveSourceLabel(a.source), a.detail),
    value: a.closedAt ? "Clos" : a.proposedAt ? "À valider" : "Ouvert",
    conform: null,
    action: a.closedAt
      ? a.actionTaken
      : a.proposedAt
        ? `${a.proposedAction ?? a.immediateAction ?? ""}${proposer ? ` (proposé par ${proposer})` : ""}`.trim() || null
        : null,
    comment: null,
    by: closer && a.closedAt ? `${author ?? "ALTAIR"}, clos par ${closer}` : (author ?? "ALTAIR"),
    cancelledAt: null,
    cancelReason: null,
  }));
}

async function pests(org: string, ids: string[], period: Period, dbx: DB, max: number) {
  const V = schema.pestControlVisits,
    C = schema.pestControlContracts;
  const rows = await dbx
    .select({
      id: V.id,
      on: V.visitOn,
      kind: V.kind,
      technician: V.technicianName,
      activity: V.activity,
      pests: V.pests,
      findings: V.findings,
      actions: V.actions,
      recommendations: V.recommendations,
      products: V.products,
      cancelledAt: V.cancelledAt,
      cancelReason: V.cancelReason,
      provider: C.providerName,
      est: E.name,
      by: U.displayName,
    })
    .from(V)
    .innerJoin(E, eq(E.id, V.establishmentId))
    .innerJoin(U, eq(U.id, V.recordedBy))
    .leftJoin(C, eq(C.id, V.contractId))
    .where(and(eq(V.organizationId, org), inArray(V.establishmentId, ids), between(V.visitOn, period.from, period.to)))
    .orderBy(desc(V.visitOn), desc(V.createdAt))
    .limit(max);
  return rows.map((v): HistoryRow => ({
    id: v.id,
    at: noon(v.on),
    hasTime: false,
    establishmentName: v.est,
    item: v.provider ?? "Prestataire non indiqué",
    detail: join(
      v.kind === "contrat" ? "Passage prévu au contrat" : "Intervention ponctuelle",
      v.technician,
      v.pests.map(pestLabel).join(", "),
      v.products && `produits : ${v.products}`,
    ),
    value: v.activity ? activityLabel(v.activity) : "Activité non renseignée",
    conform: null,
    action: v.actions,
    comment: join(v.findings, v.recommendations) || null,
    by: v.by,
    cancelledAt: v.cancelledAt,
    cancelReason: v.cancelReason,
  }));
}

async function labs(org: string, ids: string[], period: Period, dbx: DB, max: number) {
  const V = schema.labVisits,
    C = schema.labContracts;
  const rows = await dbx
    .select({ v: V, provider: C.providerName, est: E.name, by: U.displayName })
    .from(V)
    .innerJoin(E, eq(E.id, V.establishmentId))
    .innerJoin(U, eq(U.id, V.recordedBy))
    .leftJoin(C, eq(C.id, V.contractId))
    .where(and(eq(V.organizationId, org), inArray(V.establishmentId, ids), between(V.visitOn, period.from, period.to)))
    .orderBy(desc(V.visitOn), desc(V.createdAt))
    .limit(max);
  return rows.map(({ v, provider, est, by }): HistoryRow => ({
    id: v.id,
    at: noon(v.visitOn),
    hasTime: false,
    establishmentName: est,
    item: provider ?? "Laboratoire non indiqué",
    detail: join(v.technicianName, v.samples),
    value: labResultLabel(v.result),
    // Un résultat encore attendu n'est ni conforme ni non conforme.
    conform: v.result === "conforme" ? true : v.result === "non_conforme" ? false : null,
    action: null,
    comment: join(v.resultNote, v.resultCorrectionReason && `résultat corrigé : ${v.resultCorrectionReason}`) || null,
    by,
    cancelledAt: v.cancelledAt,
    cancelReason: v.cancelReason,
  }));
}
