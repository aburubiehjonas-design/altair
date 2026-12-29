import { and, eq, isNull, isNotNull, sql, notInArray, desc } from "drizzle-orm";
import { z } from "zod";
import { type DB, db as defaultDb, schema } from "@/lib/db/pool";
import { type AccessContext, assertPermission } from "@/lib/auth/permissions";
import { toDecimal } from "@/lib/finance";
import { labelSimilarity } from "@/lib/finance/document-match";
import {
  type MatchCandidate,
  autoMatches,
  MATCH_DAYS_AFTER_REPAIR,
  NAME_MIN_SIMILARITY,
  scoreCandidates,
} from "@/lib/maintenance/rules";
import { cost } from "@/lib/services/compliance/maintenance-commun";
import { getIssue } from "@/lib/services/compliance/maintenance-lecture";
import { MaintenanceError } from "@/lib/services/compliance/maintenance";
import { settleNotifications } from "@/lib/services/core/notification-center";
import { writeAudit } from "@/lib/services/core/audit";
import { unSeulGeste, dejaSaisi } from "@/lib/services/core/double-geste";
import { requireEstablishment } from "@/lib/services/core/scope";
import { motifSaisi } from "@/lib/format/motif";
import {
  type Tx,
  I,
  R,
  Q,
  P,
  parisDay,
  hasValidQuote,
  notifyApprovers,
  amountText,
  isUuid,
  optText,
  optDate,
  type UploadedDocument,
  takeDocument,
  checkAmounts,
  extractedJson,
  fillAmounts,
  readRepairer,
} from "@/lib/services/compliance/maintenance-repairs-commun";

/* ──────────────── Factures ──────────────── */

/** HT d'une facture Pennylane : montant hors taxes de la pièce, sinon somme des lignes lues ; null si inconnu (jamais déduit du TTC). */
export function pennylaneHt(raw: unknown, lines: { lineHt: string | null }[] | null): string | null {
  const o = (raw ?? {}) as Record<string, unknown>;
  for (const k of [
    "currency_amount_before_tax",
    "amount_before_tax",
    "total_before_tax",
    "currency_tax_exclusive_amount",
  ]) {
    const v = o[k];
    if ((typeof v === "string" || typeof v === "number") && /^-?\d+(\.\d+)?$/.test(String(v)))
      return toDecimal(String(v), "Montant HT").abs().toFixed(2);
  }
  if (lines?.length && lines.every((l) => l.lineHt !== null))
    return lines.reduce((s, l) => s.plus(toDecimal(l.lineHt!, "Ligne HT")), toDecimal("0")).toFixed(2);
  return null;
}

const recordAmounts = (r: { amount: string | null; raw: unknown; lines: { lineHt: string | null }[] | null }) => ({
  amountTtc: r.amount === null ? null : toDecimal(r.amount, "Montant").abs().toFixed(2),
  amountHt: pennylaneHt(r.raw, r.lines),
});

/** Une panne n'a qu'une facture active : relu sous verrou au moment d'écrire. */
const ALREADY_INVOICED =
  "Cette panne a déjà sa facture : détachez-la pour la remplacer. Un acompte ou un solde en plus s'ajoute depuis la fiche de l'équipement.";
const RECORD_TAKEN = "Cette facture Pennylane est déjà rattachée à une autre panne.";
export async function hasInvoice(dbx: DB | Tx, issueId: string) {
  const [active] = await dbx
    .select({ id: I.id })
    .from(I)
    .where(and(eq(I.issueId, issueId), isNull(I.cancelledAt)))
    .limit(1);
  return !!active;
}
/** Facture détachée : l'alerte « Facture rattachée », devenue fausse, s'éteint (C06-117). */
const settleInvoice = (tx: Tx, organizationId: string, issueId: string | null) =>
  issueId &&
  settleNotifications(tx, organizationId, { kinds: ["facture_rattachee"], href: `/maintenance/pannes/${issueId}` });
