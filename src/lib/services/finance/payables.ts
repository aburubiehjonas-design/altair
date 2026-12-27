/**
 * Finance lot 2 « À payer » (v0.453, carte de Jonas du 14/12/2026 « Tous les lots 0 à 6 ») : les factures fournisseurs
 * Pennylane à payer, par échéance, avec une décision simple : Bon à payer ou Ne pas payer.
 *
 * - La décision est proposée seule : une facture en écart ou en doublon (lot 1, `invoice-board.ts`) est « Ne pas payer »
 *   avec la raison ; les autres « Bon à payer ». La direction peut changer la décision en un clic (tracé dans le journal).
 * - Le paiement se fait dans Pennylane (l'API ne permet pas de payer un fournisseur, documentation lue le 14/12/2026) :
 *   ALTAIR relit ensuite l'état du paiement à chaque synchronisation. La décision reste dans ALTAIR, jamais envoyée.
 * Montants au centime (`Money`) ; une échéance absente s'affiche « Sans échéance », jamais inventée.
 */
import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, hasPermission, type AccessContext } from "@/lib/auth/permissions";
import { Money, addDays } from "@/lib/finance";
import { invoiceBoard } from "@/lib/services/finance/invoice-board";
import { isUuid, requireEstablishment } from "@/lib/services/core/scope";
import { writeAudit } from "@/lib/services/core/audit";
import { pluriel } from "@/lib/format/pluriel";
import { DomainError } from "@/lib/errors";
import { UNPROCESSED_PAYMENT_STATUS } from "@/lib/pennylane/client";

export type DueBucket = "retard" | "semaine" | "plus_tard" | "sans_echeance";
export const DUE_BUCKET_LABELS: Record<DueBucket, string> = {
  retard: "En retard",
  semaine: "Cette semaine",
  plus_tard: "Plus tard",
  sans_echeance: "Sans échéance",
};
/** États de paiement Pennylane (payment_status des factures fournisseurs, 10 valeurs) en clair. */
export const PAYMENT_DETAIL: Record<string, string> = {
  to_be_processed: "À traiter",
  to_be_paid: "À payer",
  partially_paid: "Payée en partie",
  payment_error: "Erreur de paiement",
  payment_scheduled: "Paiement programmé",
  payment_in_progress: "Paiement en cours",
  payment_emitted: "Virement émis",
  payment_found: "Paiement trouvé",
  paid_offline: "Payée hors Pennylane",
  fully_paid: "Payée",
};
/** Paiement déjà lancé dans Pennylane : plus rien à faire, on attend qu'il passe. */
const ON_ITS_WAY: ReadonlySet<string> = new Set([
  "payment_scheduled",
  "payment_in_progress",
  "payment_emitted",
  "payment_found",
]);
export const paymentOnItsWay = (status: string | null) => status !== null && ON_ITS_WAY.has(status);

export interface Payable {
  id: string;
  establishmentId: string;
  supplier: string | null;
  number: string | null;
  date: string | null;
  dueDate: string | null;
  remainingTtc: Money;
  bucket: DueBucket;
  daysLate: number;
  /** Décision retenue : celle de la direction, sinon la proposition automatique. */
  decision: "pay" | "hold";
  decisionReason: string | null;
  decisionAuto: boolean;
  /** État du paiement lu dans Pennylane (« Paiement programmé »…), null si simplement à payer. */
  paymentDetail: string | null;
  onItsWay: boolean;
}

const daysBetween = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / 86_400_000);

/** Tranche d'échéance d'une facture (fonction pure, testée seule). */
export function dueBucket(dueDate: string | null, today: string): { bucket: DueBucket; daysLate: number } {
  if (!dueDate) return { bucket: "sans_echeance", daysLate: 0 };
  if (dueDate < today) return { bucket: "retard", daysLate: daysBetween(dueDate, today) };
  return { bucket: dueDate <= addDays(today, 7) ? "semaine" : "plus_tard", daysLate: 0 };
}

/**
 * Reste à payer : celui de Pennylane, sinon le montant TTC entier, comme sur la page Trésorerie. Une facture non payée
 * sans reste écrit disparaissait de « À payer » alors qu'elle comptait dans la prévision (C19-065).
 */
