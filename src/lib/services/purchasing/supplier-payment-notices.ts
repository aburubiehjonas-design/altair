/**
 * Avis de paiement aux fournisseurs (v0.492, Jonas 16/12/2026) : quand une facture fournisseur est payée, le fournisseur
 * reçoit un e-mail qui dit quelle(s) facture(s) ont été réglées (numéro, date, montant, date du paiement).
 *
 * ALTAIR complète Pennylane, il ne le remplace pas. Trois façons de voir qu'une facture est payée :
 * 1. La facture Pennylane passe « payée » : payée dans Pennylane, ou payée par la banque puis rapprochée dans Pennylane.
 * 2. Un virement sortant lu dans les transactions Pennylane (la banque passe par Pennylane, jamais en direct) correspond
 *    exactement à une facture encore « à payer » : même montant au centime, nom du fournisseur dans le libellé, virement
 *    postérieur à la facture, une seule facture et un seul virement possibles. Le fournisseur est prévenu sans attendre
 *    le rapprochement (paiement fait depuis la banque, sans passer par Pennylane).
 * 3. Établissement sans Pennylane : facture d'achat ALTAIR marquée payée (relevé importé ou à la main), en secours.
 *
 * Garde-fous : interrupteur général éteint par défaut ; à l'activation (et pour chaque nouvel établissement), tout ce qui
 * est déjà payé est rangé « avant l'activation », sans e-mail ; une seule ligne par facture (index unique), donc jamais
 * deux e-mails pour la même facture ; plusieurs factures du même fournisseur vues ensemble partent dans un seul e-mail ;
 * interrupteur par fournisseur ; aucune facture de plus de 180 jours, aucun paiement de plus de 31 jours. L'e-mail passe par la file d'envoi (`email_outbox`),
 * depuis la boîte du restaurant ou, sans elle, la boîte d'envoi d'ALTAIR (« <Restaurant> via ALTAIR »).
 * En tests et en développement (ALTAIR_MAIL_TRANSPORT=log), aucun e-mail ne part réellement.
 */
import { rangerParNom } from "@/lib/format/ordre";
import { chacun } from "@/lib/ops/chacun";
import { and, desc, eq, gte, inArray, isNotNull, isNull, sql } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { moduleOuvert } from "@/lib/services/core/access";
import { assertPermission, type AccessContext } from "@/lib/auth/permissions";
import { isUuid, requireAllEstablishments } from "@/lib/services/core/scope";
import { Money, addDays, formatEUR } from "@/lib/finance";
import { enqueueMailId, teamMailConfig, type MailConfig } from "@/lib/services/core/mail";
import { untilMorning } from "@/lib/services/core/notification-center";
import { writeAudit } from "@/lib/services/core/audit";
import { DomainError } from "@/lib/errors";
import { LECTURE_ANCIENNE_JOURS } from "@/lib/services/purchasing/avis-paiement-reprise";

type Tx = Parameters<Parameters<DB["transaction"]>[0]>[0];
export class PaymentNoticeError extends DomainError {}

export const PAYMENT_NOTICE_KIND = "avis_paiement";
/** Facture plus ancienne : jamais d'avis (pièce ancienne lue tard, par exemple à la connexion de Pennylane). */
export const MAX_INVOICE_AGE_DAYS = 180;
/** Payée depuis plus longtemps : l'avis n'apprendrait plus rien au fournisseur (C07-221). */
export const MAX_PAID_AGE_DAYS = 31;
/** Virements relus pour retrouver un paiement fait depuis la banque. */
export const BANK_LOOKBACK_DAYS = 60;

export type NoticeStatus = "en_file" | "historique" | "sans_email" | "fournisseur_inconnu" | "desactive" | "sans_boite";
export const NOTICE_STATUS_LABELS: Record<NoticeStatus, string> = {
  en_file: "E-mail envoyé",
  historique: "Paiement ancien, sans avis",
  sans_email: "Pas d'adresse e-mail",
  fournisseur_inconnu: "Fournisseur absent d'ALTAIR",
  desactive: "Fournisseur exclu",
  sans_boite: "Aucune boîte d'envoi",
};
export const PAID_VIA_LABELS: Record<"pennylane" | "banque" | "altair", string> = {
  pennylane: "Payée dans Pennylane",
  banque: "Virement bancaire",
  altair: "Marquée payée dans ALTAIR",
};