/** Pièces Pennylane déjà rattachées une fois (même détachées) : jamais reprises automatiquement. */
export async function usedRecordIds(dbx: DB | Tx, organizationId: string, activeOnly: boolean) {
  const rows = await dbx
    .select({ id: I.pennylaneRecordId })
    .from(I)
    .where(
      and(
        eq(I.organizationId, organizationId),
        isNotNull(I.pennylaneRecordId),
        activeOnly ? isNull(I.cancelledAt) : undefined,
      ),
    );
  return rows.map((r) => r.id!).filter(Boolean);
}

const numberKey = (n: string | null) => (n ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "");
/** Même facture : même numéro, et rien ne dit que ce sont deux réparateurs différents. */
const isSameInvoice = (
  a: { number: string | null; repairer: string | null },
  b: { number: string | null; repairer: string | null },
) =>
  !!numberKey(a.number) &&
  numberKey(a.number) === numberKey(b.number) &&
  (!a.repairer || !b.repairer || labelSimilarity(a.repairer, b.repairer) >= NAME_MIN_SIMILARITY);

/** Factures actives de l'établissement qui portent un numéro, avec l'équipement et la panne où elles sont comptées. */
const numberedInvoices = (dbx: DB | Tx, organizationId: string, establishmentId: string) =>
  dbx
    .select({
      id: I.id,
      number: I.invoiceNumber,
      repairer: I.repairer,
      equipmentName: schema.equipment.name,
      issueTitle: P.title,
    })
    .from(I)
    .innerJoin(schema.equipment, eq(schema.equipment.id, I.equipmentId))
    .leftJoin(P, eq(P.id, I.issueId))
    .where(
      and(
        eq(I.organizationId, organizationId),
        eq(I.establishmentId, establishmentId),
        isNull(I.cancelledAt),
        isNotNull(I.invoiceNumber),
      ),
    );

/**
 * La même facture est déjà comptée ailleurs (C06-228). Elle peut couvrir deux pannes : rien n'est refusé, mais la personne doit
 * savoir que son montant entre deux fois dans les coûts.
 */
export async function invoiceElsewhere(ctx: AccessContext, invoiceId: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "maintenance.manage");
  if (!isUuid(invoiceId)) return null;
  const [mine] = await dbx
    .select({ establishmentId: I.establishmentId, number: I.invoiceNumber, repairer: I.repairer })
    .from(I)
    .where(and(eq(I.id, invoiceId), eq(I.organizationId, ctx.organizationId)));
  if (!mine?.number) return null;
  await requireEstablishment(ctx, mine.establishmentId, dbx);
  const all = await numberedInvoices(dbx, ctx.organizationId, mine.establishmentId);
  return all.find((o) => o.id !== invoiceId && isSameInvoice(o, mine)) ?? null;
}

export async function pennylaneCandidates(
  dbx: DB | Tx,
  organizationId: string,
  establishmentId: string,
  exclude: string[],
): Promise<(MatchCandidate & { raw: unknown; lines: { lineHt: string | null }[] | null; amount: string | null })[]> {
  const rows = await dbx
    .select({
      id: R.id,
      thirdParty: R.thirdParty,
      label: R.label,
      number: R.number,
      date: R.date,
      amount: R.amount,
      raw: R.raw,
      lines: R.lines,
    })
    .from(R)
    .where(
      and(
        eq(R.organizationId, organizationId),
        eq(R.establishmentId, establishmentId),
        eq(R.kind, "supplier_invoice"),
        // Une facture archivée ou supprimée dans Pennylane n'est plus un coût : jamais rattachée seule (C19-114).
        sql`${R.raw}->>'archived_at' IS NULL`,
        // Un avoir arrive comme une facture de montant négatif : ce n'est pas le prix de la réparation (C06-081).
        sql`(${R.amount} IS NULL OR ${R.amount} >= 0)`,
        exclude.length ? notInArray(R.id, exclude) : undefined,
      ),
    )
    .orderBy(desc(R.date))
    .limit(2000);
  return rows.map((r) => ({ ...r, ...recordAmounts(r) }));
}

