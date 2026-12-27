/**
 * Encaissement fait à la main par le fondateur avec sa banque (Admin ALTAIR) : fichier de prélèvements, réponse de la banque,
 * virements reçus, avoirs. Chaque geste verrouille la fiche du compte, laisse une trace, et ferme ou rouvre l'accès.
 */
import { and, asc, count, desc, eq, inArray, isNotNull, isNull, like, lt, ne, or, sql } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { withoutTenant } from "@/lib/db/tenant";
import { open } from "@/lib/auth/secret-box";
import { EDITOR } from "@/lib/site/legal";
import { NOTICE_DAYS, addBankDays, addDays, bankDay, dayFr, parisDay, parisMidnight } from "@/lib/billing/calendar";
import { sepaXml } from "@/lib/billing/sepa";
import { writeAudit } from "@/lib/services/core/audit";
import { PlatformActionError, assertPlatformAdmin } from "@/lib/services/platform/platform";
import { raiseAlert, type Tx } from "./accounts";
import { MAX_REFUSALS, byTransferOnly, creditInvoice, settleAccess, type Invoice } from "./invoices";
import { creditor } from "./settings";

const I = schema.billingInvoices;
const M = schema.billingMandates;
const S = schema.billingSubscriptions;
const L = schema.billingBatches;
type Meta = { ip: string | null };
const uuid = (id: string) => /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id);

/** Refus donnés par la banque. `hard` : le même compte ne marchera plus, la suite se règle par virement. */
export const REFUSALS = {
  provision: { label: "Pas assez d'argent sur le compte", hard: false },
  "compte-clos": { label: "Compte fermé ou IBAN faux", hard: true },
  opposition: { label: "Opposition ou mandat refusé par le membre", hard: true },
  conteste: { label: "Prélèvement contesté et remboursé", hard: true },
  autre: { label: "Autre raison de la banque", hard: false },
} as const;
export type RefusalCode = keyof typeof REFUSALS;
export const isRefusal = (s: string): s is RefusalCode => Object.hasOwn(REFUSALS, s);

/** Verrouille la facture après la fiche de son compte : même ordre que tous les autres gestes, donc jamais de blocage croisé. */
async function lockInvoice(tx: Tx, id: string): Promise<Invoice> {
  const [seen] = uuid(id) ? await tx.select({ ref: I.accountRef }).from(I).where(eq(I.id, id)) : [];
  if (!seen) throw new PlatformActionError("Cette facture est introuvable.");
  const B = schema.billingAccounts;
  await tx.select({ id: B.organizationId }).from(B).where(eq(B.organizationId, seen.ref)).for("no key update");
  const [i] = await tx.select().from(I).where(eq(I.id, id)).for("no key update");
  return i!;
}

async function onInvoice(
  adminUserId: string,
  id: string,
  action: string,
  meta: Meta,
  dbx: DB,
  now: Date,
  fn: (tx: Tx, i: Invoice) => Promise<object>,
): Promise<Invoice> {
  return withoutTenant(async () => {
    await assertPlatformAdmin(adminUserId, dbx);
    return dbx.transaction(async (tx) => {
      const i = await lockInvoice(tx, id);
      const after = await fn(tx, i);
      await settleAccess(tx, i.accountRef, now);
      await writeAudit(tx, {
        organizationId: i.organizationId,
        userId: adminUserId,
        action,
        entityType: "billing_invoice",
        entityId: i.id,
        before: { status: i.status },
        after: { number: i.number, ...after },
        ip: meta.ip,
      });
      return i;
    });
  });
}

/* ---------------------------------------------- Fichier pour la banque ---------------------------------------------- */

/** À prélever et déjà envoyée au membre : sans cet avis, un prélèvement serait contestable. */
const debitReady = and(eq(I.status, "a-prelever"), isNotNull(I.mailedAt));
/** Factures qui attendent le prochain fichier. */
export const waitingDebits = (dbx: DB | Tx): Promise<Invoice[]> =>
  dbx.select().from(I).where(debitReady).orderBy(asc(I.number));