/* ───────── Fonctions pures (testées seules) ───────── */

const LEGAL = new Set([
  "sas",
  "sasu",
  "sarl",
  "sa",
  "eurl",
  "snc",
  "sci",
  "ste",
  "societe",
  "ets",
  "etablissements",
  "et",
  "cie",
  "france",
  "the",
  "le",
  "la",
  "les",
]);

/** Nom comparable : minuscules, sans accents ni ponctuation, sans forme juridique (« SAS », « SARL »…). */
export function normalizeName(s: string | null | undefined): string {
  return (s ?? "")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/\./g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .split(" ")
    .filter((w) => w && !LEGAL.has(w))
    .join(" ");
}

/**
 * Fournisseur ALTAIR qui porte ce nom : égalité, sinon un seul fournisseur ALTAIR dont le nom (4 lettres au moins) est
 * contenu dans le nom Pennylane (« METRO FRANCE » pour « Metro »), jamais l'inverse ; ou null.
 */
export function matchSupplier<T extends { name: string }>(name: string | null, list: readonly T[]): T | null {
  const n = normalizeName(name);
  if (n.length < 2) return null;
  const exact = list.filter((s) => normalizeName(s.name) === n);
  if (exact.length === 1) return exact[0]!;
  if (exact.length > 1) return null;
  const near = list.filter((s) => {
    const m = normalizeName(s.name);
    return m.length >= 4 && ` ${n} `.includes(` ${m} `);
  });
  return near.length === 1 ? near[0]! : null;
}

export interface OpenInvoice {
  id: string;
  supplier: string | null;
  date: string | null;
  amount: Money;
}
export interface BankDebit {
  id: string;
  date: string;
  amount: Money;
  label: string;
}

/**
 * Virements sortants qui règlent exactement une facture : montant identique au centime, nom du fournisseur (4 lettres au
 * moins) dans le libellé, virement le jour de la facture ou après. Un virement qui irait à deux factures, ou une facture
 * à deux virements, est laissé de côté : mieux vaut attendre Pennylane que prévenir à tort.
 */
export function matchBankPayments(
  invoices: readonly OpenInvoice[],
  debits: readonly BankDebit[],
): Map<string, BankDebit> {
  const cands = new Map<string, BankDebit[]>();
  const byDebit = new Map<string, number>();
  for (const inv of invoices) {
    const name = normalizeName(inv.supplier);
    if (name.length < 4 || inv.amount.isZero() || inv.amount.isNegative()) continue;
    const hits = debits.filter(
      (d) =>
        d.amount.equals(inv.amount) &&
        (!inv.date || d.date >= inv.date) &&
        ` ${normalizeName(d.label)} `.includes(` ${name} `),
    );
    if (hits.length) cands.set(inv.id, hits);
    for (const h of hits) byDebit.set(h.id, (byDebit.get(h.id) ?? 0) + 1);
  }
  const out = new Map<string, BankDebit>();
  for (const [inv, hits] of cands) if (hits.length === 1 && byDebit.get(hits[0]!.id) === 1) out.set(inv, hits[0]!);
  return out;
}

/**
 * Le libellé du virement cite-t-il le numéro de la facture ? Comparaison sur la partie chiffrée du numéro (3 chiffres au
 * moins, ou le numéro entier s'il en a moins), présente comme un mot dans le libellé : « FACT 77 » pour « BM-77 ».
 */
export function labelCitesNumber(label: string, number: string | null): boolean {
  if (!number) return false;
  const digits = (number.match(/\d+/g) ?? []).sort((a, b) => b.length - a.length)[0];
  if (!digits) return false;
  const words = label.toUpperCase().split(/[^A-Z0-9]+/);
  const num = number.toUpperCase().replace(/[^A-Z0-9]/g, "");
  return words.includes(digits) || words.includes(String(Number(digits))) || words.some((w) => w === num);
}

const fr = (d: string | null) => (d ? d.split("-").reverse().join("/") : null);

export interface NoticeLine {
  number: string | null;
  date: string | null;
  amountTtc: string | null;
  paidOn: string;
  viaBank: boolean;
}

