/**
 * Cycle complet d'une panne (v0.158) : devis du réparateur (PDF lu automatiquement ou montant saisi) validé ou refusé par
 * la direction, facture rattachée automatiquement (Pennylane : même réparateur et montant proche du devis validé),
 * déposée en PDF ou saisie, et tableau des coûts de réparation et d'entretien par mois, par équipement et par réparateur.
 * Montants en Decimal ; rien n'est jamais renvoyé vers Pennylane (comptabilité officielle).
 */
import { pluriel } from "@/lib/format/pluriel";
import { and, desc, eq, inArray, isNotNull, isNull, ne, notInArray, sql } from "drizzle-orm";
import { z } from "zod";
import { isCalendarDay } from "@/lib/format/date-heure";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { PermissionDeniedError, assertPermission, hasPermission, type AccessContext } from "@/lib/auth/permissions";
import { toDecimal } from "@/lib/finance";
import type { Figure } from "@/lib/finance/data-status";
import { DOCUMENT_MAX_BYTES, readRepairDocument, sniffDocumentMime } from "@/lib/maintenance/document-reader";
import type { ReadDocument } from "@/lib/maintenance/invoice-text";
import {
  MATCH_DAYS_AFTER_REPAIR,
  autoMatches,
  buildCostReport,
  htKnown,
  issueStage,
  kindOfIntervention,
  scoreCandidates,
  shareOfRevenue,
  type CostLine,
  type MatchCandidate,
} from "@/lib/maintenance/rules";
import { MaintenanceError, billedVisit, cost, getIssue } from "@/lib/services/compliance/maintenance";
import { dispatchNotification, membersWith, settleNotifications } from "@/lib/services/core/notification-center";
import { getOperatingResult } from "@/lib/services/steering/reporting";
import { writeAudit } from "@/lib/services/core/audit";
import { dejaSaisi, unSeulGeste } from "@/lib/services/core/double-geste";
import { requireEstablishment } from "@/lib/services/core/scope";
import { motifSaisi } from "@/lib/format/motif";

type Tx = Parameters<Parameters<DB["transaction"]>[0]>[0];
const Q = schema.maintenanceQuotes,
  I = schema.maintenanceInvoices,
  P = schema.maintenanceIssues,
  V = schema.maintenanceInterventions,
  R = schema.pennylaneRecords;