/** Factures à prélever pas encore envoyées au membre : elles partent à la passe suivante du planificateur. */
export const unsentDebits = (dbx: DB | Tx): Promise<Invoice[]> =>
  dbx
    .select()
    .from(I)
    .where(and(eq(I.status, "a-prelever"), isNull(I.mailedAt)))
    .orderBy(asc(I.number));
/** Premier jour où cette facture peut être prélevée : la date annoncée, cinq jours au moins après l'avis. */
export const debitDay = (i: Pick<Invoice, "dueOn" | "mailedAt">): string => {
  const noticed = i.mailedAt ? addDays(parisDay(i.mailedAt), NOTICE_DAYS) : i.dueOn;
  return noticed > i.dueOn ? noticed : i.dueOn;
};

/** Jours ouvrés demandés par les banques entre le dépôt du fichier et le débit. */
const BANK_DELAY_DAYS = 2;
/** Jour de débit d'un fichier créé aujourd'hui : jamais avant la date annoncée aux membres, ni sans délai pour la banque. */
export function batchDay(dueDates: string[], today: string): string {
  const soonest = addBankDays(today, BANK_DELAY_DAYS);
  return bankDay([soonest, ...dueDates].sort().at(-1)!);
}

/**
 * Crée le fichier de toutes les factures à prélever. Chaque facture n'entre que dans un seul fichier : cliquer deux fois ne
 * prélève jamais deux fois.
 */
export async function createBatch(
  adminUserId: string,
  meta: Meta,
  now = new Date(),
  dbx: DB = defaultDb,
): Promise<{ id: string; count: number }> {
  return withoutTenant(async () => {
    await assertPlatformAdmin(adminUserId, dbx);
    return dbx.transaction(async (tx) => {
      const [settings] = await tx
        .select()
        .from(schema.billingSettings)
        .where(eq(schema.billingSettings.id, 1))
        .for("update");
      if (!settings) throw new PlatformActionError("Enregistrez d'abord votre identifiant créancier et votre IBAN.");
      const waiting = await waitingDebits(tx);
      // Fiches verrouillées dans un ordre fixe, puis factures relues : un geste du membre au même instant attend son tour.
      const refs = [...new Set(waiting.map((i) => i.accountRef))].sort();
      const B = schema.billingAccounts;
      if (refs.length)
        await tx
          .select({ id: B.organizationId })
          .from(B)
          .where(inArray(B.organizationId, refs))
          .orderBy(asc(B.organizationId))
          .for("no key update");
      const invoices = refs.length
        ? await tx
            .select({ i: I, companyId: S.companyId })
            .from(I)
            .leftJoin(S, eq(S.id, I.subscriptionId))
            .where(and(debitReady, inArray(I.accountRef, refs)))
            .orderBy(asc(I.number))
            .for("no key update", { of: I })
        : [];
      if (!invoices.length) throw new PlatformActionError("Aucune facture à prélever pour le moment.");
      const mandates = await tx
        .select()
        .from(M)
        .where(
          or(
            and(isNull(M.endedAt), inArray(M.organizationId, refs)),
            inArray(
              M.id,
              invoices.flatMap(({ i }) => (i.mandateId ? [i.mandateId] : [])),
            ),
          ),
        );
      const lines = invoices.map(({ i, companyId }) => {
        // Compte supprimé entre-temps : le mandat signé reste celui de la facture.
        const m =
          mandates.find((x) => !x.endedAt && x.organizationId === i.accountRef && x.companyId === companyId) ??
          mandates.find((x) => x.id === i.mandateId);
        if (!m)
          throw new PlatformActionError(
            `La facture ${i.number} n'a pas de mandat valable. Annulez-la ou demandez à Claude.`,
          );
        return { i, m };
      });
      const today = parisDay(now);
      const collectOn = batchDay(
        lines.map((l) => debitDay(l.i)),
        today,
      );
      const prefix = `ALTAIR-${today.replaceAll("-", "")}`;
      const [same] = await tx
        .select({ n: count() })
        .from(L)
        .where(like(L.reference, `${prefix}-%`));
      const [batch] = await tx
        .insert(L)
        .values({
          reference: `${prefix}-${(same?.n ?? 0) + 1}`,
          collectOn,
          count: lines.length,
          totalCents: lines.reduce((n, l) => n + l.i.ttcCents, 0),
          createdBy: adminUserId,
        })
        .returning();
      // Le mandat écrit sur la facture est celui du fichier : le membre a pu changer de compte entre-temps.
      for (const { i, m } of lines)
        await tx.update(I).set({ status: "en-banque", batchId: batch!.id, mandateId: m.id }).where(eq(I.id, i.id));
      await writeAudit(tx, {
        organizationId: null,
        userId: adminUserId,
        action: "platform.billing_batch",
        entityType: "billing_batch",
        entityId: batch!.id,
        after: { reference: batch!.reference, count: batch!.count, totalCents: batch!.totalCents, collectOn },
        ip: meta.ip,
      });
      return { id: batch!.id, count: lines.length };
    });
  });
}