/** Objet et texte de l'e-mail au fournisseur (une ou plusieurs factures). */
export function buildNoticeMail(input: { sender: string; supplier: string; lines: readonly NoticeLine[] }): {
  subject: string;
  text: string;
} {
  const one = input.lines.length === 1;
  const first = input.lines[0]!;
  const subject = one
    ? `Paiement de votre facture${first.number ? ` n° ${first.number}` : ""} : ${input.sender}`
    : `Paiement de ${input.lines.length} factures : ${input.sender}`;
  const items = input.lines.map((l) => {
    const what = `Facture${l.number ? ` n° ${l.number}` : ""}${l.date ? ` du ${fr(l.date)}` : ""}`;
    const amount = l.amountTtc ? ` : ${formatEUR(Money.of(l.amountTtc))} TTC` : "";
    return `• ${what}${amount}, réglée le ${fr(l.paidOn)}${l.viaBank ? " par virement" : ""}`;
  });
  const text = [
    `Bonjour ${input.supplier},`,
    "",
    one
      ? "Nous vous informons que la facture suivante a été réglée :"
      : "Nous vous informons que les factures suivantes ont été réglées :",
    "",
    ...items,
    "",
    "Selon les délais bancaires, le paiement peut mettre quelques jours à apparaître sur votre compte.",
    "",
    "Merci pour votre collaboration.",
    "",
    input.sender,
  ].join("\n");
  return { subject, text };
}

/* ───────── Réglages et journal (pages) ───────── */

async function settingsRow(organizationId: string, dbx: DB | Tx) {
  const [s] = await dbx
    .select()
    .from(schema.supplierPaymentNoticeSettings)
    .where(eq(schema.supplierPaymentNoticeSettings.organizationId, organizationId));
  return s ?? null;
}

export async function getPaymentNoticeSettings(ctx: AccessContext, dbx: DB = defaultDb) {
  assertPermission(ctx, "finance.view");
  const s = await settingsRow(ctx.organizationId, dbx);
  return { enabled: !!s?.enabled, enabledAt: s?.enabledAt ?? null };
}

/** Interrupteur général. Rallumé, l'historique est de nouveau rangé sans e-mail (rien n'est rattrapé d'un coup). */
export async function setPaymentNoticesEnabled(ctx: AccessContext, enabled: boolean, dbx: DB = defaultDb) {
  assertPermission(ctx, "pennylane.write");
  await requireAllEstablishments(ctx, dbx);
  await dbx.transaction(async (tx) => {
    const T = schema.supplierPaymentNoticeSettings;
    const now = new Date();
    const values = enabled
      ? { enabled: true, enabledAt: now, enabledBy: ctx.userId, baselineEstablishments: [] as string[], updatedAt: now }
      : { enabled: false, updatedAt: now };
    await tx
      .insert(T)
      .values({ organizationId: ctx.organizationId, ...values })
      .onConflictDoUpdate({ target: T.organizationId, set: values });
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: enabled ? "supplier_payment_notice.enable" : "supplier_payment_notice.disable",
      entityType: "organization",
      entityId: ctx.organizationId,
    });
  });
}

/** Interrupteur d'un fournisseur. */
export async function setSupplierPaymentNotice(
  ctx: AccessContext,
  supplierId: string,
  enabled: boolean,
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "pennylane.write");
  await requireAllEstablishments(ctx, dbx);
  if (!isUuid(supplierId)) throw new PaymentNoticeError("Fournisseur introuvable.", { code: "introuvable" });
  const S = schema.suppliers;
  const [s] = await dbx
    .select({ id: S.id, enabled: S.paymentNoticeEnabled })
    .from(S)
    .where(and(eq(S.id, supplierId), eq(S.organizationId, ctx.organizationId)));
  if (!s) throw new PaymentNoticeError("Fournisseur introuvable.", { code: "introuvable" });
  await dbx.transaction(async (tx) => {
    await tx.update(S).set({ paymentNoticeEnabled: enabled }).where(eq(S.id, s.id));
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "supplier_payment_notice.supplier",
      entityType: "supplier",
      entityId: s.id,
      before: { enabled: s.enabled },
      after: { enabled },
    });
  });
}