/**
 * Factures déjà rattachées, relues dans Pennylane : un montant complété ou corrigé suit (le HT arrive souvent avec les lignes,
 * après la première lecture), comme sa date, dont dépend le mois où elle compte, et son numéro (C06-285) ; une pièce archivée ou supprimée n'est plus une dépense et se détache, avec le motif (C06-096).
 */
async function followPennylane(organizationId: string, establishmentId: string, dbx: DB) {
  const rows = await dbx
    .select({
      id: I.id,
      issueId: I.issueId,
      amountHt: I.amountHt,
      amountTtc: I.amountTtc,
      repairer: I.repairer,
      invoiceNumber: I.invoiceNumber,
      invoiceDate: I.invoiceDate,
      thirdParty: R.thirdParty,
      number: R.number,
      date: R.date,
      amount: R.amount,
      raw: R.raw,
      lines: R.lines,
      gone: sql<boolean>`${R.raw}->>'archived_at' IS NOT NULL`,
    })
    .from(I)
    .innerJoin(R, eq(R.id, I.pennylaneRecordId))
    .where(and(eq(I.organizationId, organizationId), eq(I.establishmentId, establishmentId), isNull(I.cancelledAt)));
  const same = (a: string | null, b: string | null) =>
    a === null || b === null ? a === b : toDecimal(a, "Montant").eq(toDecimal(b, "Montant"));
  for (const r of rows) {
    const now = recordAmounts(r);
    // Ce qui n'est plus lisible n'efface pas ce qui est connu.
    const next = {
      amountHt: now.amountHt ?? r.amountHt,
      amountTtc: now.amountTtc ?? r.amountTtc,
      repairer: r.repairer ?? r.thirdParty,
      invoiceNumber: r.number ?? r.invoiceNumber,
      invoiceDate: r.date ?? r.invoiceDate,
    };
    const unchanged =
      same(next.amountHt, r.amountHt) &&
      same(next.amountTtc, r.amountTtc) &&
      (["repairer", "invoiceNumber", "invoiceDate"] as const).every((k) => next[k] === r[k]);
    if (!r.gone && unchanged) continue;
    const reason = "Facture archivée ou supprimée dans Pennylane";
    await dbx.transaction(async (tx) => {
      const [row] = await tx
        .update(I)
        .set(r.gone ? { cancelledAt: new Date(), cancelReason: reason } : next)
        .where(and(eq(I.id, r.id), isNull(I.cancelledAt)))
        .returning({ id: I.id });
      if (!row) return;
      if (r.gone) await settleInvoice(tx, organizationId, r.issueId);
      await writeAudit(tx, {
        organizationId,
        userId: null,
        action: r.gone ? "maintenance_invoice.detach" : "maintenance_invoice.update",
        entityType: "maintenance_invoice",
        entityId: r.id,
        before: r.gone
          ? null
          : {
              amountHt: r.amountHt,
              amountTtc: r.amountTtc,
              repairer: r.repairer,
              invoiceNumber: r.invoiceNumber,
              invoiceDate: r.invoiceDate,
            },
        after: r.gone ? { reason } : next,
      });
    });
  }
}

/**
 * Rattachement automatique (après chaque lecture Pennylane et à la validation d'un devis) : pour chaque panne de
 * l'établissement dont un devis est validé et qui n'a pas encore de facture, la facture Pennylane du même réparateur
 * dont le montant colle au devis (à 10 % près) est rattachée, seulement s'il n'y en a qu'une et qu'elle ne va qu'à une
 * seule panne. Une facture datée de plus de six mois après la réparation n'est que proposée. Sans personne connectée.
 */