/** Contenu d'un fichier : factures d'origine, avec les coordonnées bancaires du mandat utilisé. */
async function batchContent(dbx: DB | Tx, id: string) {
  const [batch] = uuid(id) ? await dbx.select().from(L).where(eq(L.id, id)) : [];
  if (!batch) throw new PlatformActionError("Ce fichier est introuvable.");
  const rows = await dbx
    .select({ i: I, m: M })
    .from(I)
    .innerJoin(M, eq(M.id, I.mandateId))
    .where(eq(I.batchId, id))
    .orderBy(asc(I.number));
  return { batch, rows };
}

/** Fichier XML, toujours identique au premier téléchargement. */
export async function batchXml(adminUserId: string, id: string, meta: Meta, dbx: DB = defaultDb) {
  return withoutTenant(async () => {
    await assertPlatformAdmin(adminUserId, dbx);
    const editor = await creditor(dbx);
    if (!editor) throw new PlatformActionError("Enregistrez d'abord votre identifiant créancier et votre IBAN.");
    const { batch, rows } = await batchContent(dbx, id);
    if (batch.cancelledAt) throw new PlatformActionError("Ce fichier est abandonné : utilisez le nouveau.");
    if (rows.length !== batch.count || rows.reduce((n, r) => n + r.i.ttcCents, 0) !== batch.totalCents)
      throw new PlatformActionError(
        "Le contenu de ce fichier ne correspond plus à son total : ne l'envoyez pas, demandez à Claude.",
      );
    const xml = sepaXml({
      reference: batch.reference,
      createdAt: batch.createdAt,
      collectOn: batch.collectOn,
      creditor: { name: EDITOR.name, iban: editor.iban, id: editor.creditorId },
      version: editor.fileVersion,
      debits: rows.map(({ i, m }) => ({
        number: i.number,
        amountCents: i.ttcCents,
        rum: m.rum,
        signedOn: parisDay(m.signedAt),
        debtor: m.debtorName,
        iban: open(m.ibanEnc),
      })),
    });
    await auditRead(dbx, adminUserId, batch.id, "xml", meta);
    return { name: `${batch.reference}.xml`, xml };
  });
}