/** Fournisseurs actifs, avec l'adresse qui recevra l'avis (e-mail de la fiche, sinon celui des commandes). */
export async function paymentNoticeSuppliers(ctx: AccessContext, dbx: DB = defaultDb) {
  assertPermission(ctx, "finance.view");
  const S = schema.suppliers;
  const rows = await dbx
    .select({ id: S.id, name: S.name, email: S.email, orderEmail: S.orderEmail, enabled: S.paymentNoticeEnabled })
    .from(S)
    .where(and(eq(S.organizationId, ctx.organizationId), isNull(S.archivedAt), isNull(S.deletedAt)))
    .orderBy(S.name)
    .then((l) => rangerParNom(l, (x) => x.name));
  return rows.map((r) => ({ id: r.id, name: r.name, enabled: r.enabled, to: recipientOf(r) }));
}

/** État affiché d'un fournisseur : « Prévenu » seulement si l'e-mail peut vraiment partir (C19-226). */
export function supplierNoticeState(
  noticesOn: boolean,
  supplier: { enabled: boolean; to: string | null },
): { label: string; tone: "success" | "neutral" | "warning" } {
  if (!supplier.enabled) return { label: "Exclu", tone: "neutral" };
  if (!supplier.to) return { label: "E-mail manquant", tone: "warning" };
  return noticesOn ? { label: "Prévenu", tone: "success" } : { label: "Envoi éteint", tone: "neutral" };
}

/** Journal des avis (les plus récents d'abord), sur les établissements visibles par la personne. */
export async function paymentNoticeLog(ctx: AccessContext, limit = 100, dbx: DB = defaultDb) {
  assertPermission(ctx, "finance.view");
  const N = schema.supplierPaymentNotices;
  const rows = await dbx
    .select({
      id: N.id,
      establishmentId: N.establishmentId,
      supplier: N.supplierName,
      number: N.invoiceNumber,
      invoiceDate: N.invoiceDate,
      amountTtc: N.amountTtc,
      paidOn: N.paidOn,
      paidVia: N.paidVia,
      status: N.status,
      to: N.toEmail,
      createdAt: N.createdAt,
      mailStatus: schema.emailOutbox.status,
      sentAt: schema.emailOutbox.sentAt,
    })
    .from(N)
    .leftJoin(schema.emailOutbox, eq(schema.emailOutbox.id, N.emailOutboxId))
    .where(
      and(
        eq(N.organizationId, ctx.organizationId),
        ...(ctx.establishmentIds === null
          ? []
          : [
              inArray(
                N.establishmentId,
                ctx.establishmentIds.length ? ctx.establishmentIds : ["00000000-0000-0000-0000-000000000000"],
              ),
            ]),
      ),
    )
    .orderBy(desc(N.createdAt), N.supplierName)
    .limit(Math.min(Math.max(limit, 1), 500));
  return rows.map((r) => ({
    ...r,
    status: r.status as NoticeStatus,
    paidVia: r.paidVia as keyof typeof PAID_VIA_LABELS,
  }));
}

const recipientOf = (s: { email: string | null; orderEmail: string | null }) =>
  (s.email?.trim() || s.orderEmail?.trim() || null)?.toLowerCase() ?? null;

/* ───────── Planificateur ───────── */

interface Found {
  source: "pennylane" | "altair";
  sourceRef: string;
  supplierName: string | null;
  number: string | null;
  invoiceDate: string | null;
  amountTtc: string | null;
  paidOn: string;
  paidVia: "pennylane" | "banque" | "altair";
  transactionRef: string | null;
  /** Déjà payée avant la v0.634.10 mais vue « payée » seulement maintenant : rangée sans e-mail. */
  historic?: boolean;
}

/**
 * v0.634.10 (19/12/2026) : « payée hors Pennylane » et « paiement trouvé » comptent enfin comme payées. Les factures
 * passées dans cet état avant ce jour sont de l'historique : aucun avis de paiement ne part pour elles d'un coup.
 */
export const RECLASSIFIED_PAID_BEFORE = "2026-12-20T00:00:00Z";
const RECLASSIFIED = new Set(["paid_offline", "payment_found"]);
export function reclassifiedHistoric(rawStatus: string | null, updatedAt: string | null): boolean {
  if (!rawStatus || !RECLASSIFIED.has(rawStatus)) return false;
  return !updatedAt || updatedAt < RECLASSIFIED_PAID_BEFORE;
}