export async function autoLinkInvoices(
  organizationId: string,
  establishmentId: string,
  now: Date = new Date(),
  dbx: DB = defaultDb,
): Promise<number> {
  await followPennylane(organizationId, establishmentId, dbx);
  const open = await dbx
    .select({
      quoteId: Q.id,
      issueId: Q.issueId,
      repairer: Q.repairer,
      amountHt: Q.amountHt,
      amountTtc: Q.amountTtc,
      receivedOn: Q.receivedOn,
      equipmentId: P.equipmentId,
      equipmentName: schema.equipment.name,
      title: P.title,
      resolvedAt: P.resolvedAt,
    })
    .from(Q)
    .innerJoin(P, eq(P.id, Q.issueId))
    .innerJoin(schema.equipment, eq(schema.equipment.id, P.equipmentId))
    .where(
      and(
        eq(Q.organizationId, organizationId),
        eq(Q.establishmentId, establishmentId),
        eq(Q.status, "valide"),
        sql`NOT EXISTS (SELECT 1 FROM maintenance_invoices mi WHERE mi.issue_id = ${Q.issueId} AND mi.cancelled_at IS NULL)`,
      ),
    );
  if (!open.length) return 0;
  let linked = 0;
  // Facture déjà déposée à la main sur une autre panne, puis arrivée dans Pennylane : la rattacher ici la compterait deux fois
  // et priverait cette panne de la sienne (C06-227). Elle reste proposée, une personne peut encore la choisir.
  const known = await numberedInvoices(dbx, organizationId, establishmentId);
  const all = (
    await pennylaneCandidates(dbx, organizationId, establishmentId, await usedRecordIds(dbx, organizationId, false))
  ).filter((c) => !known.some((k) => isSameInvoice(k, { number: c.number, repairer: c.thirdParty })));
  const matches = autoMatches(
    open.map((o) => {
      const until = o.resolvedAt && parisDay(new Date(o.resolvedAt.getTime() + MATCH_DAYS_AFTER_REPAIR * 86_400_000));
      return scoreCandidates(
        { repairer: o.repairer, amountHt: o.amountHt, amountTtc: o.amountTtc, from: o.receivedOn },
        until ? all.filter((c) => !c.date || c.date <= until) : all,
      );
    }),
  );
  for (const [n, o] of open.entries()) {
    const best = matches[n];
    if (!best) continue;
    const c = all.find((x) => x.id === best.candidate.id)!;
    const ok = await dbx.transaction(async (tx) => {
      await unSeulGeste(tx, `facture-panne:${o.issueId}`);
      // Relus une fois son tour venu : facture déposée, ou devis abandonné, pendant la recherche.
      if ((await hasInvoice(tx, o.issueId)) || !(await hasValidQuote(tx, o.issueId))) return false;
      const [row] = await tx
        .insert(I)
        .values({
          organizationId,
          establishmentId,
          equipmentId: o.equipmentId,
          issueId: o.issueId,
          quoteId: o.quoteId,
          source: "pennylane",
          pennylaneRecordId: c.id,
          kind: "reparation",
          repairer: c.thirdParty ?? o.repairer,
          invoiceNumber: c.number,
          invoiceDate: c.date ?? parisDay(now),
          amountHt: c.amountHt,
          amountTtc: c.amountTtc,
          auto: true,
          matchReason: best.reason,
        })
        .onConflictDoNothing()
        .returning({ id: I.id });
      if (!row) return false;
      await writeAudit(tx, {
        organizationId,
        userId: null,
        action: "maintenance_invoice.auto_link",
        entityType: "maintenance_invoice",
        entityId: row.id,
        after: {
          issueId: o.issueId,
          pennylaneRecordId: c.id,
          reason: best.reason,
          amountHt: c.amountHt,
          amountTtc: c.amountTtc,
        },
      });
      await notifyApprovers(tx, organizationId, establishmentId, null, {
        kind: "facture_rattachee",
        title: `Facture rattachée : ${o.equipmentName}`,
        body: `${c.thirdParty ?? o.repairer} · ${amountText(c.amountHt, c.amountTtc)} · ${best.reason}`,
        href: `/maintenance/pannes/${o.issueId}`,
      });
      return true;
    });
    if (ok) linked++;
  }
  return linked;
}