/** Les mêmes prélèvements à taper à la main sur le site de la banque, avec les IBAN entiers. */
export async function batchLines(adminUserId: string, id: string, meta: Meta, dbx: DB = defaultDb) {
  return withoutTenant(async () => {
    await assertPlatformAdmin(adminUserId, dbx);
    const { batch, rows } = await batchContent(dbx, id);
    await auditRead(dbx, adminUserId, batch.id, "liste", meta);
    return {
      batch,
      lines: rows.map(({ i, m }) => ({
        id: i.id,
        number: i.number,
        place: i.place,
        status: i.status,
        paidBy: i.paidBy,
        refusal: i.refusal,
        ttcCents: i.ttcCents,
        debtor: m.debtorName,
        organizationId: i.organizationId,
        iban: open(m.ibanEnc),
        rum: m.rum,
        signedOn: parisDay(m.signedAt),
      })),
    };
  });
}
const auditRead = (dbx: DB, userId: string, id: string, what: string, meta: Meta) =>
  dbx.transaction((tx) =>
    writeAudit(tx, {
      organizationId: null,
      userId,
      action: "platform.billing_batch_read",
      entityType: "billing_batch",
      entityId: id,
      after: { what },
      ip: meta.ip,
    }),
  );

export const recentBatches = (dbx: DB | Tx, max = 24) => dbx.select().from(L).orderBy(desc(L.createdAt)).limit(max);

/** « Tout est encaissé » : les prélèvements du fichier que la banque n'a pas refusés sont payés. */
export async function confirmBatch(adminUserId: string, id: string, meta: Meta, now = new Date(), dbx: DB = defaultDb) {
  return withoutTenant(async () => {
    await assertPlatformAdmin(adminUserId, dbx);
    return dbx.transaction(async (tx) => {
      const { batch, rows } = await batchContent(tx, id);
      if (parisDay(now) < batch.collectOn)
        throw new PlatformActionError(`Le débit a lieu le ${dayFr(batch.collectOn)} : confirmez à partir de ce jour.`);
      const refs = [...new Set(rows.map((r) => r.i.accountRef))].sort();
      const B = schema.billingAccounts;
      if (refs.length)
        await tx
          .select({ id: B.organizationId })
          .from(B)
          .where(inArray(B.organizationId, refs))
          .orderBy(asc(B.organizationId))
          .for("no key update");
      const paid = await tx
        .update(I)
        .set({ status: "payee", paidAt: now, paidBy: "prelevement", blocksFrom: null })
        .where(and(eq(I.batchId, id), eq(I.status, "en-banque")))
        .returning({ mandateId: I.mandateId, ref: I.accountRef });
      const mandates = [...new Set(paid.flatMap((p) => (p.mandateId ? [p.mandateId] : [])))];
      // Un compte fermé ou contesté ne redevient pas bon parce qu'une autre facture du même fichier est passée.
      if (mandates.length)
        await tx
          .update(M)
          .set({ refusals: 0 })
          .where(and(inArray(M.id, mandates), lt(M.refusals, MAX_REFUSALS)));
      await tx
        .update(L)
        .set({ confirmedAt: batch.confirmedAt ?? now })
        .where(eq(L.id, id));
      for (const ref of refs) await settleAccess(tx, ref, now);
      await writeAudit(tx, {
        organizationId: null,
        userId: adminUserId,
        action: "platform.billing_batch_paid",
        entityType: "billing_batch",
        entityId: id,
        after: { reference: batch.reference, paid: paid.length },
        ip: meta.ip,
      });
      return paid.length;
    });
  });
}

/**
 * La banque n'a pas pris le fichier (mauvaise version, date passée) : ses factures attendent un nouveau fichier. Refusé dès
 * qu'une réponse de la banque est enregistrée, car l'argent a alors bougé.
 */
export async function dropBatch(adminUserId: string, id: string, meta: Meta, now = new Date(), dbx: DB = defaultDb) {
  return withoutTenant(async () => {
    await assertPlatformAdmin(adminUserId, dbx);
    return dbx.transaction(async (tx) => {
      const [batch] = uuid(id) ? await tx.select().from(L).where(eq(L.id, id)).for("update") : [];
      if (!batch || batch.cancelledAt) throw new PlatformActionError("Ce fichier est introuvable ou déjà abandonné.");
      const freed = await tx
        .update(I)
        .set({ status: "a-prelever", batchId: null })
        .where(and(eq(I.batchId, id), eq(I.status, "en-banque")))
        .returning({ id: I.id });
      if (batch.confirmedAt || freed.length !== batch.count)
        throw new PlatformActionError("La banque a déjà répondu pour ce fichier : signalez plutôt chaque refus.");
      await tx.update(L).set({ cancelledAt: now }).where(eq(L.id, id));
      await writeAudit(tx, {
        organizationId: null,
        userId: adminUserId,
        action: "platform.billing_batch_dropped",
        entityType: "billing_batch",
        entityId: id,
        after: { reference: batch.reference, count: freed.length },
        ip: meta.ip,
      });
      return freed.length;
    });
  });
}