const isUuid = (v: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
const parisDay = (d: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Paris" }).format(d);
const optText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .optional()
    .nullable()
    .transform((v) => v || null);
const optDate = z
  .string()
  .optional()
  .nullable()
  .transform((v) => v || null)
  .refine((v) => v === null || isCalendarDay(v), "Date incomplète : choisissez le jour, le mois et l'année.");
const eur = (v: string | null) => (v === null ? null : `${toDecimal(v, "Montant").toFixed(2).replace(".", ",")} €`);
const amountText = (ht: string | null, ttc: string | null) =>
  [ht && `${eur(ht)} HT`, ttc && `${eur(ttc)} TTC`].filter(Boolean).join(" · ");

export interface UploadedDocument {
  bytes: Uint8Array;
  name: string | null;
}

/** Contrôle du fichier déposé (PDF ou photo, 4,5 Mo) et lecture automatique des montants (PDF seulement). */
async function takeDocument(doc: UploadedDocument | null) {
  if (!doc || !doc.bytes.length) return null;
  if (doc.bytes.length > DOCUMENT_MAX_BYTES) throw new MaintenanceError("Document trop lourd : 4,5 Mo au maximum.");
  const mime = sniffDocumentMime(doc.bytes);
  if (!mime) throw new MaintenanceError("Le document doit être un PDF ou une photo (JPEG, PNG, WebP).");
  const read = await readRepairDocument(doc.bytes, mime);
  return {
    bytes: Buffer.from(doc.bytes),
    mime,
    name: (doc.name ?? "").replace(/[^\p{L}\p{N} ._()-]/gu, "").slice(0, 120) || null,
    read,
  };
}

/** HT au-dessus du TTC : les deux montants sont inversés ou l'un est faux (C06-083). Le coût HT de l'année en dépend. */
function checkAmounts(amountHt: string | null, amountTtc: string | null) {
  if (amountHt && amountTtc && toDecimal(amountHt, "Montant HT").gt(toDecimal(amountTtc, "Montant TTC")))
    throw new MaintenanceError("Le montant HT dépasse le montant TTC : vérifiez les deux montants.");
}

const extractedJson = (r: ReadDocument | null | undefined) => (r ? { ...r } : null);

/* ──────────────── Notifications ──────────────── */

async function notifyApprovers(
  tx: Tx | DB,
  organizationId: string,
  establishmentId: string,
  except: string | null,
  n: { kind: string; title: string; body: string; href: string },
) {
  const to = await membersWith(tx, organizationId, "maintenance.approve", establishmentId, except);
  if (to.length) await dispatchNotification(tx, organizationId, to, { category: "maintenance", establishmentId, ...n });
}

/** Un devis arrive ou est retenu : la panne encore « ouverte » passe « prise en charge », et le journal le garde. */
async function takenInCharge(tx: Tx, ctx: AccessContext, issueId: string) {
  const [row] = await tx
    .update(P)
    .set({ status: "en_cours" })
    .where(and(eq(P.id, issueId), eq(P.organizationId, ctx.organizationId), eq(P.status, "ouvert")))
    .returning({ id: P.id });
  if (!row) return;
  await writeAudit(tx, {
    organizationId: ctx.organizationId,
    userId: ctx.userId,
    action: "maintenance_issue.status",
    entityType: "maintenance_issue",
    entityId: issueId,
    before: { status: "ouvert" },
    after: { status: "en_cours" },
  });
}

/* ──────────────── Devis ──────────────── */

/** Motif écrit sur les devis écartés parce qu'un autre a été retenu : ils redeviennent à valider si celui-ci ne tient plus. */
const OTHER_CHOSEN = "Autre devis retenu";
async function hasValidQuote(tx: DB | Tx, issueId: string) {
  const [v] = await tx
    .select({ id: Q.id })
    .from(Q)
    .where(and(eq(Q.issueId, issueId), eq(Q.status, "valide")))
    .limit(1);
  return !!v;
}

/** Panne relue et tenue dans l'opération (C12-044) : réparée pendant que la page était ouverte, plus de devis à décider. */
async function pasEncoreReparee(tx: Tx, issueId: string) {
  const [p] = await tx.select({ status: P.status }).from(P).where(eq(P.id, issueId)).for("no key update");
  if (p?.status === "resolu") throw new MaintenanceError("Cette panne est déjà réparée.");
}

export const quoteSchema = z.object({
  issueId: z.string().uuid("Panne invalide"),
  repairer: optText(120),
  quoteRef: optText(80),
  receivedOn: optDate,
  amountHt: cost,
  amountTtc: cost,
  note: optText(1000),
});

/**
 * Ajoute le devis d'un réparateur à une panne. Un PDF déposé est lu : montants, numéro et date trouvés remplissent ce qui
 * n'a pas été saisi (la saisie l'emporte toujours). Sans montant lisible ni saisi, rien n'est enregistré.
 */
export async function addQuote(
  ctx: AccessContext,
  input: z.input<typeof quoteSchema>,
  doc: UploadedDocument | null,
  now: Date = new Date(),
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "maintenance.manage");
  const d = quoteSchema.parse(input);
  const issue = await getIssue(ctx, d.issueId, dbx);
  if (issue.status === "resolu") throw new MaintenanceError("Cette panne est déjà réparée.");
  const file = await takeDocument(doc);
  const read = file?.read ?? null;
  const [eqp] = await dbx
    .select({ partner: schema.equipment.servicePartner })
    .from(schema.equipment)
    .where(eq(schema.equipment.id, issue.equipmentId));
  const repairer = d.repairer ?? read?.seller ?? eqp?.partner ?? null;
  if (!repairer) throw new MaintenanceError("Indiquez le nom du réparateur.");
  const amountHt = d.amountHt ?? read?.totalHt ?? null;
  const amountTtc = d.amountTtc ?? (d.amountHt ? null : (read?.totalTtc ?? null));
  if (!amountHt && !amountTtc) {
    throw new MaintenanceError(
      file
        ? file.mime === "application/pdf"
          ? "Montant introuvable dans le PDF : saisissez le montant du devis."
          : "Une photo n'est pas lue automatiquement : saisissez le montant du devis."
        : "Indiquez le montant du devis ou déposez le PDF.",
    );
  }
  checkAmounts(amountHt, amountTtc);
  const today = parisDay(now);
  const receivedOn = d.receivedOn ?? (read?.date && read.date <= today ? read.date : today);
  if (receivedOn > today) throw new MaintenanceError("Le devis ne peut pas être daté dans le futur.");
  return dbx.transaction(async (tx) => {
    const saisie = {
      organizationId: ctx.organizationId,
      establishmentId: issue.establishmentId,
      issueId: issue.id,
      repairer,
      quoteRef: d.quoteRef ?? read?.number ?? null,
      receivedOn,
      amountHt,
      amountTtc,
      note: d.note,
      documentMime: file?.mime ?? null,
      documentName: file?.name ?? null,
      // Le fichier compte aussi (C12-034) : au téléphone, toutes les photos s'appellent « image.jpg ».
      document: file?.bytes ?? null,
      createdBy: ctx.userId,
    };
    const deja = await dejaSaisi(tx, Q, `devis:${issue.id}`, { ...saisie, status: "a_valider" });
    if (deja) return { id: deja.id, repairer, amountHt, amountTtc, read };
    await pasEncoreReparee(tx, issue.id);
    // Page restée ouverte pendant qu'un devis était validé : celui-ci ne pourrait plus jamais être décidé.
    if (await hasValidQuote(tx, issue.id))
      throw new MaintenanceError(
        "Un devis est déjà validé pour cette panne : la direction doit d'abord indiquer qu'il ne tient plus.",
      );
    const [row] = await tx
      .insert(Q)
      .values({ ...saisie, extracted: extractedJson(read) })
      .returning({ id: Q.id });
    await takenInCharge(tx, ctx, issue.id);
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "maintenance_quote.create",
      entityType: "maintenance_quote",
      entityId: row!.id,
      after: {
        issueId: issue.id,
        repairer,
        amountHt,
        amountTtc,
        document: !!file,
        read: read ? { method: read.method, totalHt: read.totalHt, totalTtc: read.totalTtc } : null,
      },
    });
    await notifyApprovers(tx, ctx.organizationId, issue.establishmentId, ctx.userId, {
      kind: "devis_a_valider",
      title: `Devis à valider : ${issue.equipmentName}`,
      body: `${repairer} · ${amountText(amountHt, amountTtc)} · ${issue.title}`,
      href: `/maintenance/pannes/${issue.id}`,
    });
    return { id: row!.id, repairer, amountHt, amountTtc, read };
  });
}