export const invoiceSchema = z.object({
  issueId: z
    .string()
    .optional()
    .nullable()
    .transform((v) => v || null)
    .refine((v) => v === null || isUuid(v), "Panne invalide"),
  equipmentId: z
    .string()
    .optional()
    .nullable()
    .transform((v) => v || null)
    .refine((v) => v === null || isUuid(v), "Équipement invalide"),
  kind: z.enum(["entretien", "reparation", "controle"]).optional().nullable(),
  pennylaneRecordId: z
    .string()
    .optional()
    .nullable()
    .transform((v) => v || null)
    .refine((v) => v === null || isUuid(v), "Facture Pennylane invalide"),
  repairer: optText(120),
  invoiceNumber: optText(80),
  invoiceDate: optDate,
  amountHt: cost,
  amountTtc: cost,
});

type InvoiceInput = z.output<typeof invoiceSchema>;
type InvoiceValues = Omit<
  typeof I.$inferInsert,
  "organizationId" | "establishmentId" | "equipmentId" | "issueId" | "quoteId" | "kind"
>;

/** Panne ou équipement que la facture concerne ; refus si la panne a déjà la sienne. */
async function invoiceTarget(ctx: AccessContext, d: InvoiceInput, dbx: DB) {
  let establishmentId: string,
    equipmentId: string,
    issueId: string | null = null,
    quoteId: string | null = null,
    label: string;
  if (d.issueId) {
    const issue = await getIssue(ctx, d.issueId, dbx);
    establishmentId = issue.establishmentId;
    equipmentId = issue.equipmentId;
    issueId = issue.id;
    label = issue.equipmentName;
    if (await hasInvoice(dbx, issue.id)) throw new MaintenanceError(ALREADY_INVOICED);
    const [valid] = await dbx
      .select({ id: Q.id })
      .from(Q)
      .where(and(eq(Q.issueId, issue.id), eq(Q.status, "valide")));
    quoteId = valid?.id ?? null;
  } else if (d.equipmentId) {
    const [e] = await dbx
      .select({
        id: schema.equipment.id,
        establishmentId: schema.equipment.establishmentId,
        name: schema.equipment.name,
      })
      .from(schema.equipment)
      .where(and(eq(schema.equipment.id, d.equipmentId), eq(schema.equipment.organizationId, ctx.organizationId)));
    if (!e) throw new MaintenanceError("Équipement introuvable.", { code: "introuvable" });
    await requireEstablishment(ctx, e.establishmentId, dbx);
    establishmentId = e.establishmentId;
    equipmentId = e.id;
    label = e.name;
  } else throw new MaintenanceError("Choisissez la panne ou l'équipement.");
  return { establishmentId, equipmentId, issueId, quoteId, label };
}

async function fromPennylane(
  ctx: AccessContext,
  recordId: string,
  establishmentId: string,
  today: string,
  dbx: DB,
): Promise<InvoiceValues> {
  const [r] = await dbx
    .select({
      id: R.id,
      thirdParty: R.thirdParty,
      number: R.number,
      date: R.date,
      amount: R.amount,
      raw: R.raw,
      lines: R.lines,
    })
    .from(R)
    .where(
      and(
        eq(R.id, recordId),
        eq(R.organizationId, ctx.organizationId),
        eq(R.establishmentId, establishmentId),
        eq(R.kind, "supplier_invoice"),
        sql`${R.raw}->>'archived_at' IS NULL`,
      ),
    );
  if (!r) throw new MaintenanceError("Facture Pennylane introuvable pour cet établissement.", { code: "introuvable" });
  if ((await usedRecordIds(dbx, ctx.organizationId, true)).includes(r.id)) throw new MaintenanceError(RECORD_TAKEN);
  if (r.amount !== null && toDecimal(r.amount, "Montant").isNegative())
    throw new MaintenanceError("Cette pièce Pennylane est un avoir, pas une facture : choisissez la facture.");
  const a = recordAmounts(r);
  if (!a.amountHt && !a.amountTtc) throw new MaintenanceError("Cette facture Pennylane n'a pas de montant.");
  return {
    source: "pennylane",
    pennylaneRecordId: r.id,
    repairer: r.thirdParty,
    invoiceNumber: r.number,
    invoiceDate: r.date ?? today,
    amountHt: a.amountHt,
    amountTtc: a.amountTtc,
    linkedBy: ctx.userId,
    matchReason: "Choisie dans les factures Pennylane",
  };
}