const leftOf = (r: { remaining: string | null; amount: string | null }) => r.remaining ?? r.amount;
const isManual = (d: string | null): d is "pay" | "hold" => d === "pay" || d === "hold";
const isOpen = (left: string | null) => !!left && !Money.of(left).isZero() && !Money.of(left).isNegative();

/** Facture à montrer comme « en retard de paiement » : échue, à payer, paiement pas encore parti. */
export const isOverdue = (p: Payable) => p.bucket === "retard" && p.decision === "pay" && !p.onItsWay;

/**
 * Factures en retard de paiement (accueil). Le contrôle des commandes, la partie lente, ne sert qu'à en retenir : il n'est
 * fait que s'il en reste au moins une à juger, sur la même période que « À payer », donc la liste est la même.
 */
export async function overduePayables(
  ctx: AccessContext,
  establishmentIds: string[],
  today: string,
  dbx: DB = defaultDb,
): Promise<Payable[]> {
  return (await payables(ctx, establishmentIds, today, dbx, { overdueOnly: true })).filter(isOverdue);
}

/**
 * Factures fournisseurs non payées (reste à payer > 0) de toutes dates, la plus urgente d'abord. Droit « finance.view » ;
 * la proposition automatique a besoin aussi de « purchases.view » (sinon tout est « Bon à payer » sauf décision posée).
 */
export async function payables(
  ctx: AccessContext,
  establishmentIds: string[],
  today: string,
  dbx: DB = defaultDb,
  /** `overdueOnly` : l'appelant ne garde que les factures en retard (`isOverdue`) ; les autres n'ont pas de proposition. */
  opts: { overdueOnly?: boolean } = {},
): Promise<Payable[]> {
  assertPermission(ctx, "finance.view");
  const scope = establishmentIds.filter((id) => ctx.establishmentIds === null || ctx.establishmentIds.includes(id));
  if (!scope.length) return [];
  const R = schema.pennylaneRecords;
  const rows = (
    await dbx
      .select({
        id: R.id,
        establishmentId: R.establishmentId,
        supplier: R.thirdParty,
        label: R.label,
        number: R.number,
        date: R.date,
        dueDate: R.dueDate,
        remaining: R.remaining,
        amount: R.amount,
        paymentStatus: R.paymentStatus,
        rawStatus: sql<string | null>`${R.raw}->>'payment_status'`,
        payDecision: R.payDecision,
        payDecisionReason: R.payDecisionReason,
      })
      .from(R)
      .where(
        and(
          eq(R.organizationId, ctx.organizationId),
          inArray(R.establishmentId, scope),
          eq(R.kind, "supplier_invoice"),
          inArray(R.paymentStatus, ["unpaid", "partial"]),
          // Factures « à traiter » dans Pennylane : hors « À payer », comme dans Pennylane (vraies données 19/12/2026).
          sql`coalesce(${R.raw}->>'payment_status', '') <> ${UNPROCESSED_PAYMENT_STATUS}`,
        ),
      )
  ).filter((r) => isOpen(leftOf(r)));
  if (!rows.length) return [];
  // Proposition automatique : écarts et doublons des factures (lot 1), sur la période couverte par les factures à payer.
  const auto = new Map<string, string>();
  // Seule une facture en retard, sans décision posée et dont le paiement n'est pas parti attend cette proposition.
  const toJudge =
    !opts.overdueOnly ||
    rows.some(
      (r) =>
        dueBucket(r.dueDate, today).bucket === "retard" &&
        !isManual(r.payDecision) &&
        !ON_ITS_WAY.has(r.rawStatus ?? ""),
    );
  if (toJudge && hasPermission(ctx, "purchases.view")) {
    const dates = rows
      .map((r) => r.date)
      .filter((d): d is string => !!d)
      .sort();
    if (dates.length) {
      const board = await invoiceBoard(ctx, scope, { from: dates[0]!, to: dates[dates.length - 1]! }, dbx);
      for (const b of board.rows) {
        if (b.state === "ecart")
          auto.set(b.id, `Écart de ${b.gapHt ? b.gapHt.toFixed().replace(".", ",") : "?"} € HT à récupérer`);
        if (b.state === "doublon") auto.set(b.id, "Doublon possible");
      }
    }
  }
  return rows
    .map((r): Payable => {
      const { bucket, daysLate } = dueBucket(r.dueDate, today);
      // Test de charge 20 restaurants (v0.468) : seul le statut brut est lu, pas toute la pièce Pennylane.
      const st = r.rawStatus ?? "";
      const manual = isManual(r.payDecision) ? r.payDecision : null;
      const autoHold = auto.get(r.id) ?? null;
      return {
        id: r.id,
        establishmentId: r.establishmentId,
        supplier: r.supplier ?? r.label,
        number: r.number,
        date: r.date,
        dueDate: r.dueDate,
        remainingTtc: Money.of(leftOf(r)!),
        bucket,
        daysLate,
        decision: manual ?? (autoHold ? "hold" : "pay"),
        decisionReason: manual ? r.payDecisionReason : autoHold,
        decisionAuto: !manual,
        paymentDetail: st && st !== "to_be_paid" ? (PAYMENT_DETAIL[st] ?? null) : null,
        onItsWay: paymentOnItsWay(st),
      };
    })
    .sort(
      (a, b) =>
        (a.dueDate ?? "9999").localeCompare(b.dueDate ?? "9999") ||
        (a.supplier ?? "").localeCompare(b.supplier ?? "", "fr"),
    );
}