async function loadQuote(ctx: AccessContext, id: string, dbx: DB) {
  if (!isUuid(id)) throw new MaintenanceError("Devis introuvable.", { code: "introuvable" });
  const [q] = await dbx
    .select({
      id: Q.id,
      establishmentId: Q.establishmentId,
      issueId: Q.issueId,
      status: Q.status,
      repairer: Q.repairer,
      amountHt: Q.amountHt,
      amountTtc: Q.amountTtc,
      createdBy: Q.createdBy,
    })
    .from(Q)
    .where(and(eq(Q.id, id), eq(Q.organizationId, ctx.organizationId)));
  if (!q) throw new MaintenanceError("Devis introuvable.", { code: "introuvable" });
  await requireEstablishment(ctx, q.establishmentId, dbx);
  return q;
}

/**
 * Validation (ou refus) d'un devis par la direction. Valider un devis refuse les autres devis en attente de la même panne ;
 * la facture Pennylane du réparateur est aussitôt recherchée (elle peut être déjà arrivée).
 */
export async function decideQuote(
  ctx: AccessContext,
  input: { id: string; decision: string; note?: string | null },
  now: Date = new Date(),
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "maintenance.approve");
  const decision = z.enum(["valide", "refuse"], { message: "Décision invalide" }).parse(input.decision);
  const q = await loadQuote(ctx, input.id, dbx);
  if (q.status !== "a_valider") throw new MaintenanceError("Ce devis a déjà été traité.");
  const issue = await getIssue(ctx, q.issueId, dbx);
  if (issue.status === "resolu") throw new MaintenanceError("Cette panne est déjà réparée.");
  const note = input.note?.trim().slice(0, 500) || null;
  if (decision === "refuse" && !note)
    throw new MaintenanceError("Indiquez pourquoi le devis est refusé (le réparateur pourra en refaire un).");
  await dbx.transaction(async (tx) => {
    // Deux devis de la même panne validés au même moment : le second voit le premier (C12-018).
    await unSeulGeste(tx, `devis:${q.issueId}`);
    await pasEncoreReparee(tx, q.issueId);
    if (decision === "valide") {
      if (await hasValidQuote(tx, q.issueId))
        throw new MaintenanceError("Un autre devis est déjà validé pour cette panne.");
    }
    const [row] = await tx
      .update(Q)
      .set({ status: decision, decidedBy: ctx.userId, decidedAt: now, decisionNote: note })
      .where(and(eq(Q.id, q.id), eq(Q.status, "a_valider")))
      .returning({ id: Q.id });
    if (!row) throw new MaintenanceError("Ce devis a déjà été traité.");
    if (decision === "valide") {
      const others = await tx
        .update(Q)
        .set({ status: "refuse", decidedBy: ctx.userId, decidedAt: now, decisionNote: OTHER_CHOSEN })
        .where(and(eq(Q.issueId, q.issueId), eq(Q.status, "a_valider")))
        .returning({ id: Q.id, repairer: Q.repairer, createdBy: Q.createdBy });
      for (const o of others) {
        await writeAudit(tx, {
          organizationId: ctx.organizationId,
          userId: ctx.userId,
          action: "maintenance_quote.reject",
          entityType: "maintenance_quote",
          entityId: o.id,
          before: { status: "a_valider" },
          after: { status: "refuse", note: OTHER_CHOSEN },
        });
      }
      // Qui a apporté un devis écarté l'apprend aussi ; l'auteur du devis retenu reçoit déjà son propre message.
      const told = new Set([ctx.userId, q.createdBy]);
      for (const by of new Set(others.map((o) => o.createdBy))) {
        if (told.has(by)) continue;
        await dispatchNotification(tx, ctx.organizationId, [by], {
          category: "maintenance",
          kind: "devis_decide",
          title: `Devis refusé : ${issue.equipmentName}`,
          body: `${others
            .filter((o) => o.createdBy === by)
            .map((o) => o.repairer)
            .join(", ")} · ${OTHER_CHOSEN}`,
          establishmentId: q.establishmentId,
          href: `/maintenance/pannes/${issue.id}`,
        });
      }
      await takenInCharge(tx, ctx, q.issueId);
    }
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: `maintenance_quote.${decision === "valide" ? "approve" : "reject"}`,
      entityType: "maintenance_quote",
      entityId: q.id,
      before: { status: q.status },
      after: { status: decision, note },
    });
    await settleQuotes(tx, ctx.organizationId, q.issueId);
    if (q.createdBy !== ctx.userId) {
      await dispatchNotification(tx, ctx.organizationId, [q.createdBy], {
        category: "maintenance",
        kind: "devis_decide",
        title: `Devis ${decision === "valide" ? "validé" : "refusé"} : ${issue.equipmentName}`,
        body: `${q.repairer} · ${amountText(q.amountHt, q.amountTtc)}${note ? ` · ${note}` : ""}`,
        establishmentId: q.establishmentId,
        stillAt: q.establishmentId,
        href: `/maintenance/pannes/${issue.id}`,
      });
    }
  });
  if (decision === "valide") await autoLinkInvoices(ctx.organizationId, q.establishmentId, now, dbx);
}