/** PDF ou photo déposés, ou montant saisi. */
async function fromFile(
  ctx: AccessContext,
  d: InvoiceInput,
  doc: UploadedDocument | null,
  { establishmentId, quoteId }: { establishmentId: string; quoteId: string | null },
  today: string,
  dbx: DB,
): Promise<InvoiceValues> {
  const file = await takeDocument(doc);
  const read = file?.read ?? null;
  // Même règle que pour une pièce Pennylane : un remboursement ne se compte pas comme une dépense (C06-126).
  if (read?.creditNote)
    throw new MaintenanceError("Ce document est un avoir, pas une facture : déposez la facture de la réparation.");
  // Le prix du devis entrait dans les coûts, et la vraie facture était refusée ensuite (C06-470).
  if (read?.paper === "devis")
    throw new MaintenanceError("Ce PDF est un devis, pas une facture : ajoutez-le dans les devis de la panne.");
  const { amountHt, amountTtc } = fillAmounts(d, read);
  if (!amountHt && !amountTtc) {
    throw new MaintenanceError(
      file
        ? file.mime === "application/pdf"
          ? "Montant introuvable dans le PDF : saisissez le montant de la facture."
          : "Une photo n'est pas lue automatiquement : saisissez le montant de la facture."
        : "Indiquez le montant de la facture ou déposez le PDF.",
    );
  }
  checkAmounts(amountHt, amountTtc);
  const invoiceDate = d.invoiceDate ?? (read?.date && read.date <= today ? read.date : today);
  if (invoiceDate > today) throw new MaintenanceError("La facture ne peut pas être datée dans le futur.");
  let repairer = d.repairer ?? (await readRepairer(read, ctx.organizationId, establishmentId, dbx));
  if (!repairer && quoteId)
    repairer = (await dbx.select({ repairer: Q.repairer }).from(Q).where(eq(Q.id, quoteId)))[0]?.repairer ?? null;
  return {
    source: file ? "document" : "saisie",
    repairer,
    invoiceNumber: d.invoiceNumber ?? read?.number ?? null,
    invoiceDate,
    amountHt,
    amountTtc,
    document: file?.bytes ?? null,
    documentMime: file?.mime ?? null,
    documentName: file?.name ?? null,
    extracted: extractedJson(read),
    linkedBy: ctx.userId,
  };
}

/**
 * Rattache une facture à une panne (ou à un équipement pour un entretien) : facture Pennylane choisie dans les
 * propositions, PDF déposé (lu automatiquement) ou montant saisi. Une panne n'a qu'une facture active.
 */