/** La banque a refusé ou repris un prélèvement : la facture se règle par virement, sinon l'accès se ferme. */
export const reportRefusal = (
  adminUserId: string,
  invoiceId: string,
  code: string,
  meta: Meta,
  now = new Date(),
  dbx: DB = defaultDb,
) =>
  onInvoice(adminUserId, invoiceId, "platform.billing_refused", meta, dbx, now, async (tx, i) => {
    if (!isRefusal(code)) throw new PlatformActionError("Choisissez la raison donnée par la banque.");
    if (!(i.status === "en-banque" || (i.status === "payee" && i.paidBy === "prelevement")))
      throw new PlatformActionError("Cette facture n'est pas dans un fichier de prélèvement.");
    const { label, hard } = REFUSALS[code];
    const blocks = (start: string) => {
      const at = parisMidnight(start);
      return at > now ? at : now;
    };
    await tx
      .update(I)
      .set({
        status: "a-regler",
        refusal: label,
        blocksFrom: blocks(i.periodStart),
        paidAt: null,
        paidBy: null,
        declaredAt: null,
      })
      .where(eq(I.id, i.id));
    // Deux restaurants refusés dans le même fichier : la banque a refusé ce compte une fois, pas deux.
    const [same] =
      i.mandateId && i.batchId
        ? await tx
            .select({ id: I.id })
            .from(I)
            .where(and(eq(I.batchId, i.batchId), eq(I.mandateId, i.mandateId), ne(I.id, i.id), isNotNull(I.refusal)))
            .limit(1)
        : [];
    const [m] = i.mandateId
      ? await tx
          .update(M)
          .set({ refusals: hard ? MAX_REFUSALS : same ? M.refusals : sql`${M.refusals} + 1` })
          .where(eq(M.id, i.mandateId))
          .returning()
      : [];
    // Le compte ne marche plus : ses factures pas encore remises à la banque passent aussi en virement. Un nouveau compte
    // déjà enregistré garde les siennes.
    if (m && !m.endedAt && byTransferOnly(m)) {
      const rest = await tx
        .select({ id: I.id, periodStart: I.periodStart })
        .from(I)
        .innerJoin(S, eq(S.id, I.subscriptionId))
        .where(and(eq(I.accountRef, i.accountRef), eq(I.status, "a-prelever"), eq(S.companyId, m.companyId)));
      for (const r of rest)
        await tx
          .update(I)
          .set({ status: "a-regler", blocksFrom: blocks(r.periodStart), mailedAt: null })
          .where(eq(I.id, r.id));
    }
    return { status: "a-regler", reason: label };
  });

/** Virement vu sur le compte bancaire du fondateur : la facture est payée, l'accès rouvre s'il ne reste rien à régler. */
export const markTransfer = (
  adminUserId: string,
  invoiceId: string,
  meta: Meta,
  now = new Date(),
  dbx: DB = defaultDb,
) =>
  onInvoice(adminUserId, invoiceId, "platform.billing_transfer", meta, dbx, now, async (tx, i) => {
    if (i.status !== "a-regler" && i.status !== "a-prelever")
      throw new PlatformActionError(
        i.status === "en-banque"
          ? "Cette facture est déjà dans un fichier de prélèvement : signalez d'abord le refus de la banque."
          : "Cette facture n'attend pas de virement.",
      );
    await tx
      .update(I)
      .set({ status: "payee", paidAt: now, paidBy: "virement", blocksFrom: null })
      .where(eq(I.id, i.id));
    return { status: "payee", by: "virement" };
  });