/**
 * Un devis validé ne tient plus : validé par erreur, réparateur qui renonce, ou réparation finalement sans facture. Il est
 * refusé avec le motif. Tant que la panne n'est pas réparée, les devis écartés à cause de lui redeviennent à valider.
 */
export async function releaseQuote(
  ctx: AccessContext,
  input: { id: string; reason: string },
  now: Date = new Date(),
  dbx: DB = defaultDb,
): Promise<{ reopened: number }> {
  assertPermission(ctx, "maintenance.approve");
  const why = motifSaisi(input.reason).slice(0, 500);
  if (why.length < 3) throw new MaintenanceError("Indiquez pourquoi ce devis ne tient plus.");
  const q = await loadQuote(ctx, input.id, dbx);
  const issue = await getIssue(ctx, q.issueId, dbx);
  return dbx.transaction(async (tx) => {
    await unSeulGeste(tx, `devis:${q.issueId}`);
    await unSeulGeste(tx, `facture-panne:${q.issueId}`);
    if (await hasInvoice(tx, q.issueId))
      throw new MaintenanceError("Cette panne a déjà sa facture : détachez-la d'abord si ce n'est pas la bonne.");
    const [row] = await tx
      .update(Q)
      .set({ status: "refuse", decidedBy: ctx.userId, decidedAt: now, decisionNote: why })
      .where(and(eq(Q.id, q.id), eq(Q.status, "valide")))
      .returning({ id: Q.id });
    if (!row) throw new MaintenanceError("Ce devis n'est plus validé.");
    // Panne relue ici : réparée pendant que cette page était ouverte, ses autres devis ne redeviennent pas à valider.
    const [live] = await tx.select({ status: P.status }).from(P).where(eq(P.id, q.issueId)).for("no key update");
    const back =
      live?.status === "resolu"
        ? []
        : await tx
            .update(Q)
            .set({ status: "a_valider", decidedBy: null, decidedAt: null, decisionNote: null })
            .where(and(eq(Q.issueId, q.issueId), eq(Q.status, "refuse"), eq(Q.decisionNote, OTHER_CHOSEN)))
            .returning({ id: Q.id });
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "maintenance_quote.undo",
      entityType: "maintenance_quote",
      entityId: q.id,
      before: { status: "valide" },
      after: { status: "refuse", note: why, reopened: back.map((b) => b.id) },
    });
    if (q.createdBy !== ctx.userId) {
      await dispatchNotification(tx, ctx.organizationId, [q.createdBy], {
        category: "maintenance",
        kind: "devis_decide",
        title: `Devis abandonné : ${issue.equipmentName}`,
        body: `${q.repairer} · ${why}`,
        establishmentId: q.establishmentId,
        href: `/maintenance/pannes/${issue.id}`,
      });
    }
    return { reopened: back.length };
  });
}

/**
 * Devis saisi avec une erreur : qui suit la panne le retire avant la décision, puis en remet un juste. Il reste visible avec le
 * motif (C06-097). Avant, seule la direction pouvait l'écarter, en le « refusant ».
 */
export async function withdrawQuote(
  ctx: AccessContext,
  input: { id: string; reason: string },
  now: Date = new Date(),
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "maintenance.manage");
  const why = motifSaisi(input.reason).slice(0, 480);
  if (why.length < 3) throw new MaintenanceError("Indiquez pourquoi ce devis est retiré.");
  const q = await loadQuote(ctx, input.id, dbx);
  const note = `Retiré : ${why}`;
  await dbx.transaction(async (tx) => {
    await unSeulGeste(tx, `devis:${q.issueId}`);
    const [row] = await tx
      .update(Q)
      .set({ status: "refuse", decidedBy: ctx.userId, decidedAt: now, decisionNote: note })
      .where(and(eq(Q.id, q.id), eq(Q.status, "a_valider")))
      .returning({ id: Q.id });
    if (!row) throw new MaintenanceError("Ce devis a déjà été traité.");
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "maintenance_quote.withdraw",
      entityType: "maintenance_quote",
      entityId: q.id,
      before: { status: "a_valider" },
      after: { status: "refuse", note },
    });
    await settleQuotes(tx, ctx.organizationId, q.issueId);
  });
}