export async function attachInvoice(
  ctx: AccessContext,
  input: z.input<typeof invoiceSchema>,
  doc: UploadedDocument | null,
  now: Date = new Date(),
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "maintenance.manage");
  const d = invoiceSchema.parse(input);
  const today = parisDay(now);
  const target = await invoiceTarget(ctx, d, dbx);
  const { establishmentId, equipmentId, issueId, quoteId, label } = target;
  const kind = issueId ? "reparation" : (d.kind ?? "entretien");

  const values = d.pennylaneRecordId
    ? await fromPennylane(ctx, d.pennylaneRecordId, establishmentId, today, dbx)
    : await fromFile(ctx, d, doc, target, today, dbx);
  // Ni saisie ni lue : le jour même est noté, et la personne doit le savoir, car le mois de la dépense en dépend (C06-471).
  const lue = (values.extracted as { date?: string | null } | null | undefined)?.date;
  const dateMissing = !d.pennylaneRecordId && !d.invoiceDate && !(lue && lue <= today);
  const row = await dbx.transaction(async (tx) => {
    // Double appui, ou deux personnes à la fois : une seule facture par panne, vérifié une fois son tour venu.
    const { extracted, ...typed } = values;
    const saisie = {
      ...typed,
      organizationId: ctx.organizationId,
      establishmentId,
      equipmentId,
      issueId,
      quoteId,
      kind,
    };
    const sujet = issueId ? `facture-panne:${issueId}` : `facture-equipement:${equipmentId}`;
    const deja = await dejaSaisi(tx, I, sujet, { ...saisie, cancelledAt: null });
    if (deja) return deja;
    if (issueId && (await hasInvoice(tx, issueId))) throw new MaintenanceError(ALREADY_INVOICED);
    if (values.pennylaneRecordId) {
      await unSeulGeste(tx, `facture-pennylane:${values.pennylaneRecordId}`);
      if ((await usedRecordIds(tx, ctx.organizationId, true)).includes(values.pennylaneRecordId))
        throw new MaintenanceError(RECORD_TAKEN);
    }
    const [row] = await tx
      .insert(I)
      .values({ ...saisie, extracted })
      .returning({
        id: I.id,
        amountHt: I.amountHt,
        amountTtc: I.amountTtc,
        source: I.source,
        invoiceDate: I.invoiceDate,
      });
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "maintenance_invoice.attach",
      entityType: "maintenance_invoice",
      entityId: row!.id,
      after: {
        issueId,
        equipmentId,
        source: values.source,
        pennylaneRecordId: values.pennylaneRecordId ?? null,
        amountHt: values.amountHt,
        amountTtc: values.amountTtc,
      },
    });
    if (issueId) {
      await notifyApprovers(tx, ctx.organizationId, establishmentId, ctx.userId, {
        kind: "facture_rattachee",
        title: `Facture rattachée : ${label}`,
        body: `${values.repairer ?? "Réparateur"} · ${amountText(values.amountHt ?? null, values.amountTtc ?? null)}`,
        href: `/maintenance/pannes/${issueId}`,
      });
    }
    return row!;
  });
  return { ...row, dateMissing };
}

/** Détache une facture (mauvaise pièce) : elle reste visible avec le motif et n'est plus jamais rattachée automatiquement. */
export async function detachInvoice(ctx: AccessContext, id: string, reason: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "maintenance.manage");
  const why = motifSaisi(reason);
  if (why.length < 3) throw new MaintenanceError("Indiquez pourquoi la facture est détachée.");
  if (!isUuid(id)) throw new MaintenanceError("Facture introuvable.", { code: "introuvable" });
  const [r] = await dbx
    .select({ id: I.id, establishmentId: I.establishmentId, cancelledAt: I.cancelledAt, issueId: I.issueId })
    .from(I)
    .where(and(eq(I.id, id), eq(I.organizationId, ctx.organizationId)));
  if (!r) throw new MaintenanceError("Facture introuvable.", { code: "introuvable" });
  await requireEstablishment(ctx, r.establishmentId, dbx);
  if (r.cancelledAt) throw new MaintenanceError("Déjà détachée.");
  await dbx.transaction(async (tx) => {
    const [done] = await tx
      .update(I)
      .set({ cancelledAt: new Date(), cancelledBy: ctx.userId, cancelReason: why.slice(0, 300) })
      .where(and(eq(I.id, id), isNull(I.cancelledAt)))
      .returning({ id: I.id });
    if (!done) throw new MaintenanceError("Déjà détachée.");
    await settleInvoice(tx, ctx.organizationId, r.issueId);
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "maintenance_invoice.detach",
      entityType: "maintenance_invoice",
      entityId: id,
      after: { reason: why },
    });
  });
}