/**
 * Factures « à traiter » dans Pennylane (payment_status to_be_processed) : ni à payer ni payées pour Pennylane, donc hors
 * des totaux. Comptées à part pour qu'aucune ne passe inaperçue. Droit « finance.view ».
 */
export async function unprocessedPayables(
  ctx: AccessContext,
  establishmentIds: string[],
  dbx: DB = defaultDb,
): Promise<{ count: number; totalTtc: Money }> {
  assertPermission(ctx, "finance.view");
  const scope = establishmentIds.filter((id) => ctx.establishmentIds === null || ctx.establishmentIds.includes(id));
  if (!scope.length) return { count: 0, totalTtc: Money.zero() };
  const R = schema.pennylaneRecords;
  const rows = await dbx
    .select({ remaining: R.remaining, amount: R.amount })
    .from(R)
    .where(
      and(
        eq(R.organizationId, ctx.organizationId),
        inArray(R.establishmentId, scope),
        eq(R.kind, "supplier_invoice"),
        inArray(R.paymentStatus, ["unpaid", "partial"]),
        sql`${R.raw}->>'payment_status' = ${UNPROCESSED_PAYMENT_STATUS}`,
      ),
    );
  const open = rows.filter((r) => isOpen(leftOf(r)));
  return { count: open.length, totalTtc: open.reduce((t, r) => t.add(Money.of(leftOf(r)!)), Money.zero()) };
}

/**
 * Factures à payer dont Pennylane ne donne pas le reste (C19-372) : sans aucun montant, elles manquent à la liste ; payées en
 * partie sans reste, elles y sont comptées en entier. La page et IA.LTAIR le disent. Droit « finance.view ».
 */
export async function unreadPayables(
  ctx: AccessContext,
  establishmentIds: string[],
  dbx: DB = defaultDb,
): Promise<string[]> {
  assertPermission(ctx, "finance.view");
  const scope = establishmentIds.filter((id) => ctx.establishmentIds === null || ctx.establishmentIds.includes(id));
  if (!scope.length) return [];
  const R = schema.pennylaneRecords;
  const rows = await dbx
    .select({ status: R.paymentStatus, amount: R.amount })
    .from(R)
    .where(
      and(
        eq(R.organizationId, ctx.organizationId),
        inArray(R.establishmentId, scope),
        eq(R.kind, "supplier_invoice"),
        inArray(R.paymentStatus, ["unpaid", "partial"]),
        isNull(R.remaining),
        sql`coalesce(${R.raw}->>'payment_status', '') <> ${UNPROCESSED_PAYMENT_STATUS}`,
      ),
    );
  const lost = rows.filter((r) => r.amount === null).length;
  const whole = rows.filter((r) => r.amount !== null && r.status === "partial" && isOpen(r.amount)).length;
  return [
    ...(lost
      ? [
          `${pluriel(lost, "facture")} sans montant lu dans Pennylane : non ${lost > 1 ? "comptées" : "comptée"}, le total à payer est plus élevé.`,
        ]
      : []),
    ...(whole
      ? [
          `${pluriel(whole, "facture payée", "factures payées")} en partie, reste inconnu : ${whole > 1 ? "comptées" : "comptée"} en entier.`,
        ]
      : []),
  ];
}