/**
 * Un seul virement pour tout ce que doit un client (C14-224) : ses factures à régler passent ensemble en « Payée ».
 * `expectedCents` est la somme lue à l'écran : si elle a changé entre-temps, rien n'est enregistré.
 */
export async function markAllTransfers(
  adminUserId: string,
  invoiceId: string,
  expectedCents: number,
  meta: Meta,
  now = new Date(),
  dbx: DB = defaultDb,
): Promise<{ count: number; ttcCents: number }> {
  return withoutTenant(async () => {
    await assertPlatformAdmin(adminUserId, dbx);
    return dbx.transaction(async (tx) => {
      const { accountRef } = await lockInvoice(tx, invoiceId);
      const owed = await tx
        .select()
        .from(I)
        .where(and(eq(I.accountRef, accountRef), eq(I.status, "a-regler")))
        .orderBy(asc(I.id))
        .for("no key update");
      const ttcCents = owed.reduce((n, i) => n + i.ttcCents, 0);
      if (!owed.length || ttcCents !== expectedCents)
        throw new PlatformActionError("La somme due a changé entre-temps : rechargez la page avant d'enregistrer.");
      await tx
        .update(I)
        .set({ status: "payee", paidAt: now, paidBy: "virement", blocksFrom: null })
        .where(
          inArray(
            I.id,
            owed.map((i) => i.id),
          ),
        );
      await settleAccess(tx, accountRef, now);
      for (const i of owed)
        await writeAudit(tx, {
          organizationId: i.organizationId,
          userId: adminUserId,
          action: "platform.billing_transfer",
          entityType: "billing_invoice",
          entityId: i.id,
          before: { status: i.status },
          after: { number: i.number, status: "payee", by: "virement", together: owed.length },
          ip: meta.ip,
        });
      return { count: owed.length, ttcCents };
    });
  });
}

/** Clic par erreur sur « Virement reçu » : la facture redevient à régler. */
export const undoTransfer = (
  adminUserId: string,
  invoiceId: string,
  meta: Meta,
  now = new Date(),
  dbx: DB = defaultDb,
) =>
  onInvoice(adminUserId, invoiceId, "platform.billing_transfer_undone", meta, dbx, now, async (tx, i) => {
    if (i.status !== "payee" || i.paidBy !== "virement" || i.kind !== "facture")
      throw new PlatformActionError("Cette facture n'a pas été payée par virement.");
    const start = parisMidnight(i.periodStart);
    await tx
      .update(I)
      .set({ status: "a-regler", paidAt: null, paidBy: null, blocksFrom: start > now ? start : now })
      .where(eq(I.id, i.id));
    return { status: "a-regler" };
  });

/** Annule une facture par un avoir du même montant. Une somme déjà reçue se rembourse à la main, avec la banque. */
export const cancelInvoice = (
  adminUserId: string,
  invoiceId: string,
  meta: Meta,
  now = new Date(),
  dbx: DB = defaultDb,
) =>
  onInvoice(adminUserId, invoiceId, "platform.billing_credit", meta, dbx, now, async (tx, i) => {
    if (i.kind !== "facture" || i.status === "annulee")
      throw new PlatformActionError("Cette facture est déjà annulée.");
    if (i.status === "en-banque")
      throw new PlatformActionError(
        "Cette facture est à la banque : attendez le résultat du prélèvement pour l'annuler.",
      );
    const credit = await creditInvoice(tx, i, now);
    if (i.pennylaneId !== null)
      await raiseAlert(
        tx,
        i.accountRef,
        `Facture ${i.number} annulée après son dépôt dans Pennylane : faites aussi l'avoir ${credit.number} dans Pennylane.`,
      );
    return { status: "annulee", credit: credit.number, refund: i.status === "payee" };
  });
