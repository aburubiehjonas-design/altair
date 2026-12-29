import { eq, and } from "drizzle-orm";
import { z } from "zod";
import { type DB, db as defaultDb, schema } from "@/lib/db/pool";
import { type AccessContext, assertPermission } from "@/lib/auth/permissions";
import { MaintenanceError } from "@/lib/services/compliance/maintenance";
import { cost } from "@/lib/services/compliance/maintenance-commun";
import { getIssue } from "@/lib/services/compliance/maintenance-lecture";
import { lastStep, releaseIssue } from "@/lib/services/compliance/maintenance-etat";
import { dispatchNotification, settleNotifications } from "@/lib/services/core/notification-center";
import { writeAudit } from "@/lib/services/core/audit";
import { dejaSaisi, unSeulGeste } from "@/lib/services/core/double-geste";
import { requireEstablishment } from "@/lib/services/core/scope";
import { motifSaisi } from "@/lib/format/motif";
import { logged } from "@/lib/fallback";
import {
  type Tx,
  P,
  optText,
  optDate,
  type UploadedDocument,
  takeDocument,
  checkAmounts,
  parisDay,
  Q,
  hasValidQuote,
  extractedJson,
  fillAmounts,
  readRepairer,
  takenInCharge,
  notifyApprovers,
  amountText,
  isUuid,
} from "@/lib/services/compliance/maintenance-repairs-commun";
import { invoicesArrive } from "@/lib/services/compliance/maintenance-repairs";
import { autoLinkInvoices, hasInvoice } from "@/lib/services/compliance/maintenance-factures";

/* ──────────────── Devis ──────────────── */

/** Motif écrit sur les devis écartés parce qu'un autre a été retenu : ils redeviennent à valider si celui-ci ne tient plus. */
const OTHER_CHOSEN = "Autre devis retenu";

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
  if (read?.creditNote || read?.paper === "facture")
    throw new MaintenanceError(
      "Ce PDF est une facture ou un avoir, pas un devis : une facture s'ajoute dans la partie « Facture ».",
    );
  const [eqp] = await dbx
    .select({ partner: schema.equipment.servicePartner })
    .from(schema.equipment)
    .where(eq(schema.equipment.id, issue.equipmentId));
  const repairer =
    d.repairer ?? (await readRepairer(read, ctx.organizationId, issue.establishmentId, dbx)) ?? eqp?.partner ?? null;
  if (!repairer) throw new MaintenanceError("Indiquez le nom du réparateur.");
  const { amountHt, amountTtc } = fillAmounts(d, read);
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
    if (deja) return { id: deja.id, repairer, amountHt, amountTtc, read, told: undefined };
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
    await takenInCharge(tx, ctx, issue.id, row!.id);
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
    const told = await notifyApprovers(tx, ctx.organizationId, issue.establishmentId, ctx.userId, {
      kind: "devis_a_valider",
      title: `Devis à valider : ${issue.equipmentName}`,
      body: `${repairer} · ${amountText(amountHt, amountTtc)} · ${issue.title}`,
      href: `/maintenance/pannes/${issue.id}`,
    });
    return { id: row!.id, repairer, amountHt, amountTtc, read, told };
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
): Promise<{ invoiceArrives: boolean }> {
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
          stillAt: q.establishmentId,
          href: `/maintenance/pannes/${issue.id}`,
        });
      }
      await takenInCharge(tx, ctx, q.issueId, q.id);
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
  if (decision !== "valide") return { invoiceArrives: false };
  // Devis déjà validé : une facture non retrouvée ici l'est à la lecture suivante de Pennylane, ce n'est pas un refus (C12-355).
  await autoLinkInvoices(ctx.organizationId, q.establishmentId, now, dbx).catch(logged("devis-facture", 0));
  return { invoiceArrives: await invoicesArrive(ctx.organizationId, q.establishmentId, dbx) };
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
            .returning({ id: Q.id, repairer: Q.repairer, createdBy: Q.createdBy });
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
        stillAt: q.establishmentId,
        href: `/maintenance/pannes/${issue.id}`,
      });
    }
    // Leur auteur avait reçu « Devis refusé » : ce n'est plus vrai, son réparateur peut encore être retenu (C16-205).
    for (const by of new Set(back.map((b) => b.createdBy))) {
      if (by === ctx.userId) continue;
      await dispatchNotification(tx, ctx.organizationId, [by], {
        category: "maintenance",
        kind: "devis_decide",
        title: `Devis de nouveau à l'étude : ${issue.equipmentName}`,
        body: `${back
          .filter((b) => b.createdBy === by)
          .map((b) => b.repairer)
          .join(", ")} · Le devis retenu est abandonné`,
        establishmentId: q.establishmentId,
        stillAt: q.establishmentId,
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
  const why = motifSaisi(input.reason).slice(0, 500);
  if (why.length < 3) throw new MaintenanceError("Indiquez pourquoi ce devis est retiré.");
  const q = await loadQuote(ctx, input.id, dbx);
  const issue = await getIssue(ctx, q.issueId, dbx);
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
    // Lui seul avait mis la panne « prise en charge » : elle redevient à prendre en charge, ses rappels reprennent (C06-269).
    const last = await lastStep(tx, ctx, q.issueId);
    if ((last?.after as { quoteId?: string } | null)?.quoteId === q.id)
      await releaseIssue(tx, ctx, q.issueId, { withdrawnQuoteId: q.id }, last!.at);
    // Retiré par un collègue : son auteur attendait encore la décision (C16-264).
    if (q.createdBy !== ctx.userId)
      await dispatchNotification(tx, ctx.organizationId, [q.createdBy], {
        category: "maintenance",
        kind: "devis_decide",
        title: `Devis retiré : ${issue.equipmentName}`,
        body: `${q.repairer} · ${why}`,
        establishmentId: q.establishmentId,
        stillAt: q.establishmentId,
        href: `/maintenance/pannes/${issue.id}`,
      });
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