/** Avoir fournisseur pas encore utilisé (reste négatif dans Pennylane) : à déduire du total à payer (audit FI-13). */
export interface SupplierCredit {
  id: string;
  establishmentId: string;
  supplier: string | null;
  number: string | null;
  date: string | null;
  /** Montant de l'avoir, positif. */
  amountTtc: Money;
}

/** Avoirs fournisseurs non utilisés (montant et reste négatifs), le plus récent d'abord. Droit « finance.view ». */
export async function supplierCredits(
  ctx: AccessContext,
  establishmentIds: string[],
  dbx: DB = defaultDb,
): Promise<SupplierCredit[]> {
  assertPermission(ctx, "finance.view");
  const scope = establishmentIds.filter((id) => ctx.establishmentIds === null || ctx.establishmentIds.includes(id));
  if (!scope.length) return [];
  const R = schema.pennylaneRecords;
  const rows = await dbx
    .select({
      id: R.id,
      establishmentId: R.establishmentId,
      supplier: R.thirdParty,
      label: R.label,
      number: R.number,
      date: R.date,
      remaining: R.remaining,
      amount: R.amount,
    })
    .from(R)
    .where(
      and(
        eq(R.organizationId, ctx.organizationId),
        inArray(R.establishmentId, scope),
        eq(R.kind, "supplier_invoice"),
        inArray(R.paymentStatus, ["unpaid", "partial"]),
        // Comme les factures : un avoir encore « à traiter » dans Pennylane n'entre pas dans « À payer ».
        sql`coalesce(${R.raw}->>'payment_status', '') <> ${UNPROCESSED_PAYMENT_STATUS}`,
      ),
    );
  return rows
    .filter((r) => r.amount && Money.of(r.amount).isNegative() && Money.of(leftOf(r)!).isNegative())
    .map((r) => ({
      id: r.id,
      establishmentId: r.establishmentId,
      supplier: r.supplier ?? r.label,
      number: r.number,
      date: r.date,
      amountTtc: Money.of(leftOf(r)!).negate(),
    }))
    .sort((a, b) => (b.date ?? "").localeCompare(a.date ?? ""));
}

/** Totaux des tuiles : en retard, cette semaine, bloqué (ne pas payer), total à payer. */
export function payableTotals(list: readonly Payable[]) {
  const sum = (f: (p: Payable) => boolean) => Money.sum(list.filter(f).map((p) => p.remainingTtc));
  const toPay = (p: Payable) => p.decision === "pay" && !p.onItsWay;
  return {
    late: sum((p) => toPay(p) && p.bucket === "retard"),
    lateCount: list.filter((p) => toPay(p) && p.bucket === "retard").length,
    week: sum((p) => toPay(p) && p.bucket === "semaine"),
    held: sum((p) => p.decision === "hold"),
    heldCount: list.filter((p) => p.decision === "hold").length,
    total: sum(toPay),
  };
}

export class PayableError extends DomainError {}

/** Bon à payer / Ne pas payer (motif court), ou retour à la proposition automatique (`null`). Droit « bank.manage ». */
export async function setPayDecision(
  ctx: AccessContext,
  recordId: string,
  decision: "pay" | "hold" | null,
  reason: string | null,
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "bank.manage");
  if (!isUuid(recordId)) throw new PayableError("Facture introuvable.", { code: "introuvable" });
  const R = schema.pennylaneRecords;
  const [r] = await dbx
    .select({
      id: R.id,
      establishmentId: R.establishmentId,
      payDecision: R.payDecision,
      payDecisionReason: R.payDecisionReason,
    })
    .from(R)
    .where(and(eq(R.id, recordId), eq(R.organizationId, ctx.organizationId), eq(R.kind, "supplier_invoice")));
  if (!r) throw new PayableError("Facture introuvable.", { code: "introuvable" });
  await requireEstablishment(ctx, r.establishmentId, dbx);
  const motif = decision === "hold" ? (reason ?? "").trim().slice(0, 200) || null : null;
  await dbx.transaction(async (tx) => {
    await tx
      .update(R)
      .set({
        payDecision: decision,
        payDecisionReason: motif,
        payDecisionBy: decision ? ctx.userId : null,
        payDecisionAt: decision ? new Date() : null,
      })
      .where(eq(R.id, r.id));
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "pennylane.pay_decision",
      entityType: "pennylane_record",
      entityId: r.id,
      before: { decision: r.payDecision, reason: r.payDecisionReason },
      after: { decision, reason: motif },
    });
  });
}