/** Plus aucun devis à décider pour cette panne : l'alerte « Devis à valider » s'éteint. */
async function settleQuotes(tx: Tx, organizationId: string, issueId: string) {
  const [waiting] = await tx
    .select({ id: Q.id })
    .from(Q)
    .where(and(eq(Q.issueId, issueId), eq(Q.status, "a_valider")))
    .limit(1);
  if (!waiting)
    await settleNotifications(tx, organizationId, {
      kinds: ["devis_a_valider"],
      href: `/maintenance/pannes/${issueId}`,
    });
}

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
async function hasInvoice(dbx: DB | Tx, issueId: string) {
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
async function usedRecordIds(dbx: DB | Tx, organizationId: string, activeOnly: boolean) {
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

async function pennylaneCandidates(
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
 * après la première lecture) ; une pièce archivée ou supprimée n'est plus une dépense et se détache, avec le motif (C06-096).
 */
async function followPennylane(organizationId: string, establishmentId: string, dbx: DB) {
  const rows = await dbx
    .select({
      id: I.id,
      issueId: I.issueId,
      amountHt: I.amountHt,
      amountTtc: I.amountTtc,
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
    // Un montant qui n'est plus lisible n'efface pas celui qui est connu.
    const next = { amountHt: now.amountHt ?? r.amountHt, amountTtc: now.amountTtc ?? r.amountTtc };
    if (!r.gone && same(next.amountHt, r.amountHt) && same(next.amountTtc, r.amountTtc)) continue;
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
        before: r.gone ? null : { amountHt: r.amountHt, amountTtc: r.amountTtc },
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
  const all = await pennylaneCandidates(
    dbx,
    organizationId,
    establishmentId,
    await usedRecordIds(dbx, organizationId, false),
  );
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
  const kind = issueId ? "reparation" : (d.kind ?? "entretien");

  let values: Omit<
    typeof I.$inferInsert,
    "organizationId" | "establishmentId" | "equipmentId" | "issueId" | "quoteId" | "kind"
  >;
  if (d.pennylaneRecordId) {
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
          eq(R.id, d.pennylaneRecordId),
          eq(R.organizationId, ctx.organizationId),
          eq(R.establishmentId, establishmentId),
          eq(R.kind, "supplier_invoice"),
          sql`${R.raw}->>'archived_at' IS NULL`,
        ),
      );
    if (!r)
      throw new MaintenanceError("Facture Pennylane introuvable pour cet établissement.", { code: "introuvable" });
    if ((await usedRecordIds(dbx, ctx.organizationId, true)).includes(r.id)) throw new MaintenanceError(RECORD_TAKEN);
    if (r.amount !== null && toDecimal(r.amount, "Montant").isNegative())
      throw new MaintenanceError("Cette pièce Pennylane est un avoir, pas une facture : choisissez la facture.");
    const a = recordAmounts(r);
    if (!a.amountHt && !a.amountTtc) throw new MaintenanceError("Cette facture Pennylane n'a pas de montant.");
    values = {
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
  } else {
    const file = await takeDocument(doc);
    const read = file?.read ?? null;
    // Même règle que pour une pièce Pennylane : un remboursement ne se compte pas comme une dépense (C06-126).
    if (read?.creditNote)
      throw new MaintenanceError("Ce document est un avoir, pas une facture : déposez la facture de la réparation.");
    const amountHt = d.amountHt ?? read?.totalHt ?? null;
    const amountTtc = d.amountTtc ?? (d.amountHt ? null : (read?.totalTtc ?? null));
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
    let repairer = d.repairer ?? read?.seller ?? null;
    if (!repairer && quoteId)
      repairer = (await dbx.select({ repairer: Q.repairer }).from(Q).where(eq(Q.id, quoteId)))[0]?.repairer ?? null;
    values = {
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
  return dbx.transaction(async (tx) => {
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
    if (deja) return { id: deja.id, amountHt: deja.amountHt, amountTtc: deja.amountTtc, source: deja.source };
    if (issueId && (await hasInvoice(tx, issueId))) throw new MaintenanceError(ALREADY_INVOICED);
    if (values.pennylaneRecordId) {
      await unSeulGeste(tx, `facture-pennylane:${values.pennylaneRecordId}`);
      if ((await usedRecordIds(tx, ctx.organizationId, true)).includes(values.pennylaneRecordId))
        throw new MaintenanceError(RECORD_TAKEN);
    }
    const [row] = await tx
      .insert(I)
      .values({ ...saisie, extracted })
      .returning({ id: I.id, amountHt: I.amountHt, amountTtc: I.amountTtc, source: I.source });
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

/* ──────────────── Lecture ──────────────── */

const quoteCols = {
  id: Q.id,
  repairer: Q.repairer,
  quoteRef: Q.quoteRef,
  receivedOn: Q.receivedOn,
  amountHt: Q.amountHt,
  amountTtc: Q.amountTtc,
  note: Q.note,
  status: Q.status,
  decidedAt: Q.decidedAt,
  decisionNote: Q.decisionNote,
  extracted: Q.extracted,
  documentName: Q.documentName,
  hasDocument: sql<boolean>`${Q.document} IS NOT NULL`,
  createdAt: Q.createdAt,
};
const invoiceCols = {
  id: I.id,
  issueId: I.issueId,
  equipmentId: I.equipmentId,
  source: I.source,
  kind: I.kind,
  repairer: I.repairer,
  invoiceNumber: I.invoiceNumber,
  invoiceDate: I.invoiceDate,
  amountHt: I.amountHt,
  amountTtc: I.amountTtc,
  auto: I.auto,
  matchReason: I.matchReason,
  extracted: I.extracted,
  documentName: I.documentName,
  hasDocument: sql<boolean>`${I.document} IS NOT NULL`,
  cancelledAt: I.cancelledAt,
  cancelReason: I.cancelReason,
  createdAt: I.createdAt,
};

/** Devis, factures et coûts : direction, responsables et lecture administrative, jamais un simple signalement d'équipe. */
export const seesRepairCosts = (ctx: AccessContext) =>
  hasPermission(ctx, "maintenance.manage") ||
  hasPermission(ctx, "maintenance.approve") ||
  hasPermission(ctx, "compliance.view");

/** Devis, factures, propositions de factures Pennylane et étape d'une panne. */
export async function issueRepairs(ctx: AccessContext, issueId: string, dbx: DB = defaultDb) {
  const issue = await getIssue(ctx, issueId, dbx);
  const [quotes, invoices] = await Promise.all([
    dbx
      .select({ ...quoteCols, decidedBy: schema.users.displayName })
      .from(Q)
      .leftJoin(schema.users, eq(schema.users.id, Q.decidedBy))
      .where(eq(Q.issueId, issue.id))
      .orderBy(desc(Q.createdAt)),
    dbx.select(invoiceCols).from(I).where(eq(I.issueId, issue.id)).orderBy(desc(I.createdAt)),
  ]);
  const active = invoices.filter((i) => !i.cancelledAt);
  const validated = quotes.find((q) => q.status === "valide") ?? null;
  // Propositions : factures Pennylane du réparateur (devis validé, dernier devis, visite notée, sinon dépanneur de l'équipement).
  let suggestions: {
    id: string;
    thirdParty: string | null;
    number: string | null;
    date: string | null;
    amountHt: string | null;
    amountTtc: string | null;
    amountOk: boolean;
    reason: string;
  }[] = [];
  if (!active.length && hasPermission(ctx, "maintenance.manage")) {
    const [eqp] = await dbx
      .select({ partner: schema.equipment.servicePartner })
      .from(schema.equipment)
      .where(eq(schema.equipment.id, issue.equipmentId));
    const ref = validated ?? quotes[0] ?? null;
    // Sans devis, la société de la visite notée sur cette panne est la meilleure piste (C06-132).
    const [visit] = ref
      ? []
      : await dbx
          .select({ provider: V.provider })
          .from(V)
          .where(
            and(
              eq(V.organizationId, ctx.organizationId),
              eq(V.issueId, issue.id),
              isNull(V.cancelledAt),
              isNotNull(V.provider),
            ),
          )
          .orderBy(desc(V.performedOn), desc(V.createdAt))
          .limit(1);
    const repairer = ref?.repairer ?? visit?.provider ?? eqp?.partner ?? null;
    if (repairer) {
      const pool = await pennylaneCandidates(
        dbx,
        ctx.organizationId,
        issue.establishmentId,
        await usedRecordIds(dbx, ctx.organizationId, true),
      );
      const from = ref?.receivedOn ?? parisDay(issue.reportedAt);
      suggestions = scoreCandidates(
        { repairer, amountHt: ref?.amountHt ?? null, amountTtc: ref?.amountTtc ?? null, from },
        pool,
      )
        .slice(0, 5)
        .map((s) => ({
          id: s.candidate.id,
          thirdParty: s.candidate.thirdParty,
          number: s.candidate.number,
          date: s.candidate.date,
          amountHt: s.candidate.amountHt,
          amountTtc: s.candidate.amountTtc,
          amountOk: s.amountOk,
          reason: s.reason,
        }));
    }
  }
  const costs = seesRepairCosts(ctx);
  return {
    issue,
    costs,
    quotes: costs ? quotes : [],
    invoices: costs ? invoices : [],
    validated: costs ? validated : null,
    suggestions,
    ...issueStage({ status: issue.status, quotes, invoices: active.length }),
  };
}

/** Factures d'un équipement (pannes et entretiens), les plus récentes d'abord. */
export async function equipmentInvoices(ctx: AccessContext, equipmentId: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "maintenance.view");
  if (!isUuid(equipmentId)) throw new MaintenanceError("Équipement introuvable.", { code: "introuvable" });
  const [e] = await dbx
    .select({ establishmentId: schema.equipment.establishmentId })
    .from(schema.equipment)
    .where(and(eq(schema.equipment.id, equipmentId), eq(schema.equipment.organizationId, ctx.organizationId)));
  if (!e) throw new MaintenanceError("Équipement introuvable.", { code: "introuvable" });
  await requireEstablishment(ctx, e.establishmentId, dbx);
  return dbx
    .select(invoiceCols)
    .from(I)
    .where(and(eq(I.equipmentId, equipmentId), eq(I.organizationId, ctx.organizationId)))
    .orderBy(desc(I.invoiceDate), desc(I.createdAt))
    .limit(500);
}

/** Devis à valider, hors pannes déjà réparées, où il n'y a plus rien à décider (page Maintenance et Alertes de la direction). */
export async function pendingQuotes(ctx: AccessContext, establishmentIds: string[], dbx: DB = defaultDb) {
  assertPermission(ctx, "maintenance.view");
  const scope = establishmentIds.filter((id) => ctx.establishmentIds === null || ctx.establishmentIds.includes(id));
  if (!scope.length) return [];
  return dbx
    .select({
      id: Q.id,
      issueId: Q.issueId,
      establishmentId: Q.establishmentId,
      repairer: Q.repairer,
      amountHt: Q.amountHt,
      amountTtc: Q.amountTtc,
      receivedOn: Q.receivedOn,
      equipmentName: schema.equipment.name,
      title: P.title,
    })
    .from(Q)
    .innerJoin(P, eq(P.id, Q.issueId))
    .innerJoin(schema.equipment, eq(schema.equipment.id, P.equipmentId))
    .where(
      and(
        eq(Q.organizationId, ctx.organizationId),
        inArray(Q.establishmentId, scope),
        eq(Q.status, "a_valider"),
        ne(P.status, "resolu"),
        // Équipement retiré : même règle que les rappels de l'accueil.
        isNull(schema.equipment.archivedAt),
      ),
    )
    .orderBy(Q.receivedOn)
    .limit(200);
}

/** Fichier d'un devis ou d'une facture, servi seulement aux personnes qui ont accès à l'établissement. */
export async function readRepairFile(ctx: AccessContext, what: "devis" | "facture", id: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "maintenance.view");
  if (!seesRepairCosts(ctx)) throw new PermissionDeniedError("maintenance.manage");
  if (!isUuid(id)) throw new MaintenanceError("Document introuvable.", { code: "introuvable" });
  const T = what === "devis" ? Q : I;
  const [r] = await dbx
    .select({ establishmentId: T.establishmentId, document: T.document, mime: T.documentMime, name: T.documentName })
    .from(T)
    .where(and(eq(T.id, id), eq(T.organizationId, ctx.organizationId)));
  if (!r || !r.document || !r.mime) throw new MaintenanceError("Document introuvable.", { code: "introuvable" });
  await requireEstablishment(ctx, r.establishmentId, dbx);
  return { data: r.document, mime: r.mime, name: r.name };
}

/* ──────────────── Coûts ──────────────── */

/** Lignes de coût : factures actives, puis interventions chiffrées sans facture (la facture fait foi). */
export async function costLines(
  ctx: AccessContext,
  establishmentId: string,
  from: string,
  to: string,
  dbx: DB = defaultDb,
): Promise<CostLine[]> {
  assertPermission(ctx, "maintenance.view");
  await requireEstablishment(ctx, establishmentId, dbx);
  const iv = schema.maintenanceInterventions,
    E = schema.equipment;
  const [invoices, interventions] = await Promise.all([
    dbx
      .select({
        date: I.invoiceDate,
        equipmentId: I.equipmentId,
        equipmentName: E.name,
        repairer: I.repairer,
        kind: I.kind,
        amountHt: I.amountHt,
        amountTtc: I.amountTtc,
      })
      .from(I)
      .innerJoin(E, eq(E.id, I.equipmentId))
      .where(
        and(
          eq(I.organizationId, ctx.organizationId),
          eq(I.establishmentId, establishmentId),
          isNull(I.cancelledAt),
          sql`${I.invoiceDate} BETWEEN ${from}::date AND ${to}::date`,
        ),
      ),
    dbx
      .select({
        date: iv.performedOn,
        equipmentId: iv.equipmentId,
        equipmentName: E.name,
        repairer: iv.provider,
        kind: iv.kind,
        issueId: iv.issueId,
        amountHt: iv.costHt,
      })
      .from(iv)
      .innerJoin(E, eq(E.id, iv.equipmentId))
      .where(
        and(
          eq(iv.organizationId, ctx.organizationId),
          eq(iv.establishmentId, establishmentId),
          isNull(iv.cancelledAt),
          isNotNull(iv.costHt),
          sql`${iv.performedOn} BETWEEN ${from}::date AND ${to}::date`,
          sql`NOT ${billedVisit(sql`maintenance_interventions`)}`,
        ),
      ),
  ]);
  const amt = (v: string | null) => (v === null ? null : toDecimal(v, "Montant").toFixed(2));
  return [
    ...invoices.map((r) => ({
      date: r.date,
      equipmentId: r.equipmentId,
      equipmentName: r.equipmentName,
      repairer: r.repairer,
      kind: r.kind as CostLine["kind"],
      amountHt: amt(r.amountHt),
      amountTtc: amt(r.amountTtc),
      source: "facture" as const,
    })),
    ...interventions.map((r) => ({
      date: r.date,
      equipmentId: r.equipmentId,
      equipmentName: r.equipmentName,
      repairer: r.repairer,
      kind: kindOfIntervention(r.kind, !!r.issueId),
      amountHt: amt(r.amountHt),
      amountTtc: null,
      source: "intervention" as const,
    })),
  ];
}

const figure = (
  key: string,
  label: string,
  value: string | null,
  from: string,
  to: string,
  formula: string,
  sources: string[],
  extra: Partial<Figure> = {},
): Figure => ({
  key,
  label,
  value,
  unit: "EUR",
  status: value === null ? "missing" : "real_unvalidated",
  reliability: value === null ? "none" : "medium",
  formula,
  sources,
  period: { from, to },
  lastSyncAt: null,
  computedAt: new Date().toISOString(),
  validation: "not_validated",
  evidence: [],
  warnings: [],
  isDemo: false,
  ...extra,
});

/**
 * Tableau des coûts d'une année : par mois, famille, équipement et réparateur, comparé à N-1 ; devis validés en attente de
 * facture (engagés) ; et, avec le droit « finance.view », part du chiffre d'affaires et charges « Nettoyage et maintenance »
 * du résultat (pour voir si des réparations manquent encore dans les charges).
 */
export async function maintenanceCostReport(
  ctx: AccessContext,
  establishmentId: string,
  year: number,
  now: Date = new Date(),
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "maintenance.view");
  // L'équipe signale et suit les pannes sans voir les montants : même règle que les devis et les factures.
  if (!seesRepairCosts(ctx)) throw new PermissionDeniedError("maintenance.manage");
  if (!Number.isInteger(year) || year < 2000 || year > 2100) throw new MaintenanceError("Année invalide.");
  await requireEstablishment(ctx, establishmentId, dbx);
  const today = parisDay(now);
  const from = `${year}-01-01`,
    end = `${year}-12-31`,
    to = end < today ? end : today;
  const prevFrom = `${year - 1}-01-01`,
    prevTo = `${year - 1}${to.slice(4)}`;
  const lines = await costLines(ctx, establishmentId, prevFrom, end, dbx);
  const report = buildCostReport(year, lines);
  const prevSame = buildCostReport(
    year - 1,
    lines.filter((l) => l.date <= prevTo),
  );
  const prevFull = buildCostReport(year - 1, lines);
  const committed = await dbx
    .select({
      issueId: Q.issueId,
      repairer: Q.repairer,
      amountHt: Q.amountHt,
      amountTtc: Q.amountTtc,
      equipmentName: schema.equipment.name,
      title: P.title,
    })
    .from(Q)
    .innerJoin(P, eq(P.id, Q.issueId))
    .innerJoin(schema.equipment, eq(schema.equipment.id, P.equipmentId))
    .where(
      and(
        eq(Q.organizationId, ctx.organizationId),
        eq(Q.establishmentId, establishmentId),
        eq(Q.status, "valide"),
        sql`NOT EXISTS (SELECT 1 FROM maintenance_invoices mi WHERE mi.issue_id = ${Q.issueId} AND mi.cancelled_at IS NULL)`,
      ),
    );
  const src = ["Factures de réparation et d'entretien", "Interventions chiffrées"];
  const ttcNote = (b: { ttcOnlyCount: number; ttcOnly: string }) =>
    b.ttcOnlyCount
      ? [`${pluriel(b.ttcOnlyCount, "facture")} sans montant HT connu (${eur(b.ttcOnly)} TTC), hors de ce total HT.`]
      : [];
  const totalFigure = figure(
    "maintenance_cost_year",
    `Réparations et entretien ${year} (HT)`,
    htKnown(report.total) ? report.total.totalHt : null,
    from,
    to,
    "Somme HT des factures de réparation et d'entretien rattachées, plus les interventions chiffrées sans facture (la facture fait foi)",
    src,
    { warnings: ttcNote(report.total) },
  );
  const prevFigure = figure(
    "maintenance_cost_prev",
    `Même période ${year - 1}`,
    htKnown(prevSame.total) ? prevSame.total.totalHt : null,
    prevFrom,
    prevTo,
    "Même calcul, même période un an avant",
    src,
    { warnings: ttcNote(prevSame.total) },
  );
  const prevFullFigure = figure(
    "maintenance_cost_prev_full",
    `Toute l'année ${year - 1} (HT)`,
    htKnown(prevFull.total) ? prevFull.total.totalHt : null,
    prevFrom,
    `${year - 1}-12-31`,
    "Même calcul sur l'année entière",
    src,
    { warnings: ttcNote(prevFull.total) },
  );
  // HT seulement : un devis connu en TTC est signalé, jamais ajouté à un total HT.
  const committedHt = committed.filter((x) => x.amountHt !== null);
  const committedFigure = figure(
    "maintenance_cost_committed",
    "Devis validés, facture attendue (HT)",
    committedHt.length || !committed.length
      ? committedHt.reduce((sum, x) => sum.plus(toDecimal(x.amountHt!, "Devis")), toDecimal("0")).toFixed(2)
      : null,
    from,
    to,
    "Somme HT des devis validés dont la panne n'a pas encore de facture",
    ["Devis des réparateurs"],
    {
      warnings:
        committed.length > committedHt.length
          ? [`${pluriel(committed.length - committedHt.length, "devis", "devis")} sans montant HT, hors de ce total.`]
          : [],
    },
  );
  const month = Number(to.slice(5, 7)) - 1;
  const monthFigure = figure(
    "maintenance_cost_month",
    "Mois en cours (HT)",
    htKnown(report.months[month]!) ? report.months[month]!.totalHt : null,
    `${to.slice(0, 7)}-01`,
    to,
    "Même calcul sur le mois",
    src,
    { warnings: ttcNote(report.months[month]!) },
  );

  let finance: {
    revenueHt: string | null;
    sharePct: string | null;
    chargesMaintenanceHt: string | null;
    gapHt: string | null;
  } | null = null;
  if (hasPermission(ctx, "finance.view") && to >= from) {
    try {
      const res = await getOperatingResult(ctx, [establishmentId], { from, to }, dbx);
      const charge = res.chargesByCategory.find((c) => c.category === "cleaning_maintenance");
      const chargesMaintenanceHt = charge ? toDecimal(charge.amountHt, "Charges").toFixed(2) : null;
      const gap =
        chargesMaintenanceHt !== null
          ? toDecimal(report.total.totalHt).minus(toDecimal(chargesMaintenanceHt))
          : toDecimal(report.total.totalHt);
      finance = {
        revenueHt: res.revenueHt.value,
        sharePct: shareOfRevenue(report.total.totalHt, res.revenueHt.value),
        chargesMaintenanceHt,
        gapHt: gap.gt(0) ? gap.toFixed(2) : null,
      };
    } catch (e) {
      console.error("[maintenance] résultat", e);
      finance = { revenueHt: null, sharePct: null, chargesMaintenanceHt: null, gapHt: null };
    }
  }
  const shareFigure =
    finance &&
    figure(
      "maintenance_cost_share",
      "Part du chiffre d'affaires HT",
      htKnown(report.total) ? finance.sharePct : null,
      from,
      to,
      "Réparations et entretien HT ÷ chiffre d'affaires HT de la même période",
      [...src, "Chiffre d'affaires importé"],
      { unit: "percent", warnings: ttcNote(report.total) },
    );
  return {
    year,
    from,
    to,
    report,
    prevSame,
    prevFull,
    totalFigure,
    prevFigure,
    prevFullFigure,
    monthFigure,
    committed,
    committedFigure,
    finance,
    shareFigure,
  };
}