const parisDay = (d: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Paris" }).format(d);

/** Factures payées pas encore dans le journal, pour un établissement. */
async function findPaid(
  organizationId: string,
  establishmentId: string,
  today: string,
  dbx: DB | Tx,
): Promise<Found[]> {
  const R = schema.pennylaneRecords;
  const N = schema.supplierPaymentNotices;
  const known = new Set(
    (
      await dbx
        .select({ ref: N.sourceRef })
        .from(N)
        .where(and(eq(N.organizationId, organizationId), eq(N.establishmentId, establishmentId)))
    ).map((r) => r.ref),
  );
  const usedTx = new Set(
    (
      await dbx
        .select({ ref: N.transactionRef })
        .from(N)
        .where(and(eq(N.organizationId, organizationId), isNotNull(N.transactionRef)))
    ).map((r) => r.ref!),
  );
  const invoices = await dbx
    .select({
      id: R.id,
      supplier: R.thirdParty,
      number: R.number,
      date: R.date,
      amount: R.amount,
      remaining: R.remaining,
      status: R.paymentStatus,
      rawStatus: sql<string | null>`${R.raw}->>'payment_status'`,
      rawUpdatedAt: sql<string | null>`${R.raw}->>'updated_at'`,
    })
    .from(R)
    .where(
      and(
        eq(R.organizationId, organizationId),
        eq(R.establishmentId, establishmentId),
        eq(R.kind, "supplier_invoice"),
        inArray(R.paymentStatus, ["paid", "unpaid"]),
      ),
    );
  const out: Found[] = [];
  if (invoices.length) {
    const debits = (
      await dbx
        .select({ id: R.id, date: R.date, amount: R.amount, label: R.label, third: R.thirdParty })
        .from(R)
        .where(
          and(
            eq(R.organizationId, organizationId),
            eq(R.establishmentId, establishmentId),
            eq(R.kind, "transaction"),
            gte(R.date, addDays(today, -BANK_LOOKBACK_DAYS)),
          ),
        )
    )
      .filter((t) => t.amount && t.date && Money.of(t.amount).isNegative() && !usedTx.has(t.id))
      .map((t): BankDebit => ({
        id: t.id,
        date: t.date!,
        amount: Money.of(t.amount!).negate(),
        label: `${t.label ?? ""} ${t.third ?? ""}`,
      }));
    const fresh = invoices.filter(
      (i) => !known.has(i.id) && i.amount && !Money.of(i.amount).isNegative() && !Money.of(i.amount).isZero(),
    );
    const open = fresh.filter(
      (i) => i.status === "unpaid" && (!i.remaining || Money.of(i.remaining).equals(Money.of(i.amount!))),
    );
    const paid = fresh.filter((i) => i.status === "paid");
    const asOpen = (i: (typeof fresh)[number]): OpenInvoice => ({
      id: i.id,
      supplier: i.supplier,
      date: i.date,
      amount: Money.of(i.amount!),
    });
    // Audit ChatGPT OPS-14 (v0.564) : une facture que Pennylane dit encore impayée n'est prévenue sur un virement retrouvé
    // que si le libellé porte aussi son numéro (preuve positive) ; sinon on attend que Pennylane la rapproche.
    const bankForOpen = new Map(
      [...matchBankPayments(open.map(asOpen), debits)].filter(([id, d]) =>
        labelCitesNumber(d.label, open.find((i) => i.id === id)?.number ?? null),
      ),
    );
    const bankForPaid = matchBankPayments(
      paid.map(asOpen),
      debits.filter((d) => ![...bankForOpen.values()].some((x) => x.id === d.id)),
    );
    const base = (i: (typeof fresh)[number]) => ({
      source: "pennylane" as const,
      sourceRef: i.id,
      supplierName: i.supplier,
      number: i.number,
      invoiceDate: i.date,
      amountTtc: Money.of(i.amount!).toFixed(),
    });
    for (const i of paid) {
      const d = bankForPaid.get(i.id);
      out.push({
        ...base(i),
        paidOn: d?.date ?? today,
        paidVia: d ? "banque" : "pennylane",
        transactionRef: d?.id ?? null,
        historic: reclassifiedHistoric(i.rawStatus, i.rawUpdatedAt),
      });
    }
    for (const i of open) {
      const d = bankForOpen.get(i.id);
      if (d) out.push({ ...base(i), paidOn: d.date, paidVia: "banque", transactionRef: d.id });
    }
    return out;
  }
  // Établissement sans Pennylane : factures d'achat ALTAIR marquées payées (rapprochement d'un relevé importé ou à la main).
  const I = schema.purchaseInvoices;
  const altair = await dbx
    .select({
      id: I.id,
      number: I.invoiceNumber,
      date: I.invoiceDate,
      ttc: I.totalTtc,
      paidAt: I.paidAt,
      supplier: schema.suppliers.name,
    })
    .from(I)
    .innerJoin(schema.suppliers, eq(schema.suppliers.id, I.supplierId))
    .where(
      and(
        eq(I.organizationId, organizationId),
        eq(I.establishmentId, establishmentId),
        eq(I.kind, "invoice"),
        isNull(I.cancelledAt),
        isNotNull(I.paidAt),
      ),
    );
  for (const i of altair)
    if (!known.has(i.id))
      out.push({
        source: "altair",
        sourceRef: i.id,
        supplierName: i.supplier,
        number: i.number,
        invoiceDate: i.date,
        amountTtc: Money.of(i.ttc).toFixed(),
        paidOn: i.paidAt!,
        paidVia: "altair",
        transactionRef: null,
      });
  return out;
}

/**
 * Restaurants dont Pennylane vient d'être relié et dont les factures fournisseurs n'ont pas encore été lues en entier
 * (C07-211) : rangées à moitié, les suivantes passeraient pour des paiements du jour. De même quand Pennylane n'a plus
 * répondu depuis plus d'une semaine : la lecture qui reprend range d'abord ce qui a été payé entre-temps (C07-220).
 */
async function premiereLectureEnCours(organizationId: string, now: Date, dbx: DB): Promise<Set<string | null>> {
  const IC = schema.integrationConnections;
  const ancienne = new Date(now.getTime() - LECTURE_ANCIENNE_JOURS * 86_400_000).toISOString();
  const rows = await dbx
    .select({ e: IC.establishmentId })
    .from(IC)
    .where(
      and(
        eq(IC.organizationId, organizationId),
        eq(IC.provider, "pennylane"),
        isNotNull(IC.secretEnc),
        sql`(${IC.publicConfig}->'lastSync'->'supplier_invoice' is null
          or ${IC.publicConfig}->'lastSync'->'supplier_invoice'->>'error' is not null and ${IC.publicConfig}->>'fullSyncAt' is null
          or coalesce((${IC.publicConfig}->>'supplierReadAt')::timestamptz, ${IC.lastSyncAt}) < ${ancienne}::timestamptz)`,
      ),
    );
  return new Set(rows.map((r) => r.e));
}

/**
 * Une passe pour une organisation : chaque établissement dans sa transaction. Renvoie le nombre d'e-mails mis en file.
 * `cfgOverride` sert aux tests (boîte d'envoi fictive).
 */
export async function runPaymentNoticesFor(
  organizationId: string,
  now = new Date(),
  dbx: DB = defaultDb,
  cfgOverride?: MailConfig | null,
): Promise<{ emails: number; invoices: number; archived: number }> {
  const settings = await settingsRow(organizationId, dbx);
  if (!settings?.enabled) return { emails: 0, invoices: 0, archived: 0 };
  const today = parisDay(now);
  const ests = await dbx
    .select({ id: schema.establishments.id, name: schema.establishments.name })
    .from(schema.establishments)
    .where(eq(schema.establishments.organizationId, organizationId));
  const S = schema.suppliers;
  const suppliers = await dbx
    .select({
      id: S.id,
      name: S.name,
      email: S.email,
      orderEmail: S.orderEmail,
      enabled: S.paymentNoticeEnabled,
      deletedAt: S.deletedAt,
      archivedAt: S.archivedAt,
    })
    .from(S)
    .where(eq(S.organizationId, organizationId));
  const usable = suppliers.filter((s) => !s.deletedAt);
  const active = usable.filter((s) => !s.archivedAt);
  // Fiche en service d'abord : une ancienne fiche archivée au même nom rendait le nom ambigu, et le fournisseur n'était
  // jamais prévenu (« absent d'ALTAIR »).
  const supplierOf = (name: string | null) => matchSupplier(name, active) ?? matchSupplier(name, usable);
  let emails = 0,
    invoices = 0,
    archived = 0;
  const baseline = new Set(settings.baselineEstablishments);
  // Un restaurant en échec n'empêche pas les suivants de prévenir leurs fournisseurs (C12-102).
  const suite = chacun("avis de paiement");
  const enLecture = await premiereLectureEnCours(organizationId, now, dbx);
  for (const est of ests) {
    if (enLecture.has(est.id)) continue;
    const r = await dbx
      .transaction(async (tx) => {
        const found = await findPaid(organizationId, est.id, today, tx);
        const N = schema.supplierPaymentNotices;
        const row = (
          f: Found,
          extra: {
            status: NoticeStatus;
            supplierId?: string | null;
            toEmail?: string | null;
            emailOutboxId?: string | null;
          },
        ) => ({
          organizationId,
          establishmentId: est.id,
          source: f.source,
          sourceRef: f.sourceRef,
          supplierName: f.supplierName,
          invoiceNumber: f.number,
          invoiceDate: f.invoiceDate,
          amountTtc: f.amountTtc,
          paidOn: f.paidOn,
          paidVia: f.paidVia,
          transactionRef: f.transactionRef,
          supplierId: extra.supplierId ?? null,
          status: extra.status,
          toEmail: extra.toEmail ?? null,
          emailOutboxId: extra.emailOutboxId ?? null,
        });
        // Par paquets : PostgreSQL refuse plus de 65 535 valeurs dans une requête, soit environ 4 300 factures. Un restaurant
        // avec quelques années d'historique échouait chaque nuit, et aucun fournisseur n'était jamais prévenu (C12-095).
        const ranger = async (lignes: ReturnType<typeof row>[]) => {
          for (let i = 0; i < lignes.length; i += 500)
            await tx
              .insert(N)
              .values(lignes.slice(i, i + 500))
              .onConflictDoNothing();
        };
        // Première passe de cet établissement depuis l'activation : l'historique est rangé, sans aucun e-mail.
        if (!baseline.has(est.id)) {
          await ranger(
            found.map((f) => row(f, { status: "historique", supplierId: supplierOf(f.supplierName)?.id ?? null })),
          );
          await tx
            .update(schema.supplierPaymentNoticeSettings)
            .set({
              baselineEstablishments: sql`array_append(${schema.supplierPaymentNoticeSettings.baselineEstablishments}, ${est.id}::uuid)`,
            })
            .where(eq(schema.supplierPaymentNoticeSettings.organizationId, organizationId));
          return { emails: 0, invoices: 0, archived: found.length };
        }
        // Même facture déjà prévenue par une autre source (facture ALTAIR et pièce Pennylane jumelles) : rangée sans e-mail.
        const sent = await tx
          .select({ supplier: N.supplierName, number: N.invoiceNumber })
          .from(N)
          .where(and(eq(N.organizationId, organizationId), eq(N.status, "en_file"), isNotNull(N.invoiceNumber)));
        const sentKeys = new Set(
          sent.map((x) => `${normalizeName(x.supplier)}|${(x.number ?? "").trim().toLowerCase()}`),
        );
        const groups = new Map<string, { supplier: (typeof usable)[number]; to: string; items: Found[] }>();
        const settled: ReturnType<typeof row>[] = [];
        for (const f of found) {
          const key = `${normalizeName(f.supplierName)}|${(f.number ?? "").trim().toLowerCase()}`;
          const sup = supplierOf(f.supplierName);
          if (f.historic || (f.number && sentKeys.has(key))) {
            settled.push(row(f, { status: "historique", supplierId: sup?.id }));
            continue;
          }
          if (f.invoiceDate && f.invoiceDate < addDays(today, -MAX_INVOICE_AGE_DAYS)) {
            settled.push(row(f, { status: "historique", supplierId: sup?.id }));
            continue;
          }
          // Relevé ancien importé, ou facture notée payée après coup : l'avis arriverait des semaines trop tard (C07-221).
          if (f.paidOn < addDays(today, -MAX_PAID_AGE_DAYS)) {
            settled.push(row(f, { status: "historique", supplierId: sup?.id }));
            continue;
          }
          if (!sup) {
            settled.push(row(f, { status: "fournisseur_inconnu" }));
            continue;
          }
          if (!sup.enabled) {
            settled.push(row(f, { status: "desactive", supplierId: sup.id }));
            continue;
          }
          const to = recipientOf(sup);
          if (!to) {
            settled.push(row(f, { status: "sans_email", supplierId: sup.id }));
            continue;
          }
          const g = groups.get(sup.id) ?? { supplier: sup, to, items: [] };
          g.items.push(f);
          groups.set(sup.id, g);
        }
        await ranger(settled);
        let e = 0,
          n = 0;
        if (groups.size) {
          const cfg = cfgOverride === undefined ? await teamMailConfig(organizationId, tx) : cfgOverride;
          // Sans boîte d'envoi (ou quota de la boîte ALTAIR atteint) : rien n'est écrit, la facture sera reprise à la passe suivante.
          for (const g of groups.values()) {
            if (!cfg) break;
            const items = [...g.items].sort(
              (a, b) =>
                (a.invoiceDate ?? "").localeCompare(b.invoiceDate ?? "") ||
                (a.number ?? "").localeCompare(b.number ?? ""),
            );
            const mail = buildNoticeMail({
              sender: est.name,
              supplier: g.supplier.name,
              lines: items.map((f) => ({
                number: f.number,
                date: f.invoiceDate,
                amountTtc: f.amountTtc,
                paidOn: f.paidOn,
                viaBank: f.paidVia === "banque",
              })),
            });
            const outboxId = await enqueueMailId(
              tx,
              organizationId,
              {
                kind: PAYMENT_NOTICE_KIND,
                to: g.to,
                subject: mail.subject,
                text: mail.text,
                // Paiement lu en banque pendant la nuit : le fournisseur ne reçoit pas un e-mail à 3 h.
                notBefore: untilMorning(PAYMENT_NOTICE_KIND, now),
              },
              cfg,
            );
            if (!outboxId) continue;
            const inserted = await tx
              .insert(N)
              .values(
                items.map((f) =>
                  row(f, { status: "en_file", supplierId: g.supplier.id, toEmail: g.to, emailOutboxId: outboxId }),
                ),
              )
              .onConflictDoNothing()
              .returning({ id: N.id });
            // Course avec une autre passe : une ligne déjà présente annule l'e-mail (jamais deux avis pour une facture).
            if (inserted.length !== items.length)
              throw new PaymentNoticeError("Avis déjà enregistré par une autre passe.");
            await writeAudit(tx, {
              organizationId,
              userId: null,
              action: "supplier_payment_notice.sent",
              entityType: "supplier",
              entityId: g.supplier.id,
              establishmentId: est.id,
              after: {
                to: g.to,
                invoices: items.map((f) => ({
                  number: f.number,
                  amountTtc: f.amountTtc,
                  paidOn: f.paidOn,
                  via: f.paidVia,
                })),
              },
            });
            e++;
            n += items.length;
          }
        }
        return { emails: e, invoices: n, archived: settled.length };
      })
      .catch((err) => {
        if (err instanceof PaymentNoticeError) return { emails: 0, invoices: 0, archived: 0 };
        suite.rater(`établissement ${est.id}`, err);
        return null;
      });
    if (!r) continue;
    baseline.add(est.id);
    emails += r.emails;
    invoices += r.invoices;
    archived += r.archived;
  }
  suite.conclure();
  return { emails, invoices, archived };
}

/** Étape du planificateur : toutes les organisations qui ont allumé l'avis de paiement (ni démonstration, ni suspendues). */
export async function runSupplierPaymentNotices(
  now = new Date(),
  dbx: DB = defaultDb,
): Promise<{ emails: number; invoices: number; organizations: number }> {
  const T = schema.supplierPaymentNoticeSettings;
  const orgs = await dbx
    .select({ id: T.organizationId })
    .from(T)
    .innerJoin(schema.organizations, eq(schema.organizations.id, T.organizationId))
    .where(
      and(
        eq(T.enabled, true),
        eq(schema.organizations.isDemo, false),
        // Accès arrêté ou société suspendue : personne ne serait prévenu, et ce serait pourtant noté comme fait (C16-161).
        moduleOuvert(T.organizationId, "finance"),
      ),
    );
  let emails = 0,
    invoices = 0;
  const suite = chacun("avis de paiement");
  for (const o of orgs) {
    try {
      const r = await runPaymentNoticesFor(o.id, now, dbx);
      emails += r.emails;
      invoices += r.invoices;
    } catch (e) {
      suite.rater(`organisation ${o.id}`, e);
    }
  }
  suite.conclure();
  return { emails, invoices, organizations: orgs.length };
}
